import { isNativeDesktop, saveNativeBytes } from './nativeBridge';
import { withPngDpi } from './pngResolution';

export async function saveBlob(blob: Blob, defaultName: string, extension: string): Promise<string | null> {
  if (isNativeDesktop()) {
    return saveNativeBytes(blob, { defaultName, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] });
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = defaultName;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return defaultName;
}

export function serializeGraphSvg(svg: SVGSVGElement, width: number, height: number): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', `${width}px`);
  clone.setAttribute('height', `${height}px`);
  clone.querySelectorAll('[data-export-exclude]').forEach((element) => element.remove());
  clone.querySelectorAll('[data-export-stroke-width]').forEach((element) => {
    element.setAttribute('stroke-width', element.getAttribute('data-export-stroke-width')!);
    element.removeAttribute('data-export-stroke-width');
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(clone)}`;
}

export async function graphPngBlob(source: string, width: number, height: number, dpi = 600): Promise<Blob> {
  // Graph dimensions are CSS pixels; 96 CSS px = 1 inch, independent of Retina scale.
  const outWidth = Math.round(width * dpi / 96);
  const outHeight = Math.round(height * dpi / 96);
  if (outWidth < 1 || outHeight < 1 || outWidth * outHeight > 64_000_000) {
    throw new Error('导出尺寸超出 6400 万像素限制，请先缩小图页。');
  }
  const url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('SVG 无法转换为 PNG'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = outWidth;
    canvas.height = outHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建导出画布');
    ctx.drawImage(img, 0, 0, outWidth, outHeight);
    const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
      (blob) => blob ? resolve(blob) : reject(new Error('PNG 编码失败')), 'image/png'
    ));
    return new Blob([withPngDpi(new Uint8Array(await png.arrayBuffer()), dpi)], { type: 'image/png' });
  } finally { URL.revokeObjectURL(url); }
}

export function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
