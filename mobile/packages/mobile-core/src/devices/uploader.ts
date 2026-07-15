import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import type { SuaApi } from '../api/client';

/**
 * Abstracts KYC document capture so onboarding screens don't depend on a native
 * picker directly (mirrors how Phase 0 hid SMS behind OtpSender). The placeholder
 * requests a signed URL and PUTs a marker; the real uploader picks an image (or,
 * for certificates/licences, an image or PDF) and streams its bytes to the URL.
 */
export interface DocumentUploader {
  upload(api: SuaApi, docType: string): Promise<string>;
}

/** Doc types that may be a PDF *or* an image (scans); the rest are photos only. */
const DOCUMENT_DOC_TYPES = new Set(['academic_certificate', 'ges_licence']);

interface PickedFile {
  uri: string;
  contentType: string;
  /** True when picked via the document picker — its cache path needs the new FS API. */
  viaDocumentPicker: boolean;
}

/** Pick a photo (Ghana Card) or a document (certificate/licence: image or PDF). */
async function pickFile(docType: string): Promise<PickedFile> {
  if (DOCUMENT_DOC_TYPES.has(docType)) {
    // Lazy-import (mirrors the expo-notifications guard) so it never loads on web
    // or in the parent bundle at startup.
    const DocumentPicker = await import('expo-document-picker');
    const res = await DocumentPicker.getDocumentAsync({
      type: ['image/*', 'application/pdf'],
      copyToCacheDirectory: true,
    });
    if (res.canceled || res.assets.length === 0) {
      throw new Error('No document selected');
    }
    const asset = res.assets[0];
    return {
      uri: asset.uri,
      contentType: asset.mimeType ?? 'application/octet-stream',
      viaDocumentPicker: true,
    };
  }
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', quality: 0.7 });
  if (res.canceled || res.assets.length === 0) {
    throw new Error('No document selected');
  }
  const asset = res.assets[0];
  return { uri: asset.uri, contentType: asset.mimeType ?? 'image/jpeg', viaDocumentPicker: false };
}

/**
 * PUT the picked file to a fresh presigned URL. On native the raw bytes are
 * streamed (never a Blob — React Native can't build one from a file's
 * ArrayBuffer on device, the original "Creating blobs from 'ArrayBuffer'"
 * failure). On web the browser's fetch/blob path works. The content-type must
 * match what `createUpload` signed (S3 signs it), so the same value is threaded
 * to both.
 *
 * Native uses two engines by picker source: image-picker files stream via the
 * proven `expo-file-system/legacy` `uploadAsync`; document-picker files land in
 * an app-level cache dir the legacy module can't read in Expo Go
 * ("… isn't readable"), so they go through the new SDK-54 `File` API, whose
 * rewritten native module reads arbitrary picked-file URIs.
 */
async function putToSignedUrl(api: SuaApi, file: PickedFile): Promise<string> {
  const { url, key } = await api.createUpload(file.contentType);
  const headers = { 'content-type': file.contentType };

  if (Platform.OS === 'web') {
    const blob = await (await fetch(file.uri)).blob();
    const res = await fetch(url, { method: 'PUT', body: blob, headers });
    if (!res.ok) {
      throw new Error(`Upload failed (${res.status})`);
    }
    return key;
  }

  if (file.viaDocumentPicker) {
    const { File } = await import('expo-file-system');
    const res = await new File(file.uri).upload(url, { httpMethod: 'PUT', headers });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Upload failed (${res.status})`);
    }
    return key;
  }

  const FileSystem = await import('expo-file-system/legacy');
  const res = await FileSystem.uploadAsync(url, file.uri, {
    httpMethod: 'PUT',
    uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    headers,
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Upload failed (${res.status})`);
  }
  return key;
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

/** Real uploader — image (Ghana Card) or image/PDF (certificate, licence) → signed URL → object key. */
export const imagePickerUploader: DocumentUploader = {
  async upload(api, docType) {
    const file = await pickFile(docType);
    return putToSignedUrl(api, file);
  },
};
