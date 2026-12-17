import { createVerify, generateKeyPairSync } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AppConfigService } from '../../config/app-config.service';
import { envSchema, googleMeetConfigIssue, type Env } from '../../config/env.schema';
import { GoogleMeetProvider, MEET_SCOPE, ROOM_CONFIG, signAssertion } from './google-meet.provider';

interface Seen {
  method: string;
  path: string;
  auth?: string;
  body: string;
}

/** A local stand-in for oauth2.googleapis.com and meet.googleapis.com. */
async function stub(
  handle: (req: Seen) => { status: number; body: unknown },
): Promise<{ base: string; seen: Seen[]; server: Server }> {
  const seen: Seen[] = [];
  const server = createServer((req: IncomingMessage, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const s: Seen = { method: req.method!, path: req.url!, auth: req.headers.authorization, body };
      seen.push(s);
      const out = handle(s);
      res.writeHead(out.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, server };
}

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

function provider(base: string): GoogleMeetProvider {
  const env = {
    MEETING_ROOM_PROVIDER: 'google',
    GOOGLE_MEET_ORGANIZER: 'lessons@nesisoft.com',
    GOOGLE_MEET_BASE_URL: base,
    // Escaped newlines, as a key pasted into a dashboard usually has them.
    GOOGLE_MEET_SERVICE_ACCOUNT_JSON: JSON.stringify({
      client_email: 'sua-meet@sua-gh.iam.gserviceaccount.com',
      private_key: pem.replace(/\n/g, '\\n'),
      token_uri: `${base}/token`,
    }),
  } as unknown as Env;
  return new GoogleMeetProvider(new AppConfigService(env));
}

/** Google's normal answers. */
function google(over: Partial<Record<string, { status: number; body: unknown }>> = {}) {
  let tokens = 0;
  return (s: Seen) => {
    const key = `${s.method} ${s.path.split('?')[0]}`;
    if (over[key]) return over[key]!;
    if (key === 'POST /token') return { status: 200, body: { access_token: `tok-${++tokens}`, expires_in: 3600 } };
    if (key === 'POST /v2/spaces') {
      return { status: 200, body: { name: 'spaces/jQCFfuBOdN5z', meetingUri: 'https://meet.google.com/abc-mnop-xyz' } };
    }
    return { status: 200, body: {} };
  };
}

describe('GoogleMeetProvider', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

  it('signs in as the organizer with the one Meet scope, with a signature Google can verify', async () => {
    const g = await stub(google());
    server = g.server;
    await provider(g.base).create();

    const exchange = g.seen.find((s) => s.path === '/token')!;
    const form = new URLSearchParams(exchange.body);
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const [h, c, sig] = form.get('assertion')!.split('.');
    const claims = JSON.parse(Buffer.from(c, 'base64url').toString());
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(claims).toMatchObject({
      iss: 'sua-meet@sua-gh.iam.gserviceaccount.com',
      sub: 'lessons@nesisoft.com',
      scope: MEET_SCOPE,
      aud: `${g.base}/token`,
    });
    expect(claims.exp - claims.iat).toBe(3600);
    const ok = createVerify('RSA-SHA256').update(`${h}.${c}`).verify(publicKey, sig, 'base64url');
    expect(ok).toBe(true);
  });

  it('creates an open room with recording, transcripts and notes off', async () => {
    const g = await stub(google());
    server = g.server;
    const room = await provider(g.base).create();

    expect(room).toEqual({ space: 'spaces/jQCFfuBOdN5z', uri: 'https://meet.google.com/abc-mnop-xyz' });
    const create = g.seen.find((s) => s.path === '/v2/spaces')!;
    expect(create.method).toBe('POST');
    expect(create.auth).toBe('Bearer tok-1');
    expect(JSON.parse(create.body)).toEqual({ config: ROOM_CONFIG });
    expect(ROOM_CONFIG).toMatchObject({
      accessType: 'OPEN',
      attendanceReportGenerationType: 'DO_NOT_GENERATE',
      artifactConfig: {
        recordingConfig: { autoRecordingGeneration: 'OFF' },
        transcriptionConfig: { autoTranscriptionGeneration: 'OFF' },
        smartNotesConfig: { autoSmartNotesGeneration: 'OFF' },
      },
    });
  });

  it('falls back to access-only settings when Google refuses the full ones', async () => {
    let first = true;
    const g = await stub((s) => {
      if (s.path === '/v2/spaces' && first) {
        first = false;
        return { status: 400, body: { error: { message: 'Invalid value at config.moderation' } } };
      }
      return google()(s);
    });
    server = g.server;
    await provider(g.base).create();
    const creates = g.seen.filter((s) => s.path === '/v2/spaces');
    expect(creates).toHaveLength(2);
    expect(JSON.parse(creates[1].body)).toEqual({ config: { accessType: 'OPEN' } });
  });

  it('refuses a reply that is not a Google Meet room', async () => {
    for (const body of [
      { name: 'spaces/abc', meetingUri: 'https://evil.example/abc' },
      { name: '../../etc', meetingUri: 'https://meet.google.com/abc-mnop-xyz' },
      {},
    ]) {
      const g = await stub(google({ 'POST /v2/spaces': { status: 200, body } }));
      await expect(provider(g.base).create()).rejects.toThrow(/usable/);
      await new Promise<void>((r) => g.server.close(() => r()));
    }
  });

  it('locks and reopens with an access-type patch, and ends the call', async () => {
    const g = await stub(google());
    server = g.server;
    const meet = provider(g.base);
    await meet.setOpen('spaces/jQCFfuBOdN5z', false);
    await meet.setOpen('spaces/jQCFfuBOdN5z', true);
    await meet.endCall('spaces/jQCFfuBOdN5z');

    const patches = g.seen.filter((s) => s.method === 'PATCH');
    expect(patches.map((p) => p.path)).toEqual([
      '/v2/spaces/jQCFfuBOdN5z?updateMask=config.accessType',
      '/v2/spaces/jQCFfuBOdN5z?updateMask=config.accessType',
    ]);
    expect(patches.map((p) => JSON.parse(p.body).config.accessType)).toEqual(['RESTRICTED', 'OPEN']);
    expect(g.seen.some((s) => s.method === 'POST' && s.path === '/v2/spaces/jQCFfuBOdN5z:endActiveConference')).toBe(true);
    // One sign-in for all three calls.
    expect(g.seen.filter((s) => s.path === '/token')).toHaveLength(1);
  });

  it('never puts an unchecked room id into a URL', async () => {
    const g = await stub(google());
    server = g.server;
    const meet = provider(g.base);
    for (const bad of ['spaces/../../token', 'spaces/a?x=1', 'conferenceRecords/abc', 'spaces/']) {
      await expect(meet.setOpen(bad, false)).rejects.toThrow('Not a Google Meet room id.');
      await expect(meet.endCall(bad)).rejects.toThrow('Not a Google Meet room id.');
    }
    expect(g.seen).toHaveLength(0);
  });

  it('signs in again once when Google says the token is no good', async () => {
    let rejected = false;
    const g = await stub((s) => {
      if (s.method === 'PATCH' && !rejected) {
        rejected = true;
        return { status: 401, body: { error: { message: 'Request had invalid authentication credentials.' } } };
      }
      return google()(s);
    });
    server = g.server;
    await provider(g.base).setOpen('spaces/jQCFfuBOdN5z', false);
    const patches = g.seen.filter((s) => s.method === 'PATCH');
    expect(patches).toHaveLength(2);
    expect(g.seen.filter((s) => s.path === '/token')).toHaveLength(2);
  });

  it("reports Google's reason when sign-in fails, without the key", async () => {
    const g = await stub(
      google({
        'POST /token': {
          status: 401,
          body: { error: 'unauthorized_client', error_description: 'Client is unauthorized to retrieve access tokens using this method.' },
        },
      }),
    );
    server = g.server;
    const failure = provider(g.base).create();
    await expect(failure).rejects.toThrow('Google sign-in for Meet failed (401: Client is unauthorized');
    await expect(failure).rejects.not.toThrow(/PRIVATE KEY/);
  });

  it('signAssertion puts the organizer in sub (domain-wide delegation)', () => {
    const jwt = signAssertion({ client_email: 'x@y', private_key: pem }, 'lessons@nesisoft.com', 'https://aud', 0);
    expect(JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString())).toEqual({
      iss: 'x@y',
      sub: 'lessons@nesisoft.com',
      scope: MEET_SCOPE,
      aud: 'https://aud',
      iat: 0,
      exp: 3600,
    });
  });
});

