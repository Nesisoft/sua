import { SuaApi } from './client';
import { ApiError, isTimeoutError } from './errors';

function fakeFetch(handler: (url: string, init: RequestInit) => { status: number; body?: unknown }) {
  return (async (url: string, init: RequestInit) => {
    const { status, body } = handler(url, init);
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    } as Response;
  }) as unknown as typeof fetch;
}

describe('SuaApi', () => {
  it('sends the bearer token and parses JSON', async () => {
    let seenAuth: string | undefined;
    const api = new SuaApi(
      'http://api',
      fakeFetch((_url, init) => {
        seenAuth = (init.headers as Record<string, string>)?.authorization;
        return { status: 200, body: { balanceMinor: 8500 } };
      }),
    );
    api.setToken('tok-1');
    const wallet = await api.getWallet();
    expect(seenAuth).toBe('Bearer tok-1');
    expect((wallet as { balanceMinor: number }).balanceMinor).toBe(8500);
  });

  it('asks for an earlier policy version by query, and for the current one without', async () => {
    const urls: string[] = [];
    const api = new SuaApi(
      'http://api',
      fakeFetch((url) => {
        urls.push(url);
        return { status: 200, body: {} };
      }),
    );
    await api.getPolicy('privacy');
    await api.getPolicy('privacy', '2026-01-01');
    // Encoded, because the server is what decides a version is valid.
    await api.getPolicy('terms', '2026-01-01&x=1');
    expect(urls).toEqual([
      'http://api/policies/privacy',
      'http://api/policies/privacy?version=2026-01-01',
      'http://api/policies/terms?version=2026-01-01%26x%3D1',
    ]);
  });

  it('throws ApiError with the server message on failure', async () => {
    const api = new SuaApi(
      'http://api',
      fakeFetch(() => ({ status: 400, body: { message: 'Insufficient wallet balance' } })),
    );
    await expect(api.requestPayout({ amountMinor: 999 } as never)).rejects.toMatchObject({
      status: 400,
      message: 'Insufficient wallet balance',
    });
    await expect(api.getWallet()).rejects.toBeInstanceOf(ApiError);
  });

  it('refreshes the token once on a 401 then retries', async () => {
    let calls = 0;
    const api = new SuaApi(
      'http://api',
      fakeFetch(() => {
        calls += 1;
        return calls === 1 ? { status: 401 } : { status: 200, body: [{ id: 's1' }] };
      }),
    );
    api.setToken('stale');
    api.setUnauthorizedHandler(async () => 'fresh-token');
    const sessions = await api.listSessions();
    expect(calls).toBe(2);
    expect(sessions).toHaveLength(1);
  });

  it('does not loop when the refresh handler fails', async () => {
    let calls = 0;
    const api = new SuaApi(
      'http://api',
      fakeFetch(() => {
        calls += 1;
        return { status: 401 };
      }),
    );
    api.setUnauthorizedHandler(async () => null);
    await expect(api.listSessions()).rejects.toMatchObject({ status: 401 });
    expect(calls).toBe(1);
  });
});

describe('token refresh', () => {
  /**
   * The bug this pins: a screen fires many requests at once, so an expired token
   * 401s them all together. Each one used to invoke the refresh handler with the
   * SAME refresh token — the server's reuse detection lets the first win and
   * rejects the rest, which then clear the session and sign the user out. The
   * store now single-flights the rotation, so the handler must be entered once.
   */
  it('rotates once for a burst of concurrent 401s', async () => {
    let handlerCalls = 0;
    let rotated = false;
    const api = new SuaApi(
      'http://api',
      fakeFetch((_url, init) => {
        const token = (init.headers as Record<string, string>)?.authorization;
        if (token === 'Bearer fresh') return { status: 200, body: { ok: true } };
        return { status: 401, body: { message: 'Unauthorized' } };
      }),
    );
    api.setToken('stale');

    // Stand-in for the store's single-flight handler.
    let inFlight: Promise<string | null> | null = null;
    api.setUnauthorizedHandler(() => {
      if (inFlight) return inFlight;
      const run = (async () => {
        handlerCalls += 1;
        if (rotated) return null; // a second rotation would mean reuse detection fired
        rotated = true;
        await new Promise((r) => setTimeout(r, 5));
        return 'fresh';
      })();
      inFlight = run.finally(() => {
        inFlight = null;
      });
      return inFlight;
    });

    const results = await Promise.all([api.getWallet(), api.getWallet(), api.getWallet()]);
    expect(handlerCalls).toBe(1); // not 3
    expect(results).toHaveLength(3);
  });

  it('does not re-enter the refresh handler when the refresh call itself 401s', async () => {
    let handlerCalls = 0;
    const api = new SuaApi(
      'http://api',
      fakeFetch(() => ({ status: 401, body: { message: 'Unauthorized' } })),
    );
    api.setUnauthorizedHandler(async () => {
      handlerCalls += 1;
      // What the real store does: try to rotate, give up on failure.
      await api.refresh('stale-refresh').catch(() => undefined);
      return null;
    });

    await expect(api.getWallet()).rejects.toBeInstanceOf(ApiError);
    expect(handlerCalls).toBe(1); // refresh() must not recurse back through the handler
  });
});

