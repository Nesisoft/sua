import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import {
  UPLOAD_MAX_BYTES,
  describeFileSize,
  isUploadContentType,
  type TeacherDocumentDto,
} from '@sua/shared';
import type { FileSender, SuaApi } from '../api/client';

/**
 * Abstracts KYC document capture so onboarding screens don't depend on a native
 * picker directly (mirrors how Phase 0 hid SMS behind OtpSender). The real
 * uploader picks an image (or, for certificates/licences, an image or PDF) and
 * sends its bytes to the API, which encrypts the file before storing it — so
 * uploading IS registering: there is no key to hand back afterwards.
 */
export interface DocumentUploader {
  upload(api: SuaApi, docType: string): Promise<TeacherDocumentDto>;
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
 * Refuse a file Sua will not take, in words, before anything is sent — rather
 * than as a bare 400 after the picker has already closed. The server is still
 * the gate; this only decides what the tutor reads.
 */
function assertAcceptable(file: PickedFile): void {
  if (!isUploadContentType(file.contentType)) {
    throw new Error(
      `Sua can't accept a ${file.contentType} file. Please upload a photo (JPEG or PNG) or a PDF.`,
    );
  }
}

function assertSize(size: number): void {
  if (!Number.isSafeInteger(size) || size < 1) {
    throw new Error("We couldn't read that file. Please choose it again.");
  }
  if (size > UPLOAD_MAX_BYTES) {
    throw new Error(
      `This file is ${describeFileSize(size)}; the limit is ${describeFileSize(UPLOAD_MAX_BYTES)}. ` +
        'Please choose a smaller file or take a new photo.',
    );
  }
}

/**
 * Send a verification document to the API, which encrypts it before it is
 * stored. Documents no longer go straight to storage on an upload link: the API
 * never saw those bytes, so it could not encrypt them.
 *
 * Streamed on native (never a Blob — React Native can't build one from a file's
 * ArrayBuffer on device, the original "Creating blobs from 'ArrayBuffer'"
 * failure); fetch + Blob on web. Native uses two engines by picker source:
 * image-picker files stream via the proven `expo-file-system/legacy`
 * `uploadAsync`; document-picker files land in an app-level cache dir the legacy
 * module can't read in Expo Go ("… isn't readable"), so they go through the new
 * `File` API, whose native module reads arbitrary picked-file URIs.
 *
 * The client calls `send` again after refreshing an expired sign-in, so each
 * engine reads the file afresh rather than reusing a consumed stream.
 */
async function sendDocument(api: SuaApi, docType: string, file: PickedFile): Promise<TeacherDocumentDto> {
  assertAcceptable(file);
  const contentType = file.contentType.trim().toLowerCase();

  let send: FileSender;
  if (Platform.OS === 'web') {
    const blob = await (await fetch(file.uri)).blob();
    assertSize(blob.size);
    send = async (url, headers) => {
      const res = await fetch(url, {
        method: 'POST',
        body: blob,
        headers: { ...headers, 'content-type': contentType },
      });
      return { status: res.status, body: await res.text() };
    };
  } else {
    assertSize(await nativeFileSize(file.uri));
    if (file.viaDocumentPicker) {
      send = async (url, headers) => {
        const { File } = await import('expo-file-system');
        const res = await new File(file.uri).upload(url, {
          httpMethod: 'POST',
          headers: { ...headers, 'content-type': contentType },
        });
        return { status: res.status, body: res.body };
      };
    } else {
      send = async (url, headers) => {
        const FileSystem = await import('expo-file-system/legacy');
        const res = await FileSystem.uploadAsync(url, file.uri, {
          httpMethod: 'POST',
          uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
          headers: { ...headers, 'content-type': contentType },
        });
        return { status: res.status, body: res.body };
      };
    }
  }
  return api.uploadDocument(docType, send);
}

/**
 * PUT a profile photo to a fresh presigned URL. Photos still take this route:
 * an approved photo is shown to every family in search, so encrypting it would
 * protect nothing, and the link keeps those bytes off the API.
 *
 * The header is the content type the SERVER returned, not the one we asked
 * with. The server signs the type into the URL and normalises it on the way
 * (lower-cased, trimmed), so echoing its answer is what makes the two agree
 * byte-for-byte — sending our own string would 403 on nothing worse than a
 * handset reporting `IMAGE/JPEG`.
 */
async function putToSignedUrl(api: SuaApi, file: PickedFile): Promise<string> {
  assertAcceptable(file);

  if (Platform.OS === 'web') {
    const blob = await (await fetch(file.uri)).blob();
    const { url, key, contentType } = await requestLink(api, file.contentType, blob.size);
    const res = await fetch(url, { method: 'PUT', body: blob, headers: { 'content-type': contentType } });
    if (!res.ok) {
      throw new Error(`Upload failed (${res.status})`);
    }
    return key;
  }

  // The size comes from the very file the PUT will stream, so the Content-Length
  // the HTTP stack puts on the wire is the one the server signed.
  const { url, key, contentType } = await requestLink(api, file.contentType, await nativeFileSize(file.uri));
  const FileSystem = await import('expo-file-system/legacy');
  const res = await FileSystem.uploadAsync(url, file.uri, {
    httpMethod: 'PUT',
    uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    headers: { 'content-type': contentType },
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Upload failed (${res.status})`);
  }
  return key;
}

/**
 * Ask the server for an upload link for a file of this size.
 *
 * The server signs the size into the link, so the PUT is refused unless it
 * carries exactly that many bytes, and it will not sign anything over
 * `UPLOAD_MAX_BYTES`. The check here is only so an oversized file is refused in
 * words, before anything is sent, rather than as a bare 400.
 */
async function requestLink(api: SuaApi, type: string, size: number) {
  assertSize(size);
  return api.createUpload(type, size);
}

/**
 * The byte size of a picked file, read from disk rather than from the picker's
 * metadata: an image picker's `fileSize` is optional, and the profile photo is
 * re-encoded into a new file whose size nothing reports. The new SDK-54 `File`
 * API is used because it reads arbitrary picked-file URIs, including the
 * document picker's cache that the legacy module cannot.
 */
async function nativeFileSize(uri: string): Promise<number> {
  try {
    const { File } = await import('expo-file-system');
    return new File(uri).size;
  } catch {
    return 0; // requestLink turns this into a readable "choose it again"
  }
}

/** Real uploader — image (Ghana Card) or image/PDF (certificate, licence) → the API, which encrypts it. */
export const imagePickerUploader: DocumentUploader = {
  async upload(api, docType) {
    const file = await pickFile(docType);
    return sendDocument(api, docType, file);
  },
};

// --- profile photo ----------------------------------------------------------

/** Where a profile photo comes from. The tutor picks; neither is a fallback for the other. */
export type PhotoSource = 'camera' | 'library';

export interface CapturedPhoto {
  /** Object key to submit — never a URL. */
  key: string;
  contentType: string;
}

export interface ProfilePhotoUploader {
  capture(api: SuaApi, source: PhotoSource): Promise<CapturedPhoto>;
}

/**
 * Longest edge of a stored profile photo.
 *
 * The largest this is ever drawn is a profile header at ~96pt, which is 288px
 * on a 3x screen, so 512 is already generous — and it is downloaded by every
 * parent who scrolls past the tutor in search. Straight off a phone camera the
 * same image is 2–4MB, which on Ghanaian mobile data is a slow upload for the
 * tutor and then a repeated cost for every family browsing.
 */
const PHOTO_MAX_EDGE = 512;

/**
 * Normalised to JPEG, deliberately.
 *
 * An iPhone camera returns HEIC, which plenty of browsers still will not
 * render — so an admin could approve a photo that then shows as nothing on a
 * parent's device. Re-encoding makes the stored type knowable rather than
 * whatever the handset happened to produce, which is also what lets the server
 * pin it as the response content type.
 */
const PHOTO_CONTENT_TYPE = 'image/jpeg';

async function pickProfilePhoto(source: PhotoSource): Promise<string> {
  // Lazy-imported like expo-notifications: a static import of a native module
  // is loaded by every route expo-router eagerly resolves, and one throwing
  // import takes the whole app down.
  const ImagePickerLib = await import('expo-image-picker');

  const permission =
    source === 'camera'
      ? await ImagePickerLib.requestCameraPermissionsAsync()
      : await ImagePickerLib.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    throw new Error(
      source === 'camera'
        ? 'Sua needs permission to use the camera. You can allow it in your phone settings.'
        : 'Sua needs permission to open your photos. You can allow it in your phone settings.',
    );
  }

  const options = {
    mediaTypes: 'images' as const,
    // A square crop, because every surface draws this in a circle. Letting the
    // tutor frame it beats centre-cropping a landscape photo and cutting their
    // head off.
    allowsEditing: true,
    aspect: [1, 1] as [number, number],
    quality: 1,
  };
  const res =
    source === 'camera'
      ? await ImagePickerLib.launchCameraAsync({
          ...options,
          // A profile photo is a selfie; opening on the back camera means
          // every tutor's first action is to flip it.
          cameraType: ImagePickerLib.CameraType.front,
        })
      : await ImagePickerLib.launchImageLibraryAsync(options);

  if (res.canceled || res.assets.length === 0) {
    throw new Error('No photo selected');
  }
  return res.assets[0].uri;
}

/**
 * Real profile-photo uploader: pick (or shoot) → downscale → signed PUT → key.
 *
 * Returns the KEY, which is the only thing the server accepts. Submitting it is
 * a separate call (`setProfilePhoto`) because the photo then waits for review —
 * uploading is not publishing.
 */
export const profilePhotoUploader: ProfilePhotoUploader = {
  async capture(api, source) {
    const uri = await pickProfilePhoto(source);

    const ImageManipulator = await import('expo-image-manipulator');
    const shrunk = await ImageManipulator.manipulateAsync(
      uri,
      [{ resize: { width: PHOTO_MAX_EDGE } }],
      { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG },
    );

    const key = await putToSignedUrl(api, {
      uri: shrunk.uri,
      contentType: PHOTO_CONTENT_TYPE,
      // Produced by the manipulator into the app's own cache, which the proven
      // legacy uploadAsync path reads — not a DocumentPicker cache path.
      viaDocumentPicker: false,
    });
    return { key, contentType: PHOTO_CONTENT_TYPE };
  },
};
