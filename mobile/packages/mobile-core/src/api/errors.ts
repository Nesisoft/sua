/**
 * `status` for a request that never got an HTTP response — it timed out or the
 * network dropped. Not a real status code, so it can't collide with one.
 */
export const NO_RESPONSE_STATUS = 0;

/** Did this fail without the server ever answering? */
export function isTimeoutError(err: unknown): boolean {
  return err instanceof ApiError && err.status === NO_RESPONSE_STATUS;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Extracts a human-readable message from a Nest error response body. */
/** The server's error message from a body already read as text (a native upload's response). */
export function errorFromText(status: number, text: string): string {
  try {
    const body = JSON.parse(text) as { message?: string | string[] };
    if (Array.isArray(body.message)) return body.message.join(', ');
    if (body.message) return body.message;
  } catch {
    // non-JSON body
  }
  return `Request failed (${status})`;
}

export async function extractError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { message?: string | string[] };
    if (Array.isArray(body.message)) return body.message.join(', ');
    if (body.message) return body.message;
  } catch {
    // non-JSON body
  }
  return `Request failed (${res.status})`;
}

/**
 * HTTP status the server uses to reject an account signing in to the wrong app
 * (a tutor opening the Parent app, say). `POST /auth/otp/verify` carries no
 * guards, so 403 from it is unambiguous — it can only be this rejection.
 */
export const WRONG_APP_STATUS = 403;

/**
 * Did this sign-in fail because the account belongs to a different Sua app?
 * Covers both the server's 403 and the client's own defence-in-depth check.
 */
export function isWrongAppError(err: unknown): boolean {
  return err instanceof ApiError && err.status === WRONG_APP_STATUS;
}
