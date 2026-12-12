import { isNativeDesktop, saveNativeBytes, type FileFilter } from './nativeBridge';

export interface SaveFileOptions {
  filters?: FileFilter[];
  title?: string;
}

export async function saveFile(
  blob: Blob,
  name: string,
  options?: SaveFileOptions
): Promise<string | null> {
  // Treat embedded names as names, never as a path.
  // eslint-disable-next-line no-control-regex -- file names must exclude controls.
  const safeName = name.replace(/[/\\\u0000-\u001f]/g, '_') || 'OriginMac.omac';
  if (isNativeDesktop()) {
    return saveNativeBytes(blob, {
      defaultName: safeName,
      filters: options?.filters,
      title: options?.title,
    });
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return safeName;
}
