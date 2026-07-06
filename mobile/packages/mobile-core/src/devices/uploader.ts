import * as ImagePicker from 'expo-image-picker';
import type { SuaApi } from '../api/client';

/**
 * Abstracts KYC document capture so onboarding screens don't depend on a native
 * picker directly (mirrors how Phase 0 hid SMS behind OtpSender). The placeholder
 * requests a signed URL and PUTs a marker; the real uploader picks an image and
 * PUTs its bytes to the same signed URL.
 */
export interface DocumentUploader {
  upload(api: SuaApi, docType: string): Promise<string>;
}

/** Dev/preview uploader — no native picker; PUTs a small marker payload. */
export const placeholderUploader: DocumentUploader = {
  async upload(api, docType) {
    const { url, key } = await api.createUpload('text/plain');
    await fetch(url, {
      method: 'PUT',
      body: `sua placeholder document: ${docType}`,
      headers: { 'content-type': 'text/plain' },
    });
    return key;
  },
};

/** Real device uploader — expo-image-picker → signed URL → object key. */
export const imagePickerUploader: DocumentUploader = {
  async upload(api, _docType) {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.7,
    });
    if (result.canceled || result.assets.length === 0) {
      throw new Error('No document selected');
    }
    const asset = result.assets[0];
    const contentType = asset.mimeType ?? 'image/jpeg';
    const { url, key } = await api.createUpload(contentType);
    const blob = await (await fetch(asset.uri)).blob();
    await fetch(url, { method: 'PUT', body: blob, headers: { 'content-type': contentType } });
    return key;
  },
};
