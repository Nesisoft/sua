import { ApiError, SuaApi } from './api';

interface Call {
  url: string;
  method?: string;
  headers: Record<string, string>;
  body?: unknown;
}

function fakeFetch(
  response: { ok?: boolean; status?: number; json?: unknown },
  sink: Call[],
): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    sink.push({
      url,
      method: init?.method,
      headers: (init?.headers as Record<string, string>) ?? {},
      body: init?.body ? JSON.parse(init.body as string) : undefined,
    });
    return {
      ok: response.ok ?? true,
      status: response.status ?? 200,
      json: async () => response.json,
    } as Response;
  }) as unknown as typeof fetch;
}

describe('SuaApi (mobile)', () => {
  it('verifyOtp registers as a teacher and stores the token for later calls', async () => {
    const calls: Call[] = [];
    const api = new SuaApi(
      'http://api',
      fakeFetch({ json: { accessToken: 'a', refreshToken: 'r', user: { id: 'u', role: 'teacher' } } }, calls),
    );
    const session = await api.verifyOtp('+233241234567', '123456', {
      fullName: 'Kofi',
      acceptTerms: true,
      acceptPrivacy: true,
    });
    expect(calls[0].body).toMatchObject({
      phoneE164: '+233241234567',
      code: '123456',
      role: 'teacher',
      acceptTerms: true,
      acceptPrivacy: true,
    });
    expect(session).toMatchObject({ userId: 'u', role: 'teacher' });

    // The token captured at verify is sent on subsequent requests.
    await api.getStatus();
    expect(calls[1].url).toBe('http://api/teachers/me/status');
    expect(calls[1].headers.authorization).toBe('Bearer a');
  });

  it('surfaces server validation messages as ApiError', async () => {
    const api = new SuaApi(
      'http://api',
      fakeFetch({ ok: false, status: 400, json: { message: 'Onboarding is incomplete' } }, []),
    );
    api.setToken('t');
    await expect(api.submit()).rejects.toMatchObject({
      name: 'ApiError',
      status: 400,
      message: 'Onboarding is incomplete',
    });
  });

  it('builds the ghana-card request', async () => {
    const calls: Call[] = [];
    const api = new SuaApi('http://api', fakeFetch({ json: { hasGhanaCard: true } }, calls));
    api.setToken('t');
    await api.setGhanaCard('GHA-123456789-0');
    expect(calls[0]).toMatchObject({
      url: 'http://api/teachers/me/ghana-card',
      method: 'PUT',
      body: { number: 'GHA-123456789-0' },
    });
  });

  it('exposes ApiError as a throwable', () => {
    expect(() => {
      throw new ApiError(409, 'duplicate');
    }).toThrow('duplicate');
  });
});
