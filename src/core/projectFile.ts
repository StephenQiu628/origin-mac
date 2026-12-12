import type { OriginProject, ProjectAsset } from '../types/origin';
import { validateOriginProject } from './projectValidation';

export const SCHEMA_VERSION = 1;
export const MAX_ASSET_BYTES = 64 * 1024 * 1024;
export const MAX_PROJECT_BYTES = 256 * 1024 * 1024;
export const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', svg: 'image/svg+xml',
  tif: 'image/tiff', tiff: 'image/tiff', webp: 'image/webp', gif: 'image/gif',
  bmp: 'image/bmp', avif: 'image/avif', pdf: 'application/pdf', eps: 'application/postscript',
};

export function isImageFile(name: string): boolean {
  return Object.hasOwn(IMAGE_TYPES, name.split('.').pop()?.toLowerCase() ?? '');
}

export function assetBytes(asset: ProjectAsset): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(asset.data), (c) => c.charCodeAt(0));
}

export async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function checkAssets(project: OriginProject): Promise<void> {
  for (const asset of project.assets ?? []) {
    const bytes = assetBytes(asset);
    if (btoa(atob(asset.data)) !== asset.data) throw new Error(`附件 ${asset.fileName} 的 Base64 编码无效`);
    if (bytes.length !== asset.byteLength || await sha256(bytes) !== asset.sha256) {
      throw new Error(`附件 ${asset.fileName} 的长度或 SHA-256 不符，文件可能损坏`);
    }
  }
}

/** Legacy unversioned JSON is v0; add only envelope fields and retain every object. */
export async function readProject(text: string): Promise<OriginProject> {
  if (new Blob([text]).size > MAX_PROJECT_BYTES) throw new Error('工程超过 256 MiB 上限');
  const project: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
  validateOriginProject(project);
  await checkAssets(project);
  return { ...project, format: 'originmac', schemaVersion: SCHEMA_VERSION, assets: project.assets ?? [] };
}

export async function serializeProject(project: OriginProject): Promise<string> {
  validateOriginProject(project);
  await checkAssets(project);
  const value = {
    ...project, format: 'originmac', schemaVersion: SCHEMA_VERSION,
    createdAt: project.createdAt ?? new Date().toISOString(), updatedAt: new Date().toISOString(),
    assets: project.assets ?? [],
  };
  const json = JSON.stringify(value, null, 2);
  if (new Blob([json]).size > MAX_PROJECT_BYTES) throw new Error('工程超过 256 MiB 上限');
  return json;
}

export async function assetFromFile(file: File, folderId: string): Promise<ProjectAsset> {
  if (file.size > MAX_ASSET_BYTES) throw new Error('单个附件超过 64 MiB 上限');
  const bytes = new Uint8Array(await file.arrayBuffer());
  // Chunking avoids overflowing the JS argument stack on scientific images.
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 32768) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  }
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  return {
    id: `asset_${crypto.randomUUID()}`, name: file.name, longName: file.name, folderId,
    fileName: file.name, mediaType: IMAGE_TYPES[extension] ?? 'application/octet-stream',
    comments: '', encoding: 'base64', data: btoa(binary), byteLength: bytes.length,
    sha256: await sha256(bytes),
  };
}
