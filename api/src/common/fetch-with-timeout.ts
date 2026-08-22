import { GatewayTimeoutException } from '@nestjs/common';

/**
 * Default ceiling for an outbound call to a third party (Paystack, Hubtel,
 * Arkesel, FCM). Generous — these normally answer in well under a second — but
 * bounded, which is the point.
 */
export const OUTBOUND_TIMEOUT_MS = 15_000;

/**
 * `fetch` with a hard deadline.
 *
 * Node's fetch has NO default timeout. A half-open socket to a payment or SMS
 * gateway therefore hangs forever, and it hangs holding whatever it was called
 * from — most acutely the Hubtel send on the OTP path, where one dead socket
 * would leave a login request open indefinitely. Every outbound call in the API
 * goes through here.
 *
 * Throws `GatewayTimeoutException` (504) so the failure is attributed to the
 * upstream service rather than surfacing as an opaque 500.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = OUTBOUND_TIMEOUT_MS,
  label = 'upstream service',
): Promise<Response> {
  // Two mechanisms on purpose. `abort()` releases the socket, and the raced
  // rejection settles OUR promise even if the fetch implementation ignores the
  // signal — depending on the thing that is already misbehaving would defeat the
  // point of the guard.
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new GatewayTimeoutException(`${label} did not respond within ${timeoutMs / 1000}s`));
    }, timeoutMs);
  });

  try {
    const call = fetch(url, { ...init, signal: controller.signal });
    call.catch(() => undefined); // the race loser must not go unhandled
    return await Promise.race([call, deadline]);
  } catch (err) {
    if (controller.signal.aborted) {
      throw new GatewayTimeoutException(`${label} did not respond within ${timeoutMs / 1000}s`);
    }
    throw err;
  } finally {
    // Always clear: a lingering timer keeps the event loop busy and, in tests,
    // keeps Jest from exiting.
    if (timer) clearTimeout(timer);
  }
}
