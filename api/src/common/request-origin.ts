import type { Request } from 'express';

/**
 * The public origin this request arrived on, so a link we hand out points back
 * at this very deployment with nothing to configure — right on localhost, on
 * Render, and anywhere else.
 *
 * Reads `x-forwarded-proto` explicitly rather than `req.protocol`: behind
 * Render's proxy the socket is plain HTTP, and without `trust proxy` Express
 * would report `http` — producing links a browser refuses to treat as secure.
 *
 * Six modules build absolute URLs this way (the student-join page, the payment
 * return, KYC and profile photos, booking and escrow checkout, the inbox). It
 * lives here rather than in whichever controller happened to need it first, so
 * the seventh caller does not have to go looking in `sessions/`.
 */
export function requestOrigin(req: Request): string | undefined {
  const host = req.headers['x-forwarded-host'] ?? req.headers.host;
  if (!host) return undefined;
  const forwarded = req.headers['x-forwarded-proto'];
  const proto = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim();
  return `${proto || req.protocol || 'https'}://${Array.isArray(host) ? host[0] : host}`;
}
