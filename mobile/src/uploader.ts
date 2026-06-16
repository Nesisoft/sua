import type { SuaApi } from './api';

/**
 * Abstracts KYC document capture so the onboarding screens don't depend on a
 * native picker directly — mirrors how Phase 0 hid SMS behind OtpSender.
 *
 * The default `placeholderUploader` requests a signed URL and PUTs a small
 * marker payload, returning the object key. A real device build swaps in
 * expo-document-picker / expo-image-picker to upload the actual file bytes to
 * the same signed URL.
 */
export interface DocumentUploader {
  upload(api: SuaApi, docType: string): Promise<string>;
}

export const placeholderUploader: DocumentUploader = {
  async upload(api: SuaApi, docType: string): Promise<string> {
    const { url, key } = await api.createUpload('text/plain');
    await fetch(url, {
      method: 'PUT',
      body: `sua placeholder document: ${docType}`,
      headers: { 'content-type': 'text/plain' },
    });
    return key;
  },
};
