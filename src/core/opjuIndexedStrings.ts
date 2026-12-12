/** Narrow decoder for the observed OPJU 0x04 indexed-string dataset.
 * The property container is read exactly at this dataset's dataEnd. No scanning,
 * cross-column lookup, cached Windows values, or evaluation of cell:// is used.
 * LZ4 is injected to keep this helper independent of the main parser.
 * Independently observed attachment/heap framing is also described in:
 * https://github.com/pquarterman17/quantized/blob/main/docs/origin_project_format.md#string-heap
 * Only the two observed properties and one literal-reference run are accepted.
 */
export interface IndexedStringRecord {
  dataOffset: number;
  dataEnd: number;
  dataType: number;
  capacity: number;
  firstRow: number;
  lastRow: number;
}

export interface IndexedStringRecovery {
  values: string[];
  extensionOffset: number;
  extensionEnd: number;
  poolSourceOffset: number;
  poolSourceLength: number;
  poolExpandedLength: number;
  referenceRows: number[];
  cells: { rowIndex: number; index: number; indexSourceOffset: number; indexSourceLength: number;
    poolDecodedOffset: number; poolByteLength: number; referenceTargetUID?: number }[];
}

type Inflate = (bytes: Uint8Array, expected: number) => Uint8Array | null;
const poolSignature = [0x77, 0x11, 0x11, 0x11, 2, 0, 1, 0, 4, 0, 0, 0, 8, 0, 0, 0];
// These are stored string values, not text files: a leading U+FEFF is data.
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

class Cursor {
  readonly bytes: Uint8Array;
  pos: number;
  readonly end: number;
  constructor(bytes: Uint8Array, pos: number, end: number) {
    this.bytes = bytes; this.pos = pos; this.end = end;
  }
  byte(): number {
    if (this.pos >= this.end) throw new Error('Truncated indexed-string record');
    return this.bytes[this.pos++];
  }
  varint(): number {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const byte = this.byte();
      value += (byte & 127) * 2 ** (i * 7);
      if (!(byte & 128)) {
        if (i && !byte) throw new Error('Non-canonical indexed-string integer');
        if (!Number.isSafeInteger(value)) throw new Error('Indexed-string integer overflow');
        return value;
      }
    }
    throw new Error('Oversized indexed-string integer');
  }
  take(size: number): Uint8Array {
    if (!Number.isSafeInteger(size) || size < 0 || size > this.end - this.pos) throw new Error('Indexed-string size exceeds its envelope');
    const value = this.bytes.subarray(this.pos, this.pos + size);
    this.pos += size;
    return value;
  }
}

/** Returns null for unsupported types; malformed recognized records throw.
 * A recovered value can still be an unevaluated reference, never a display value.
 */
