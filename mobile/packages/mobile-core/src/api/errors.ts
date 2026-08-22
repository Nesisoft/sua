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
