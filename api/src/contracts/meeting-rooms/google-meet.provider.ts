import { Injectable, Logger } from '@nestjs/common';
import { createSign } from 'node:crypto';
import { isGoogleMeetLink } from '@sua/shared';
import { fetchWithTimeout } from '../../common/fetch-with-timeout';
import { AppConfigService } from '../../config/app-config.service';
import { MeetingRoom, MeetingRoomProvider, SPACE_NAME } from './meeting-room-provider';

/** The one permission Sua asks Google for: rooms this app creates, and nothing else. */
export const MEET_SCOPE = 'https://www.googleapis.com/auth/meetings.space.created';
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';

/**
 * Every new room's settings.
 *
 *  - OPEN: anyone with the link joins without asking. Nobody from Sua is in the
 *    room to let people in, and Business Starter has no co-hosts, so a room that
 *    makes people ask would never let anyone in.
 *  - Recording, transcripts and Google's automatic notes off, and no attendance
 *    report. Business Starter has none of these anyway; saying so here keeps it
 *    true if the edition ever changes.
 *  - Moderation off: with no host present, "hosts only" would stop the tutor
 *    sharing their screen.
 */
export const ROOM_CONFIG = {
  accessType: 'OPEN',
  entryPointAccess: 'ALL',
  moderation: 'OFF',
  attendanceReportGenerationType: 'DO_NOT_GENERATE',
  artifactConfig: {
    recordingConfig: { autoRecordingGeneration: 'OFF' },
    transcriptionConfig: { autoTranscriptionGeneration: 'OFF' },
    smartNotesConfig: { autoSmartNotesGeneration: 'OFF' },
  },
} as const;

interface ServiceAccountKey {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

/**
 * Google Meet REST API v2, as one Workspace user (`GOOGLE_MEET_ORGANIZER`)
 * through a service account with domain-wide delegation.
 *
 * Signs its own JWT with node `crypto`, as FcmPushSender does, so there is no
 * Google client library to add. The access token is kept in memory rather than
 * Redis: rooms are created a few times a day, and a Redis round trip per call
 * would cost more than an occasional fresh token.
 */
@Injectable()
export class GoogleMeetProvider implements MeetingRoomProvider {
  private readonly logger = new Logger(GoogleMeetProvider.name);
  private token: { value: string; expiresAt: number } | null = null;
  private tokenInFlight: Promise<string> | null = null;

  constructor(private readonly config: AppConfigService) {}

  async create(): Promise<MeetingRoom> {
    let res = await this.call('POST', '/v2/spaces', { config: ROOM_CONFIG });
    if (res.status === 400) {
      // A setting this Workspace edition does not offer is refused as a 400,
      // which would leave every online arrangement with no room. Fall back to
      // the one setting that matters — anyone with the link can join — and say so.
      this.logger.warn(`Meet refused the full room settings (${await describe(res)}); creating with access only.`);
      res = await this.call('POST', '/v2/spaces', { config: { accessType: ROOM_CONFIG.accessType } });
    }
    if (!res.ok) throw new Error(`Google Meet could not create a room (${await describe(res)})`);
    const body = (await res.json()) as { name?: unknown; meetingUri?: unknown };
    if (typeof body.name !== 'string' || !SPACE_NAME.test(body.name)) {
      throw new Error('Google Meet returned a room without a usable id.');
    }
    if (!isGoogleMeetLink(body.meetingUri)) {
      throw new Error('Google Meet returned a room without a usable link.');
    }
    return { space: body.name, uri: body.meetingUri };
  }

  async setOpen(space: string, open: boolean): Promise<void> {
    assertSpace(space);
    const res = await this.call('PATCH', `/v2/${space}?updateMask=config.accessType`, {
      config: { accessType: open ? 'OPEN' : 'RESTRICTED' },
    });
    if (!res.ok) {
      throw new Error(`Google Meet could not ${open ? 'open' : 'lock'} ${space} (${await describe(res)})`);
    }
  }

  async endCall(space: string): Promise<void> {
    assertSpace(space);
    const res = await this.call('POST', `/v2/${space}:endActiveConference`, {});
    // "Ends an active conference (if there's one)". Google's reply when there is
    // none is not documented, so a 4xx here is reported, not treated as a lock
    // failure: the room itself is already closed by setOpen(false).
    if (!res.ok) throw new Error(`Google Meet could not end the call in ${space} (${await describe(res)})`);
  }

  /** One request, retried once with a fresh token if Google says the token is no good. */
  private async call(method: string, path: string, body: unknown): Promise<Response> {
    const send = async (): Promise<Response> =>
      fetchWithTimeout(`${this.config.env.GOOGLE_MEET_BASE_URL}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${await this.accessToken()}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      }, undefined, 'Google Meet');
    const res = await send();
    if (res.status !== 401) return res;
    this.token = null;
    return send();
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now()) return this.token.value;
    // Concurrent callers share one exchange rather than each minting a token.
    this.tokenInFlight ??= this.exchange().finally(() => {
      this.tokenInFlight = null;
    });
    return this.tokenInFlight;
  }

  private async exchange(): Promise<string> {
    const key = this.key();
    const tokenUri = key.token_uri ?? DEFAULT_TOKEN_URI;
    const res = await fetchWithTimeout(tokenUri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: signAssertion(key, this.config.env.GOOGLE_MEET_ORGANIZER.trim(), tokenUri),
      }).toString(),
    }, undefined, 'Google sign-in');
    if (!res.ok) {
      // The usual causes, in order: domain-wide delegation not granted for this
      // scope, the organizer not a user in that Workspace, the Meet API not
      // enabled in the key's project. Google's reply says which.
      throw new Error(`Google sign-in for Meet failed (${await describe(res)})`);
    }
    const json = (await res.json()) as { access_token?: unknown; expires_in?: unknown };
    if (typeof json.access_token !== 'string') throw new Error('Google sign-in for Meet returned no token.');
    const lifetime = typeof json.expires_in === 'number' ? json.expires_in : 3600;
    // Kept a little short of Google's expiry so a token never dies mid-call.
    this.token = { value: json.access_token, expiresAt: Date.now() + Math.max(60, lifetime - 120) * 1000 };
    return json.access_token;
  }

  private key(): ServiceAccountKey {
    const key = JSON.parse(this.config.env.GOOGLE_MEET_SERVICE_ACCOUNT_JSON) as ServiceAccountKey;
    // A key pasted into a dashboard commonly carries escaped newlines.
    return { ...key, private_key: key.private_key.replace(/\\n/g, '\n') };
  }
}

/** The signed JWT for a service account acting as `subject` (domain-wide delegation). */
export function signAssertion(key: ServiceAccountKey, subject: string, audience: string, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const encode = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url');
  const input = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
    iss: key.client_email,
    sub: subject,
    scope: MEET_SCOPE,
    aud: audience,
    iat,
    exp: iat + 3600,
  })}`;
  return `${input}.${createSign('RSA-SHA256').update(input).sign(key.private_key, 'base64url')}`;
}

function assertSpace(space: string): void {
  if (!SPACE_NAME.test(space)) throw new Error('Not a Google Meet room id.');
}

/** Status plus the start of Google's error message — never a token or a key. */
async function describe(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  let message = text;
  try {
    const parsed = JSON.parse(text) as { error?: { message?: unknown; error_description?: unknown }; error_description?: unknown };
    const m = parsed.error?.message ?? parsed.error_description;
    if (typeof m === 'string') message = m;
  } catch {
    // Not JSON; keep the text.
  }
  return `${res.status}${message ? `: ${message.slice(0, 300)}` : ''}`;
}
