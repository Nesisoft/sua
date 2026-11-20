import { PROFILE_PHOTO_CONTENT_TYPES } from './teachers';

/**
 * Content types Sua accepts for a file a user sends.
 *
 * Files come in two ways, and both check this list: a profile photo through a
 * presigned upload (`POST /storage/uploads`), and a KYC document (Ghana Card
 * images, academic certificates, GES licences) sent to the API itself
 * (`POST /teachers/me/documents/:docType`), which encrypts it before storing it.
 * On the document path the type also travels inside the encryption and is the
 * type the file is served as when an admin opens it.
 *
 * It used to be unvalidated. A registered teacher could declare `text/html`,
 * upload a document, and have a reviewing admin's browser render attacker-written
 * markup from the storage origin. Validating it here closes that at the entrance,
 * which is the only place that works on every provider: a download-side
 * `ResponseContentType` override is advisory and some S3-compatible stores
 * (Cloudflare R2 among them, reportedly) ignore it.
 *
 * This list alone is only half the control. It bounds what a client DECLARES;
 * `StorageService.getSignedUploadUrl` is what makes the declaration binding, by
 * signing the type into the presigned PUT so that storage cannot accept any
 * other. Changing one without the other reopens the gap.
 *
 * `image/svg+xml` is deliberately absent for the same reason it is absent from
 * `PROFILE_PHOTO_CONTENT_TYPES`: an SVG is a document that can carry script.
 *
 * What IS here, and why:
 *  - the profile-photo raster types, since photos share this endpoint (spread
 *    rather than retyped, so adding a photo format cannot silently fail to
 *    upload). Photos are narrowed again to that list when the key is claimed;
 *  - `application/pdf`, because certificates are commonly PDFs and the document
 *    picker offers them (browsers render PDFs in a sandboxed viewer);
 *  - the remaining common raster formats, because the KYC document picker offers
 *    `image/*` and a tutor photographing or scanning a certificate can
 *    legitimately produce one. None of them render as markup, so the cost of
 *    allowing them is nil and the cost of refusing is a tutor blocked from
 *    verification by a file format;
 *  - `application/octet-stream`, because the document picker falls back to it
 *    when a device reports no MIME type — and a browser downloads it rather
 *    than rendering it, so it is safe.
 *
 * Everything else is refused. The types that matter are the ones a browser
 * executes as a document — `text/html`, `image/svg+xml`, `application/xhtml+xml`,
 * `text/xml` — and a deny-by-default list is what keeps the next one of those
 * out without anyone having to think of it first.
 */
export const UPLOAD_CONTENT_TYPES: readonly string[] = [
  ...new Set([
    ...PROFILE_PHOTO_CONTENT_TYPES,
    'image/gif',
    'image/bmp',
    'image/tiff',
    'application/pdf',
    'application/octet-stream',
  ]),
];

export function isUploadContentType(value: string | null | undefined): boolean {
  return typeof value === 'string' && UPLOAD_CONTENT_TYPES.includes(value.toLowerCase());
}

/**
 * The largest file a presigned upload may carry: 10 MiB.
 *
 * Every upload Sua takes is a tutor's: a Ghana Card photo, a certificate (often
 * a multi-page scan), a GES licence, or a profile photo the app has already
 * shrunk to 512px. Ten megabytes is roomy for the biggest of those, and a hard
 * ceiling on what one link can put in storage at Sua's expense.
 *
 * Like the content type, the limit is binding only because it is SIGNED:
 * `StorageService.getSignedUploadUrl` puts the exact byte count into the URL as
 * a signed `content-length`, so the store refuses a PUT of any other size. The
 * client reads that size from the file it is about to send, and checks it
 * against this constant first so an oversized file is refused in words rather
 * than as a bare 400 after the picker has closed.
 */
export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

/** "14.2 MB" — for telling someone how big a file is, not for accounting. */
export function describeFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
}
