import { AppConfigService } from '../../config/app-config.service';
import { HubtelSmsSender } from './sms-sender';

/**
 * Unit coverage for the Hubtel gateway, pinned to the documented **SMS for
 * Business** contract (POST /v1/messages/send on **sms.hubtel.com**, Basic auth,
 * **PascalCase** `{From, To, Content}`, success = 200/201 with `status: 0`).
 *
 * These assertions exist because we once "fixed" this to the retail platform's
 * contract (smsc.hubtel.com + lowercase keys) from the wrong doc, and every send
 * came back `status 100 — invalid api key credentials`. `fetch` is stubbed so the
 * request shape and the failure modes are verified without touching the network.
 */
describe('HubtelSmsSender (SMS for Business)', () => {
  const env = {
    HUBTEL_SMS_URL: 'https://sms.hubtel.com/v1/messages/send',
    HUBTEL_CLIENT_ID: 'client-id',
    HUBTEL_CLIENT_SECRET: 'client-secret',
    HUBTEL_SENDER_ID: 'Sua',
  };
  const config = { env } as unknown as AppConfigService;
  let fetchMock: jest.Mock;

  const jsonResponse = (status: number, body: unknown) =>
    ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

  /** The real 201 body observed from sms.hubtel.com. */
  const accepted = {
    rate: 0.0243,
    messageId: '5ceaf307-f749-41be-8e92-2245461ab9e5',
    status: 0,
    networkId: '62001',
    clientReference: null,
    statusDescription: 'request submitted successfully',
  };

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it('posts the documented business payload with Basic auth', async () => {
    fetchMock.mockResolvedValue(jsonResponse(201, accepted));

    const res = await new HubtelSmsSender(config).send('+233240000000', 'Your Sua code is 123456');

    expect(res.providerRef).toBe('5ceaf307-f749-41be-8e92-2245461ab9e5');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    // Business host — NOT the retail smsc.hubtel.com.
    expect(url).toBe('https://sms.hubtel.com/v1/messages/send');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe(
      `Basic ${Buffer.from('client-id:client-secret').toString('base64')}`,
    );
    // PascalCase keys, and `To` is a bare MSISDN with the E.164 "+" stripped.
    expect(JSON.parse(init.body as string)).toEqual({
      From: 'Sua',
      To: '233240000000',
      Content: 'Your Sua code is 123456',
    });
  });

  it('accepts HTTP 200 as well as the documented 201', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { ...accepted, messageId: 'm200' }));
    await expect(new HubtelSmsSender(config).send('+233240000000', 'hi')).resolves.toEqual({
      providerRef: 'm200',
    });
  });

  it('trims credentials so a pasted newline cannot corrupt the Basic header', async () => {
    // Dashboard copy-paste routinely appends whitespace; untrimmed it produces an
    // opaque `status 100` rejection that looks identical to a wrong key.
    const padded = {
      env: {
        ...env,
        HUBTEL_SMS_URL: ' https://sms.hubtel.com/v1/messages/send\n',
        HUBTEL_CLIENT_ID: ' client-id\n',
        HUBTEL_CLIENT_SECRET: 'client-secret \n',
        HUBTEL_SENDER_ID: ' Sua ',
      },
    } as unknown as AppConfigService;
    fetchMock.mockResolvedValue(jsonResponse(201, accepted));

    await new HubtelSmsSender(padded).send('+233240000000', 'hi');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://sms.hubtel.com/v1/messages/send');
    expect((init.headers as Record<string, string>).authorization).toBe(
      `Basic ${Buffer.from('client-id:client-secret').toString('base64')}`,
    );
    expect(JSON.parse(init.body as string).From).toBe('Sua');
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

  it('throws when a 201 carries a non-zero status (rejected, not delivered)', async () => {
    // The trap this guards: the business platform returns rejections on a 201.
    fetchMock.mockResolvedValue(
      jsonResponse(201, { status: 1, statusDescription: 'Invalid Destination Address' }),
    );
    await expect(new HubtelSmsSender(config).send('+233240000000', 'hi')).rejects.toThrow(
      /Invalid Destination Address/,
    );
  });

  it('explains a bare status code when the response omits a description', async () => {
    fetchMock.mockResolvedValue(jsonResponse(201, { status: 12 }));
    await expect(new HubtelSmsSender(config).send('+233240000000', 'hi')).rejects.toThrow(
      /fund the Hubtel account/,
    );
  });
});