export function decodeIndexedStringDataset(
  bytes: Uint8Array, record: IndexedStringRecord, inflate: Inflate,
): IndexedStringRecovery | null {
  if (record.dataType !== 0x4121 || bytes[record.dataOffset] !== 4) return null;
  const { dataOffset, dataEnd, capacity, firstRow, lastRow } = record;
  if (![dataOffset, dataEnd, capacity, firstRow, lastRow].every(Number.isSafeInteger)
      || dataOffset < 0 || dataEnd <= dataOffset || dataEnd > bytes.length || firstRow !== 0
      || capacity < 1 || capacity > 65536 || lastRow < 0 || lastRow > capacity) throw new Error('Unsupported indexed-string bounds');
  const packet = new Cursor(bytes, dataOffset, dataEnd);
  if (packet.byte() !== 4 || packet.varint() !== capacity || packet.byte() !== 255 || packet.byte() !== 255
      || packet.varint() !== capacity || packet.varint() !== 1 || packet.varint() !== 2 * capacity - 1) {
    throw new Error('Unsupported indexed-string segment grammar');
  }
  const indices = [];
  for (let row = 0; row < capacity; row++) {
    const offset = packet.pos, index = packet.varint();
    indices.push({ rowIndex: row, index, indexSourceOffset: offset, indexSourceLength: packet.pos - offset });
  }
  if (packet.byte() !== 0xce || packet.byte() !== 0xfa || packet.pos !== dataEnd) throw new Error('Indexed-string packet tail mismatch');

  const outer = new Cursor(bytes, dataEnd, bytes.length);
  const outerSize = outer.varint(), outerStart = outer.pos, outerEnd = outerStart + outerSize;
  if (outerSize < 2 || outerSize > 65536 || outerEnd >= bytes.length || bytes[outerEnd] !== 10) {
    throw new Error('Invalid dataset-owned property envelope');
  }
  const properties = new Cursor(bytes, outerStart, outerEnd);
  if (properties.byte() !== 1) throw new Error('Unsupported dataset property version');
  const found = new Map<string, { raw: Uint8Array; offset: number; length: number }>();
  while (properties.pos < outerEnd && bytes[properties.pos] !== 0) {
    const encodedNameLength = properties.varint();
    if (!(encodedNameLength & 1) || encodedNameLength > 255) throw new Error('Unsupported property-name encoding');
    const name = decoder.decode(properties.take((encodedNameLength + 1) / 2));
    if (!['_Storage_Cell_Ref_Data_', '_MSER_STRINGS_PSET'].includes(name) || found.has(name)) {
      throw new Error('Unknown or duplicate indexed-string property');
    }
    if (properties.byte() !== 5 || properties.byte() !== 1) throw new Error('Unsupported binary-property encoding');
    const storedSize = properties.varint();
    if (storedSize < 5 || storedSize > 65536 || properties.byte() !== 0) throw new Error('Invalid compressed-property size or flag');
    const sizeBytes = properties.take(4);
    const expanded = new DataView(sizeBytes.buffer, sizeBytes.byteOffset, 4).getUint32(0, true);
    if (expanded < 4 || expanded > 65536) throw new Error('Excessive expanded property size');
    const offset = properties.pos, compressed = properties.take(storedSize - 4);
    const raw = inflate(compressed, expanded);
    if (!raw || raw.length !== expanded) throw new Error('Invalid LZ4 property data');
    found.set(name, { raw, offset, length: compressed.length });
  }
  if (properties.byte() !== 0 || properties.pos !== outerEnd || found.size !== 2) throw new Error('Property terminator/count mismatch');

  const pool = found.get('_MSER_STRINGS_PSET')!;
  if (pool.raw.length < 28 || !poolSignature.every((v, i) => pool.raw[i] === v)) throw new Error('Unknown string-pool signature');
  const pv = new DataView(pool.raw.buffer, pool.raw.byteOffset, pool.raw.byteLength);
  const textSize = pv.getUint32(16, true), count = pv.getUint32(20, true), textEnd = 24 + textSize;
  if (!count || count > 65536 || textEnd + 4 !== pool.raw.length || pv.getUint32(textEnd, true) !== 0) {
    throw new Error('Invalid string-pool size/count/footer');
  }
  const strings = new Map<number, { value: string; offset: number; length: number }>();
  let p = 24;
  while (p < textEnd) {
    const start = p;
    while (p < textEnd && pool.raw[p] !== 0) p++;
    if (p === textEnd) throw new Error('Unterminated pooled string');
    const value = decoder.decode(pool.raw.subarray(start, p));
    strings.set(start - 23, { value, offset: start, length: p - start + 1 });
    p++;
  }
  if (strings.size !== count) throw new Error('String-pool entry count mismatch');
  const values: string[] = [];
  const cells: (typeof indices[number] & { poolDecodedOffset: number; poolByteLength: number; referenceTargetUID?: number })[] = indices.map((entry) => {
    const string = strings.get(entry.index);
    if (!string) throw new Error('String index does not point to a declared string start');
    values.push(string.value);
    return { ...entry, poolDecodedOffset: string.offset, poolByteLength: string.length };
  });

  // A second independently sized property explicitly names rows containing links.
  // Require it to agree with the mapped strings, rather than inferring row ownership.
  const references = found.get('_Storage_Cell_Ref_Data_')!.raw;
  if (references.length < 12) throw new Error('Truncated cell-reference property');
  const rv = new DataView(references.buffer, references.byteOffset, references.byteLength);
  const referenceCount = rv.getUint32(4, true);
  if (rv.getUint32(0, true) !== 0 || referenceCount > capacity || references.length !== 12 + referenceCount * 24
      || rv.getUint32(references.length - 4, true) !== 0) throw new Error('Invalid cell-reference property bounds');
  const referenceRows: number[] = [];
  for (let i = 0; i < referenceCount; i++) {
    const offset = 8 + i * 24, row = rv.getUint32(offset + 8, true), kind = rv.getUint32(offset + 12, true);
    if (rv.getUint32(offset, true) !== 16 || rv.getUint32(offset + 4, true) !== 0x1902 || row >= capacity
        || ![0xfffffc19, 0xfffffc1a].includes(kind) || referenceRows.includes(row)) throw new Error('Unsupported cell-reference entry');
    referenceRows.push(row);
    const targetUID = rv.getUint32(offset + 16, true);
    if (targetUID) cells[row].referenceTargetUID = targetUID;
  }
  const mappedReferences = values.flatMap((value, row) => value.startsWith('cell://') ? [row] : []);
  if (JSON.stringify([...referenceRows].sort((a, b) => a - b)) !== JSON.stringify(mappedReferences)) {
    throw new Error('String indices and explicit cell-reference rows disagree');
  }
  return { values: values.slice(0, lastRow), extensionOffset: dataEnd, extensionEnd: outerEnd + 1,
    poolSourceOffset: pool.offset, poolSourceLength: pool.length, poolExpandedLength: pool.raw.length,
    referenceRows: referenceRows.filter((row) => row < lastRow), cells: cells.slice(0, lastRow) };
}
