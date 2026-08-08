import { AppConfigService } from '../../config/app-config.service';
import { ArkeselSmsSender } from './sms-sender';

/**
 * Unit coverage for the Arkesel SMS gateway (the self-serve alternative to Hubtel).
 * `fetch` is stubbed so the request shape and — importantly — both of Arkesel's
 * failure conventions are pinned down without touching the network.
 */
describe('ArkeselSmsSender', () => {
  const env = {
    ARKESEL_SMS_URL: 'https://sms.arkesel.com/api/v2/sms/send',
    ARKESEL_API_KEY: 'test-key',
    ARKESEL_SENDER_ID: 'Sua',
  };
  const config = { env } as unknown as AppConfigService;
  let fetchMock: jest.Mock;

  const jsonResponse = (status: number, body: unknown) =>
    ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it('trims a pasted API key so whitespace cannot corrupt the header', async () => {
    const padded = {
      env: { ...env, ARKESEL_API_KEY: ' test-key\n', ARKESEL_SENDER_ID: ' Sua ' },
    } as unknown as AppConfigService;
    fetchMock.mockResolvedValue(jsonResponse(200, { status: 'success', data: { id: 'm1' } }));

    await new ArkeselSmsSender(padded).send('+233240000000', 'hi');

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)['api-key']).toBe('test-key');
    expect(JSON.parse(init.body as string).sender).toBe('Sua');
  });

  it('posts the documented v2 payload and returns the provider ref', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { status: 'success', data: { id: 'msg_123', credits_used: 1 } }));

    const res = await new ArkeselSmsSender(config).send('+233240000000', 'Your Sua code is 123456');

    expect(res.providerRef).toBe('msg_123');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(env.ARKESEL_SMS_URL);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['api-key']).toBe('test-key');
    // Arkesel documents Ghana recipients without the leading "+".
    expect(JSON.parse(init.body as string)).toEqual({
      sender: 'Sua',
      message: 'Your Sua code is 123456',
      recipients: ['233240000000'],
    });
  });

  it('accepts a list-shaped data payload', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { status: 'success', data: [{ id: 'msg_456' }] }));
    await expect(new ArkeselSmsSender(config).send('+233240000000', 'hi')).resolves.toEqual({
      providerRef: 'msg_456',
    });
  });

  it('throws on a non-2xx response', async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, { message: 'Invalid API key' }));
    await expect(new ArkeselSmsSender(config).send('+233240000000', 'hi')).rejects.toThrow(/401.*Invalid API key/);
  });

  it('throws when a 200 carries a non-success status (e.g. insufficient balance)', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { status: 'error', message: 'Insufficient balance' }));
    await expect(new ArkeselSmsSender(config).send('+233240000000', 'hi')).rejects.toThrow(/Insufficient balance/);
  });

  it('fails fast when the API key is unset rather than calling out', async () => {
    const noKey = { env: { ...env, ARKESEL_API_KEY: '' } } as unknown as AppConfigService;
    await expect(new ArkeselSmsSender(noKey).send('+233240000000', 'hi')).rejects.toThrow(/ARKESEL_API_KEY/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
