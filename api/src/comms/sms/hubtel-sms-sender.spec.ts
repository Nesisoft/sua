import { AppConfigService } from '../../config/app-config.service';
import { HubtelSmsSender } from './sms-sender';

/**
 * Unit coverage for the Hubtel SMS gateway, pinned to the documented
 * **Regular Send** contract (POST /v1/messages/send on smsc.hubtel.com, Basic
 * auth, lowercase `{from, to, content}`). `fetch` is stubbed so the request shape
 * and the failure modes are verified without touching the network.
 */
describe('HubtelSmsSender (Regular Send)', () => {
  const env = {
    HUBTEL_SMS_URL: 'https://smsc.hubtel.com/v1/messages/send',
    HUBTEL_CLIENT_ID: 'client-id',
    HUBTEL_CLIENT_SECRET: 'client-secret',
    HUBTEL_SENDER_ID: 'Sua',
  };
  const config = { env } as unknown as AppConfigService;
  let fetchMock: jest.Mock;

  const jsonResponse = (status: number, body: unknown) =>
    ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it('posts the documented Regular Send payload with Basic auth', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        rate: 0.03,
        messageId: 'c9d729d6-a802-425e-9862-9fe4c0f09d63',
        status: 0,
        statusDescription: null,
        networkId: '',
      }),
    );

    const res = await new HubtelSmsSender(config).send('+233240000000', 'Your Sua code is 123456');

    expect(res.providerRef).toBe('c9d729d6-a802-425e-9862-9fe4c0f09d63');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://smsc.hubtel.com/v1/messages/send');
    expect(init.method).toBe('POST');
    // Basic base64(clientId:clientSecret)
    expect((init.headers as Record<string, string>).authorization).toBe(
      `Basic ${Buffer.from('client-id:client-secret').toString('base64')}`,
    );
    // Documented keys are lowercase, and `to` stays full E.164.
    expect(JSON.parse(init.body as string)).toEqual({
      from: 'Sua',
      to: '+233240000000',
      content: 'Your Sua code is 123456',
    });
  });

  it('trims credentials so a pasted newline cannot corrupt the Basic header', async () => {
    // Dashboard copy-paste routinely appends whitespace; untrimmed it produces an
    // opaque `status 100 — invalid api key credentials` rejection from Hubtel.
    const padded = {
      env: {
        ...env,
        HUBTEL_SMS_URL: ' https://smsc.hubtel.com/v1/messages/send\n',
        HUBTEL_CLIENT_ID: ' client-id\n',
        HUBTEL_CLIENT_SECRET: 'client-secret \n',
        HUBTEL_SENDER_ID: ' Sua ',
      },
    } as unknown as AppConfigService;
    fetchMock.mockResolvedValue(jsonResponse(200, { messageId: 'm1', status: 0 }));

    await new HubtelSmsSender(padded).send('+233240000000', 'hi');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://smsc.hubtel.com/v1/messages/send');
    expect((init.headers as Record<string, string>).authorization).toBe(
      `Basic ${Buffer.from('client-id:client-secret').toString('base64')}`,
    );
    expect(JSON.parse(init.body as string).from).toBe('Sua');
  });

  it('treats whitespace-only credentials as unset', async () => {
    const blank = { env: { ...env, HUBTEL_CLIENT_SECRET: '   ' } } as unknown as AppConfigService;
    await expect(new HubtelSmsSender(blank).send('+233240000000', 'hi')).rejects.toThrow(
      /HUBTEL_CLIENT_ID\/SECRET/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throws on a non-2xx response', async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, { message: 'Unauthorized' }));
    await expect(new HubtelSmsSender(config).send('+233240000000', 'hi')).rejects.toThrow(/401/);
  });

  it('throws when a 200 carries a non-zero status (rejected, not delivered)', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { status: 1, statusDescription: 'Invalid Destination Address' }),
    );
    await expect(new HubtelSmsSender(config).send('+233240000000', 'hi')).rejects.toThrow(
      /Invalid Destination Address/,
    );
  });

  it('fails fast when credentials are unset rather than calling out', async () => {
    const noCreds = { env: { ...env, HUBTEL_CLIENT_ID: '' } } as unknown as AppConfigService;
    await expect(new HubtelSmsSender(noCreds).send('+233240000000', 'hi')).rejects.toThrow(
      /HUBTEL_CLIENT_ID/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
