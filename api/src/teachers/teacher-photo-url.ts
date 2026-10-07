/**
 * The stable, public URL for a tutor's approved photo.
 *
 * Deliberately NOT a presigned storage URL. The bucket is private and signed
 * URLs expire in STORAGE_SIGNED_URL_TTL_SECONDS (300s by default), so one
 * embedded in a search result would 403 on every card a few minutes after the
 * parent searched — and search results are cached by the client, which is the
 * whole point of caching them. This URL never expires; the endpoint behind it
 * signs a fresh one per request.
 *
 * Built from the origin the request arrived on (as the payment-return and
 * student-join links already are) so it is correct on localhost, on Render and
 * on any future domain with nothing to configure.
 *
 * Returns undefined when there is no approved photo, which is what makes the
 * DTO field null rather than a URL that would 404 on every card.
 */
export function teacherPhotoUrl(
  teacherId: string,
  photoKey: string | null,
  origin: string | undefined,
): string | undefined {
  if (!photoKey) return undefined;
  const base = (origin ?? '').trim().replace(/\/+$/, '');
  if (!base) return undefined;
  return `${base}/teachers/${teacherId}/photo`;
}
