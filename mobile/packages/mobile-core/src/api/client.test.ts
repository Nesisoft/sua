import { SuaApi } from './client';
import { ApiError } from './errors';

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
