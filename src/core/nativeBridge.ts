import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface NativeSaveOptions {
  defaultName: string;
  filters?: FileFilter[];
  title?: string;
}

interface NativeFileInfo {
  path: string;
  name: string;
  size: number;
  lastModified: number;
}

interface NativeOpenRequest {
  id: number;
  file: NativeFileInfo | null;
  error: string | null;
}

interface NativeSaveTarget {
  token: string;
  path: string;
}

const MAX_FILE_BYTES = 512 * 1024 * 1024;

export function isNativeDesktop(): boolean {
  return typeof window !== 'undefined' && isTauri();
}

function requireNative(): void {
  if (!isNativeDesktop()) throw new Error('Native file dialogs require the macOS desktop app.');
}

async function readNativeFile(info: NativeFileInfo): Promise<File> {
  const bytes = await invoke<ArrayBuffer>('read_native_file', { path: info.path });
  // Keep the rich frontend parser as the single import path, including Unicode names.
  const file = new File([bytes], info.name, { lastModified: info.lastModified });
  Object.defineProperty(file, 'nativePath', { value: info.path, enumerable: false });
  return file;
}

/** Returns [] on cancellation. Call the existing File importer for each result. */
export async function openNativeFiles(): Promise<File[]> {
  requireNative();
  const selections = await invoke<NativeFileInfo[]>('pick_native_files');
  const files: File[] = [];
  for (const selection of selections) files.push(await readNativeFile(selection));
  return files;
}

/** Native Save panel, then exact binary export. null means the user cancelled. */
export async function saveNativeBytes(
  data: Uint8Array | ArrayBuffer | Blob,
  options: NativeSaveOptions,
): Promise<string | null> {
  requireNative();
  const size = data instanceof Blob ? data.size : data.byteLength;
  if (size > MAX_FILE_BYTES) throw new Error('Export exceeds the 512 MiB limit.');
  const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer())
    : data instanceof Uint8Array ? data : new Uint8Array(data);
  const target = await invoke<NativeSaveTarget | null>('pick_native_save_path', { options });
  if (!target) return null;
  // A single-use token ties the raw payload to the path approved in the Save panel.
  await invoke<void>('write_native_file', bytes, {
    headers: { 'x-originmac-save-token': target.token },
  });
  return target.path;
}

// Serialize all subscriptions, including React StrictMode's mount/unmount cycle.
// A second subscriber cannot read the same unacknowledged item concurrently.
let openWork: Promise<void> = Promise.resolve();
const completedOpenIds = new Set<number>();

/**
 * Finder/Open With/Dock imports, including files received before the UI mounted.
 * Subscribe before fetching the queue; acknowledge only after handling each item.
 * Returned cleanup stops future callbacks and leaves unhandled items queued.
 */
export async function watchNativeFileOpen(
  onFile: (file: File) => void | Promise<void>,
  onError: (error: Error) => void,
): Promise<() => void> {
  if (!isNativeDesktop()) return () => {};
  let disposed = false;
  let queued = false;
  const report = (error: unknown) => {
    const message = error instanceof Error ? error : new Error(String(error));
    try { onError(message); } catch (callbackError) { console.error(callbackError); }
  };

  const schedule = () => {
    if (disposed || queued) return;
    queued = true;
    const work = openWork.then(async () => {
      queued = false;
      if (disposed) return;
      const requests = await invoke<NativeOpenRequest[]>('pending_native_files');
      for (const request of requests) {
        if (disposed) return;
        if (!completedOpenIds.has(request.id)) {
          try {
            if (request.error) throw new Error(request.error);
            if (!request.file) throw new Error('Native open request contains no file.');
            const file = await readNativeFile(request.file);
            if (disposed) return;
            await onFile(file);
          } catch (error) {
            if (disposed) return;
            report(error);
          }
          completedOpenIds.add(request.id);
        }
        await invoke<void>('acknowledge_native_file', { id: request.id });
        completedOpenIds.delete(request.id);
      }
    });
    openWork = work.catch((error) => { if (!disposed) report(error); });
  };

  const unlisten = await listen('originmac://files-opened', schedule);
  schedule();
  return () => { disposed = true; unlisten(); };
}

/**
 * Use this guard before preventDefault in external drag handlers. Internal tree
 * drags contain application data rather than Files and must propagate normally.
 * Keep Tauri dragDropEnabled:false so HTML5 drop events reach the WebView.
 */
export function isExternalFileDrag(dataTransfer: DataTransfer | null): boolean {
  return dataTransfer !== null && Array.from(dataTransfer.types).includes('Files');
}

/** Read only during drop; browsers intentionally hide FileList during dragover. */
export function externalDroppedFiles(dataTransfer: DataTransfer | null): File[] {
  return isExternalFileDrag(dataTransfer) ? Array.from(dataTransfer!.files) : [];
}
