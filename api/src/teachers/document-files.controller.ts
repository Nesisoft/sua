import { Controller, Get, Param, ParseUUIDPipe, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { DocumentFilesService } from './document-files.service';

/**
 * The page policy a decrypted document is served under.
 *
 * Only images, PDFs and raw downloads can come out of here — the type was
 * checked against `UPLOAD_CONTENT_TYPES` when the file came in and travelled
 * inside the encryption since, and helmet adds `nosniff` — so nothing on this
 * response can run as a page. This replaces helmet's site-wide policy rather
 * than adding to it, because that policy's `object-src 'none'` can stop a
 * browser's own PDF viewer from opening a PDF certificate, and its
 * `frame-ancestors 'self'` is looser than this needs: a national ID is never to
 * be framed by anything.
 */
export const DOCUMENT_RESPONSE_CSP =
  "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; object-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/**
 * Opens a tutor's verification document for an admin.
 *
 * No auth guard, deliberately: the console opens these in a new tab, which
 * cannot carry its Bearer token. The link itself is the credential — signed,
 * made out to one admin, and valid for a few minutes (see
 * `DocumentFilesService.viewUrl`).
 */
@Controller('kyc-files')
export class DocumentFilesController {
  constructor(private readonly files: DocumentFilesService) {}

  @Get(':id')
  async open(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('e') e: string | undefined,
    @Query('v') v: string | undefined,
    @Query('s') s: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.files.openWithLink(id, { e, v, s });
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Length', String(file.bytes.length));
    res.setHeader('Content-Disposition', `inline; filename="${file.filename}"`);
    // A decrypted national ID must not sit in any cache between here and the
    // admin, nor in the admin's own browser cache once the tab is closed.
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', DOCUMENT_RESPONSE_CSP);
    res.end(file.bytes);
  }
}