describe('MEETING_ROOM_PROVIDER', () => {
  // Just this one setting, so the test does not need a whole valid environment.
  const parse = (v: unknown) => envSchema.shape.MEETING_ROOM_PROVIDER.safeParse(v);

  it('is the tutor setting when unset or blank, as Render may create it', () => {
    for (const v of [undefined, '', '   ']) {
      const r = parse(v);
      expect(r.success && r.data).toBe('tutor');
    }
    expect(parse(' google ').success && parse(' google ').data).toBe('google');
  });

  it('refuses anything but tutor or google', () => {
    expect(parse('zoom').success).toBe(false);
  });
});

describe('googleMeetConfigIssue', () => {
  const base = {
    MEETING_ROOM_PROVIDER: 'google' as const,
    GOOGLE_MEET_ORGANIZER: 'lessons@nesisoft.com',
    GOOGLE_MEET_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'a@b', private_key: 'k' }),
  };

  it('asks nothing under the tutor setting', () => {
    expect(googleMeetConfigIssue({ ...base, MEETING_ROOM_PROVIDER: 'tutor', GOOGLE_MEET_ORGANIZER: '' })).toBeNull();
  });

  it('accepts a complete setup', () => {
    expect(googleMeetConfigIssue(base)).toBeNull();
  });

  it('names what is missing, and never echoes the key', () => {
    expect(googleMeetConfigIssue({ ...base, GOOGLE_MEET_ORGANIZER: '' })).toMatch(/^GOOGLE_MEET_ORGANIZER/);
    const bad = googleMeetConfigIssue({ ...base, GOOGLE_MEET_SERVICE_ACCOUNT_JSON: '{"private_key":"SECRET' });
    expect(bad).toMatch(/not valid JSON/);
    expect(bad).not.toContain('SECRET');
    expect(googleMeetConfigIssue({ ...base, GOOGLE_MEET_SERVICE_ACCOUNT_JSON: '{}' })).toMatch(/no client_email/);
  });
});
