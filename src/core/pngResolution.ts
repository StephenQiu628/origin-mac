// PNG pHYs stores pixels per metre (W3C PNG specification, section 11.3.4.3).
export function withPngDpi(input: Uint8Array, dpi: number): Uint8Array<ArrayBuffer> {
  if (!Number.isFinite(dpi) || dpi <= 0) throw new Error('PNG resolution must be positive');
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!signature.every((b, i) => input[i] === b)) throw new Error('Invalid PNG signature');
  const chunks: Uint8Array[] = [input.slice(0, 8)];
  const phys = new Uint8Array(21);
  const pv = new DataView(phys.buffer);
  pv.setUint32(0, 9);
  phys.set([112, 72, 89, 115], 4);
  const pixelsPerMetre = Math.round(dpi / 0.0254);
  pv.setUint32(8, pixelsPerMetre);
  pv.setUint32(12, pixelsPerMetre);
  phys[16] = 1;
  let crc = 0xffffffff;
  for (const byte of phys.subarray(4, 17)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  pv.setUint32(17, (crc ^ 0xffffffff) >>> 0);
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  let sawHeader = false;
  let sawEnd = false;
  for (let offset = 8; offset < input.length;) {
    if (offset + 12 > input.length) throw new Error('Truncated PNG chunk');
    const length = view.getUint32(offset);
    const end = offset + 12 + length;
    if (end > input.length) throw new Error('Truncated PNG payload');
    const type = String.fromCharCode(...input.subarray(offset + 4, offset + 8));
    if (!sawHeader && type !== 'IHDR') throw new Error('Missing PNG header');
    if (type !== 'pHYs') chunks.push(input.slice(offset, end));
    if (type === 'IHDR') { chunks.push(phys); sawHeader = true; }
    if (type === 'IEND') { sawEnd = true; break; }
    offset = end;
  }
  if (!sawEnd) throw new Error('Missing PNG end marker');
  const output = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let cursor = 0;
  for (const chunk of chunks) { output.set(chunk, cursor); cursor += chunk.length; }
  return output;
}
