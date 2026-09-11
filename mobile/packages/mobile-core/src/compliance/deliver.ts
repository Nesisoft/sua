import { Platform } from 'react-native';
import type { DataExportDto } from '@sua/shared';
import { exportFilename, serializeExport } from './data-export';

/** How the export reached the person, so the confirmation can say where it went. */
export interface DataExportDelivery {
  filename: string;
  /** `shared` = handed to the system share sheet; `downloaded` = browser download;
   *  `saved` = written to disk because no share sheet was available. */
  delivered: 'shared' | 'downloaded' | 'saved';
  uri?: string;
}

/**
 * Hand a DSAR export to the person it belongs to.
 *
 * Act 843 gives a data subject the right to RECEIVE what we hold, and the
 * Privacy Policy promises "the app can produce a full export of what we hold
 * about you". Fetching the payload and showing a count is not that — the bytes
 * have to leave the app, where the person can keep them.
 *
 * Native writes a JSON file and opens the system share sheet (save to Files or
 * Drive, mail it to yourself); web downloads it.
 */
export async function deliverDataExport(data: DataExportDto): Promise<DataExportDelivery> {
  const filename = exportFilename(data.generatedAt);
  const json = serializeExport(data);

  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
    return { filename, delivered: 'downloaded' };
  }

  // Lazy-imported for the same reason as the KYC uploader and the push adapter:
  // a native module that throws on load takes down every eagerly-resolved route
  // with it, not just this screen.
  const { File, Paths } = await import('expo-file-system');
  const Sharing = await import('expo-sharing');

  // Cache, not documents: this file is a copy of everything we hold about the
  // user, so it should not sit on the device forever. The share sheet is what
  // puts it somewhere they chose.
  const file = new File(Paths.cache, filename);
  if (file.exists) file.delete();
  file.create();
  file.write(json);

  if (!(await Sharing.isAvailableAsync())) {
    return { filename, delivered: 'saved', uri: file.uri };
  }
  await Sharing.shareAsync(file.uri, {
    mimeType: 'application/json',
    dialogTitle: 'Your Sua data export',
    UTI: 'public.json',
  });
  return { filename, delivered: 'shared', uri: file.uri };
}