describe('request timeouts', () => {
  /**
   * The hazard: React Native's fetch never rejects on a half-open socket, so
   * without a deadline the promise never settles — TanStack's retry never fires
   * and the user cannot tell whether their payment or check-in went through.
   * These use a tiny timeout so a regression fails instead of hanging CI.
   */
  // A socket that accepts the request and then says nothing — the exact case a
  // plain `fetch` never recovers from.
  const neverResolves = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;

  it('gives up on a request that never answers', async () => {
    const api = new SuaApi('http://api', neverResolves, 50);
    const err = await api.getWallet().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(0);
    expect((err as ApiError).message).toMatch(/timed out/i);
  }, 2000);

  it('reports a timeout distinctly from an HTTP failure', async () => {
    const timedOut = await new SuaApi('http://api', neverResolves, 50)
      .getWallet()
      .catch((e: unknown) => e);
    const httpError = await new SuaApi(
      'http://api',
      fakeFetch(() => ({ status: 500, body: { message: 'boom' } })),
    )
      .getWallet()
      .catch((e: unknown) => e);

    expect(isTimeoutError(timedOut)).toBe(true);
    expect(isTimeoutError(httpError)).toBe(false); // a 500 is an answer, not silence
  }, 2000);

  it('passes an abort signal to fetch and clears the timer on success', async () => {
    let sawSignal = false;
    const api = new SuaApi(
      'http://api',
      (async (_url: string, init: RequestInit) => {
        sawSignal = !!init.signal;
        return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response;
      }) as unknown as typeof fetch,
      50,
    );
    await api.getWallet();
    expect(sawSignal).toBe(true);
    // A timer left running would abort a later request; wait past the deadline
    // and confirm a second call still succeeds.
    await new Promise((r) => setTimeout(r, 80));
    await expect(api.getWallet()).resolves.toBeDefined();
  }, 2000);

  it('addresses the meeting point by contract, and sends the pin as-is', async () => {
    const seen: { method: string; url: string; body?: unknown }[] = [];
    const api = new SuaApi(
      'http://api',
      fakeFetch((url, init) => {
        seen.push({
          method: init.method as string,
          url,
          body: init.body ? JSON.parse(init.body as string) : undefined,
        });
        return { status: 200, body: { contractId: 'c1', disclosed: true } };
      }),
    );
    api.setToken('t');

    await api.getMeetingPoint('c1');
    await api.setLessonLocation('c1', { latitude: 5.6037, longitude: -0.187, label: 'Blue gate' });

    expect(seen[0]).toMatchObject({ method: 'GET', url: 'http://api/contracts/c1/meeting-point' });
    expect(seen[1]).toMatchObject({ method: 'PUT', url: 'http://api/contracts/c1/location' });
    // A rounded or reordered pair would send a tutor to the wrong place, so
    // the coordinates must reach the wire exactly as the picker produced them.
    expect(seen[1].body).toEqual({ latitude: 5.6037, longitude: -0.187, label: 'Blue gate' });
  });

  it('names every outstanding document when re-accepting consents', async () => {
    let sent: unknown;
    const api = new SuaApi(
      'http://api',
      fakeFetch((_url, init) => {
        sent = init.body ? JSON.parse(init.body as string) : undefined;
        return { status: 200, body: { upToDate: true, outdated: [] } };
      }),
    );
    api.setToken('t');
    // The API rejects a partial acceptance, so the client must never drop one.
    await api.reacceptConsents(['terms', 'privacy']);
    expect(sent).toEqual({ types: ['terms', 'privacy'] });
  });

  describe('uploadDocument', () => {
    const noFetch = (async () => {
      throw new Error('a file upload must not go through fetch here');
    }) as unknown as typeof fetch;

    it('sends to the document route with the token and returns the parsed document', async () => {
      const api = new SuaApi('http://api', noFetch);
      api.setToken('tok-1');
      const seen: Array<{ url: string; headers: Record<string, string> }> = [];
      const doc = await api.uploadDocument('ghana_card_front', async (url, headers) => {
        seen.push({ url, headers });
        return { status: 201, body: JSON.stringify({ id: 'd1', docType: 'ghana_card_front' }) };
      });
      expect(seen).toEqual([
        { url: 'http://api/teachers/me/documents/ghana_card_front', headers: { authorization: 'Bearer tok-1' } },
      ]);
      expect(doc).toMatchObject({ id: 'd1' });
    });

    it('refreshes an expired sign-in once and sends the file again', async () => {
      const api = new SuaApi('http://api', noFetch);
      api.setToken('old');
      api.setUnauthorizedHandler(async () => 'new');
      const tokens: string[] = [];
      await api.uploadDocument('ges_licence', async (_url, headers) => {
        tokens.push(headers.authorization);
        return tokens.length === 1 ? { status: 401, body: '' } : { status: 201, body: '{}' };
      });
      expect(tokens).toEqual(['Bearer old', 'Bearer new']);
    });

    it("surfaces the server's message as an ApiError", async () => {
      const api = new SuaApi('http://api', noFetch);
      const err = await api
        .uploadDocument('ghana_card_front', async () => ({
          status: 413,
          body: JSON.stringify({ message: 'This file is 12 MB; the limit is 10 MB.' }),
        }))
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(413);
      expect((err as ApiError).message).toBe('This file is 12 MB; the limit is 10 MB.');
    });

    it('waits for the saved session before sending', async () => {
      const api = new SuaApi('http://api', noFetch);
      let release!: () => void;
      api.holdRequestsUntil(new Promise<void>((r) => (release = r)));
      let sentWith: string | undefined;
      const upload = api.uploadDocument('ghana_card_back', async (_url, headers) => {
        sentWith = headers.authorization;
        return { status: 201, body: '{}' };
      });
      api.setToken('restored');
      release();
      await upload;
      expect(sentWith).toBe('Bearer restored');
    });
  });
});
