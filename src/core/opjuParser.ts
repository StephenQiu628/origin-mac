import type {
  BinaryDiagnosticChunk,
  DataColumn,
  GraphPage,
  GraphLayer,
  CurvePlot,
  AxisConfig,
  OpjuDiagnostics,
  OriginProject,
  Workbook,
} from '../types/origin';
import { COLOR_PALETTES } from './palettesAndPresets';

/* ==================== Low-level Binary Readers ==================== */

function readUleb128(bytes: Uint8Array, start: number): { value: number; next: number } | null {
  let val = 0;
  let shift = 0;
  let pos = start;
  for (let iter = 0; iter < 8; iter++) {
    if (pos >= bytes.length) return null;
    const b = bytes[pos++];
    val += (b & 0x7f) * Math.pow(2, shift);
    if ((b & 0x80) === 0) {
      return Number.isSafeInteger(val) ? { value: val, next: pos } : null;
    }
    shift += 7;
  }
  return null;
}

/**
 * Burtscher-Ratanaworabhan FPC (Fast Lossless Compression of Scientific Floating-Point Data)
 * 64-bit IEEE-754 double-precision predictor decoder used inside Origin .opju datasets.
 */
export function decompressFpcDoubles(
  bytes: Uint8Array,
  start: number,
  count: number
): { values: (number | null)[]; nextPos: number } | null {
  if (!Number.isInteger(start) || start < 0 || start >= bytes.length || !Number.isInteger(count) || count <= 0 || count > 2_000_000) return null;
  let pos = start;
  const pLog2 = bytes[pos++];
  if (pLog2 < 1 || pLog2 > 20) return null;

  const size = 1 << pLog2;
  const mask = BigInt(size - 1);
  const fcm = new BigUint64Array(size);
  const dfcm = new BigUint64Array(size);
  let fcmHash = 0n;
  let dfcmHash = 0n;
  let lastVal = 0n;

  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  const values: (number | null)[] = new Array(count);

  let i = 0;
  while (i < count) {
    if (pos >= bytes.length) return null;
    const codeByte = bytes[pos++];
    const nibbles = [codeByte & 0x0f, (codeByte >> 4) & 0x0f];

    for (const nib of nibbles) {
      if (i >= count) break;
      let bcount = nib & 0x07;
      if (bcount >= 4) bcount += 1;
      if (pos + bcount > bytes.length) return null;

      let raw = 0n;
      for (let k = 0; k < bcount; k++) {
        raw |= BigInt(bytes[pos + k]) << BigInt(8 * k);
      }
      pos += bcount;

      const pred =
        (nib & 0x08) !== 0
          ? (dfcm[Number(dfcmHash)] + lastVal) & 0xffff_ffff_ffff_ffffn
          : fcm[Number(fcmHash)];
      const val = pred ^ raw;

      fcm[Number(fcmHash)] = val;
      fcmHash = ((fcmHash << 6n) ^ (val >> 48n)) & mask;

      const diff = (val - lastVal) & 0xffff_ffff_ffff_ffffn;
      dfcm[Number(dfcmHash)] = diff;
      dfcmHash = ((dfcmHash << 2n) ^ (diff >> 40n)) & mask;
      lastVal = val;

      view.setBigUint64(0, val, true);
      const num = view.getFloat64(0, true);

      // Origin missing value sentinel ONAN (-1.23456789e-300) or non-finite
      if (!Number.isFinite(num) || num === -1.23456789e-300) {
        values[i] = null;
      } else {
        values[i] = num;
      }
      i++;
    }
  }

  return { values, nextPos: pos };
}

/** Strict raw LZ4: the caller supplies both independent compressed and output sizes.
 * Format: https://github.com/lz4/lz4/blob/dev/doc/lz4_Block_format.md
 * Never return partial output on truncation, invalid offsets, or budget overflow.
 */
export function decompressLz4Block(src: Uint8Array, expectedSize: number): Uint8Array | null {
  if (!Number.isInteger(expectedSize) || expectedSize < 0 || expectedSize > 16_777_216) return null;
  const out = new Uint8Array(expectedSize);
  let pos = 0, written = 0;
  const extended = (initial: number): number | null => {
    let length = initial;
    if (initial === 15) {
      let n: number;
      do {
        if (pos >= src.length) return null;
        n = src[pos++];
        length += n;
      } while (n === 255);
    }
    return length;
  };
  while (pos < src.length) {
    const token = src[pos++];
    const literal = extended(token >> 4);
    if (literal === null || pos + literal > src.length || written + literal > out.length) return null;
    out.set(src.subarray(pos, pos + literal), written);
    pos += literal; written += literal;
    if (pos === src.length) return written === expectedSize ? out : null;
    if (pos + 2 > src.length) return null;
    const offset = src[pos] | (src[pos + 1] << 8); pos += 2;
    if (!offset || offset > written) return null;
    const match = extended(token & 15);
    if (match === null || written + match + 4 > out.length) return null;
    for (let n = 0; n < match + 4; n++) { out[written] = out[written - offset]; written++; }
  }
  return written === expectedSize ? out : null;
}

/** The short zero-run subset established by a public OPJ/OPJU byte pair:
 * https://sourceforge.net/p/liborigin/mailman/liborigin-devel/thread/CA%2B4BRTaOtUCBtUEj4ZNDQ5U7_SOb3LpqxV_f07tPLfW-vk8ZqQ%40mail.gmail.com/
 * Extended tokens >= 0xc0 remain unsupported, rather than guessed.
 */
export function decodeShortZeroRun(src: Uint8Array, expectedSize: number): Uint8Array | null {
  if (!Number.isInteger(expectedSize) || expectedSize < 0 || expectedSize > 65536) return null;
  const out = new Uint8Array(expectedSize);
  let p = 0, q = 0;
  while (p < src.length) {
    const token = src[p++];
    if (!token || token >= 0xc0) return null;
    const count = token < 128 ? token : (token & 127) + 3;
    if (q + count > out.length) return null;
    if (token < 128) {
      if (p + count > src.length) return null;
      out.set(src.subarray(p, p + count), q); p += count;
    }
    q += count;
  }
  return q === expectedSize ? out : null;
}

export interface RecoveredDataset {
  rawName: string;
  book: string;
  colName: string;
  sheetIndex: number;
  offset: number;
  dataOffset: number;
  dataEnd: number;
  capacity: number;
  firstRow: number;
  lastRow: number;
  dataType: number;
  values: (number | string | null)[];
  unresolvedRows: number[];
  fpcBlocks: number;
  warnings: string[];
}

function splitDatasetName(name: string): { book: string; colName: string; sheetIndex: number } | null {
  // The @N suffix is the legacy dataset sheet index, NOT a worksheet display name.
  // Documented independently in liborigin OriginAnyParser::getColumnInfoAndData.
  const match = /^(.*)_([^_@]+)(?:@([1-9][0-9]*))?$/.exec(name);
  if (!match || !match[1] || !Number.isSafeInteger(Number(match[3] ?? 1))) return null;
  return { book: match[1], colName: match[2], sheetIndex: Number(match[3] ?? 1) };
}

/** Decode only the observed 0x05 typed-column packet, bounded by its own envelope.
 * PEBA Book1_B is 61 FPC + 5 constant + 38 FPC + 96 constant, NOT one 200-value FPC stream.
 * Constant/scalar 0x64, 0x1a and 0x2c have established widths but unverified value meanings:
 * keep nulls plus exact unresolved row indices. 0x50 carries eight explicit IEEE-754 bytes.
 * A text cell beginning cell:// is retained literally; it is not evaluated or dereferenced.
 */
function decodeDatasetPacket(packet: Uint8Array, record: RecoveredDataset): void {
  const values: (number | string | null)[] = [];
  const unresolved: number[] = [];
  let p = 0, blocks = 0;
  const read = (): number => {
    const item = readUleb128(packet, p);
    if (!item) throw new Error('无效或截断的 ULEB128');
    p = item.next; return item.value;
  };
  const append = (value: number | string | null, unknown = false): void => {
    if (values.length >= record.capacity) throw new Error('记录超过声明容量');
    if (unknown) unresolved.push(values.length);
    values.push(value);
  };
  const scalar = (): { value: number | null; unknown: boolean } => {
    const tag = packet[p++];
    const width = tag === 0x50 ? 8 : tag === 0x64 ? 0 : tag === 0x1a ? 2 : tag === 0x2c ? 4 : -1;
    if (width < 0 || p + width > packet.length - 2) throw new Error(`未支持的标量编码 0x${tag?.toString(16)}`);
    if (tag === 0x50) {
      const num = new DataView(packet.buffer, packet.byteOffset + p, 8).getFloat64(0, true);
      p += 8;
      return { value: Number.isFinite(num) && num !== -1.23456789e-300 ? num : null, unknown: false };
    }
    p += width;
    return { value: null, unknown: true };
  };
  const text = (): string | null => {
    const encoded = read();
    if (encoded === 0) return null;
    const length = encoded;
    if (p + length > packet.length - 2) throw new Error('文本长度越过列边界');
    const value = new TextDecoder('utf-8', { fatal: true }).decode(packet.subarray(p, p + length));
    p += length; return value;
  };
  try {
    if (record.firstRow !== 0) throw new Error('非零 firstRow 的行对齐尚未独立验证，暂不导入该列值');
    if (packet[p++] !== 0x05) throw new Error('尚未支持该列的紧凑整数/索引编码');
    if (read() !== record.capacity) throw new Error('列头与数据容量不一致');
    while (values.length < record.capacity) {
      if (packet[p] === 0 && packet[p + 1] === 0) {
        p += 2;
        const value = scalar(); append(value.value, value.unknown);
        continue;
      }
      if (packet[p] !== 255 || packet[p + 1] !== 255) throw new Error('未识别的列分段标记');
      p += 2;
      const count = read(), type = read();
      if (count < 1 || count > record.capacity - values.length || type > 1) throw new Error('无效分段长度或类型');
      const endRow = values.length + count;
      while (values.length < endRow) {
        const descriptor = read();
        const run = Math.floor((descriptor + 1) / 2);
        if (run < 1 || run > endRow - values.length) throw new Error('压缩段超过声明行数');
        if (descriptor % 2 && type === 0) {
          const fpc = decompressFpcDoubles(packet.subarray(0, packet.length - 2), p, run);
          if (!fpc) throw new Error('FPC 数据截断或参数无效');
          p = fpc.nextPos; blocks++;
          for (const value of fpc.values) append(value);
        } else if (descriptor % 2) {
          for (let i = 0; i < run; i++) append(text());
        } else if (type === 1) {
          const value = text();
          for (let i = 0; i < run; i++) append(value);
        } else {
          const value = scalar();
          for (let i = 0; i < run; i++) append(value.value, value.unknown);
        }
      }
    }
    if (p !== packet.length - 2 || packet[p] !== 0xce || packet[p + 1] !== 0xfa) throw new Error('列尾标记或压缩长度不匹配');
    record.values = values.slice(0, record.lastRow);
    record.unresolvedRows = unresolved.filter((row) => row < record.lastRow);
    record.fpcBlocks = blocks;
    if (record.unresolvedRows.length) record.warnings.push(`${record.unresolvedRows.length} 个常量/短标量值未确认，保留空位，未填零`);
    if (record.values.some((v) => typeof v === 'string' && v.startsWith('cell://'))) record.warnings.push('保留 cell:// 原始文本引用，尚未恢复其计算结果');
  } catch (error) {
    record.values = Array(record.lastRow).fill(null);
    record.unresolvedRows = Array.from({ length: record.lastRow }, (_, i) => i);
    record.warnings.push(error instanceof Error ? error.message : '未知解码错误');
  }
}

/** Recover validated short dataset headers and independently bounded data packets.
 * Header offsets (name 0x58, rows 0x19, type 0x16) are public OPJ structure facts:
 * https://github.com/SciDAVis/liborigin/blob/master/OriginAnyParser.cpp
 * PEBA: 206 headers expand to 147 bytes; every envelope is 0x18, uint64(24),
 * uint64(packet length), 8 opaque bytes, LF, then a packet ending CE FA.
 * This is a supported subset, not an exhaustive OPJU object grammar.
 */
export function recoverOpjuDatasets(bytes: Uint8Array): RecoveredDataset[] {
  const result: RecoveredDataset[] = [];
  if (!new TextDecoder().decode(bytes.subarray(0, 6)).startsWith('CPYUA ')) return result;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let totalRows = 0;
  for (let offset = 0; offset + 30 < bytes.length; offset++) {
    if (bytes[offset] !== 0x80) continue;
    const size = bytes[offset + 1];
    if (!size || size >= 128 || offset + size + 28 > bytes.length) continue;
    const end = offset + size + 2;
    const header = decodeShortZeroRun(bytes.subarray(offset + 2, end), 147);
    if (!header || bytes[end] !== 0x18 || view.getBigUint64(end + 1, true) !== 24n || bytes[end + 25] !== 10) continue;
    const length = Number(view.getBigUint64(end + 9, true));
    if (!Number.isSafeInteger(length) || length < 4 || length > bytes.length - end - 26) continue;
    const dataOffset = end + 26, dataEnd = dataOffset + length;
    if (bytes[dataEnd - 2] !== 0xce || bytes[dataEnd - 1] !== 0xfa) continue;
    const nameBytes = header.subarray(88, 113);
    const nul = nameBytes.indexOf(0);
    let rawName: string;
    try { rawName = new TextDecoder('utf-8', { fatal: true }).decode(nul < 0 ? nameBytes : nameBytes.subarray(0, nul)); } catch { continue; }
    // oxlint-disable-next-line eslint/no-control-regex -- binary metadata names must reject control bytes
    if (/[\x00-\x1f]/.test(rawName)) continue;
    const identity = splitDatasetName(rawName);
    if (!identity) continue;
    const hv = new DataView(header.buffer);
    const capacity = hv.getInt32(25, true), firstRow = hv.getInt32(29, true), lastRow = hv.getInt32(33, true);
    if (capacity < 0 || capacity > 2_000_000 || firstRow < 0 || lastRow < firstRow || lastRow > capacity) continue;
    if (totalRows + capacity > 5_000_000 || result.length >= 10000) throw new Error('OPJU 数据超过当前解析预算（500万容量位置 / 1万列）');
    totalRows += capacity;
    const record: RecoveredDataset = { rawName, ...identity, offset, dataOffset, dataEnd, capacity, firstRow, lastRow,
      dataType: hv.getUint16(22, true), values: [], unresolvedRows: [], fpcBlocks: 0, warnings: [] };
    decodeDatasetPacket(bytes.subarray(dataOffset, dataEnd), record);
    result.push(record);
    offset = dataEnd - 1;
  }
  return result;
}

/** Observed object RLE extends zero runs with repeated nonzero bytes:
 * 0xc0..0xff repeat the following byte (token & 63)+3 times.
 * Evidence: eight 195-byte window headers yield consistent names, template fields
 * and two Julian dates at public OPJ offsets 0x73/0x7b. The same rule expands
 * 30 layer headers to 405 bytes and 206 worksheet column headers to 519 bytes.
 * This separate decoder does not broaden the conservative short dataset codec.
 */
export function decodeObjectRun(src: Uint8Array, maxOutput = 600): Uint8Array | null {
  if (!Number.isInteger(maxOutput) || maxOutput < 0 || maxOutput > 65536) return null;
  const out: number[] = [];
  let p = 0;
  while (p < src.length) {
    const token = src[p++];
    if (!token) return null;
    const count = token < 128 ? token : (token & 63) + 3;
    if (out.length + count > maxOutput) return null;
    if (token < 128) {
      if (p + count > src.length) return null;
      for (let i = 0; i < count; i++) out.push(src[p++]);
    } else {
      if (token >= 192 && p >= src.length) return null;
      const byte = token >= 192 ? src[p++] : 0;
      for (let i = 0; i < count; i++) out.push(byte);
    }
  }
  return Uint8Array.from(out);
}

export interface RecoveredObjectMetadata {
  warnings: string[];
  windows: { offset: number; length: number; name: string; longName: string; template: string; sheetNames: string[]; isWorkbook: boolean }[];
  columns: { offset: number; length: number; rawName: string; designation: DataColumn['designation']; longName: string; units: string; comments: string }[];
  graphLayers: { offset: number; length: number; windowName: string; index: number; x: number[]; y: number[]; xScaleCode: number; yScaleCode: number }[];
  curveBindings: { offset: number; length: number; windowName: string; layerIndex: number; xDataset: string; yDataset: string; kindCode: number }[];
}

/** Supported fixed-size object headers only, cross-checked against dataset IDs.
 * No raw ASCII name scan is used to assign a column or a sheet. OPJ field offsets
 * are public facts (liborigin getWindowProperties/getCurveProperties); the Unicode
 * length-prefixed suffixes below are independently observed in this OPJU fixture.
 */
export function recoverOpjuObjectMetadata(bytes: Uint8Array, records: RecoveredDataset[]): RecoveredObjectMetadata {
  const result: RecoveredObjectMetadata = { windows: [], columns: [], graphLayers: [], curveBindings: [], warnings: [] };
  const books = new Set(records.map((r) => r.book));
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const decode = (source: Uint8Array): string | null => {
    try { return decoder.decode(source); } catch { return null; }
  };
  const cString = (source: Uint8Array): string | null => {
    const zero = source.indexOf(0);
    return decode(zero < 0 ? source : source.subarray(0, zero));
  };
  const suffix = (start: number, terminated: boolean): { value: string; next: number } | null => {
    const size = readUleb128(bytes, start);
    if (!size || size.value > 4096 || size.next + size.value >= bytes.length) return null;
    const end = size.next + size.value;
    if (bytes[end] !== 10) return null;
    if (terminated && size.value && bytes[end - 1] !== 0) return null;
    const text = decode(bytes.subarray(size.next, terminated && size.value ? end - 1 : end));
    // oxlint-disable-next-line eslint/no-control-regex -- binary metadata names must reject control bytes
    if (text === null || /[\x00-\x08\x0b-\x1f]/.test(text)) return null;
    return { value: text, next: end + 1 };
  };
  let current: RecoveredObjectMetadata['windows'][number] | null = null;
  let layerIndex = 0;
  const start = records.reduce((n, r) => Math.max(n, r.dataEnd), 0);
  for (let p = start; p + 4 < bytes.length; p++) {
    if (bytes[p] !== 128) continue;
    const size = readUleb128(bytes, p + 1);
    if (!size || size.value < 1 || size.value > 1024 || size.next + size.value > bytes.length) continue;
    const end = size.next + size.value;
    const header = decodeObjectRun(bytes.subarray(size.next, end));
    if (!header) continue;
    const view = new DataView(header.buffer);
    if (header.length === 195) {
      const name = cString(header.subarray(2, 27));
      const template = cString(header.subarray(69, 79));
      const dates = [view.getFloat64(115, true), view.getFloat64(123, true)];
      const label = suffix(end, true);
      // oxlint-disable-next-line eslint/no-control-regex -- binary metadata names must reject control bytes
      if (!name || /[\x00-\x1f]/.test(name) || !template || !label || !dates.every((d) => d > 2_000_000 && d < 3_000_000)) continue;
      // Unknown window kinds break association rather than assigning later records to the wrong book.
      current = { offset: p, length: end - p, name, template, longName: label.value, sheetNames: [], isWorkbook: books.has(name) };
      result.windows.push(current); layerIndex = 0; p = end - 1;
    } else if (header.length === 405 && current) {
      const label = suffix(end, false);
      if (!label || bytes[label.next] !== 0) continue;
      layerIndex++;
      if (current.isWorkbook) current.sheetNames.push(label.value);
      else {
        const x = [15, 23, 31].map((offset) => view.getFloat64(offset, true));
        const y = [58, 66, 74].map((offset) => view.getFloat64(offset, true));
        if ([...x, ...y].every(Number.isFinite) && x[0] < x[1] && y[0] < y[1]) result.graphLayers.push({
          offset: p, length: end - p, windowName: current.name, index: layerIndex, x, y, xScaleCode: header[56], yScaleCode: header[99],
        });
      }
      p = end - 1;
    } else if (header.length === 519 && current && layerIndex > 0) {
      const yRecord = records[view.getUint16(4, true) - 1];
      if (!yRecord) continue; // Axis/break records share size 519 but carry zero data IDs.
      if (current.isWorkbook) {
        const name = cString(header.subarray(18, 30));
        if (yRecord.book !== current.name || yRecord.sheetIndex !== layerIndex || yRecord.colName !== name) continue;
        const designation = ({ 0: 'Y', 2: 'yEr', 3: 'X', 4: 'Label', 5: 'Z', 6: 'xEr' } as Record<number, DataColumn['designation']>)[header[17]] ?? 'None';
        let labels: string[] = [];
        const extraString = suffix(end, true); // Additional Unicode field; not interpreted as a formula.
        if (extraString) {
          const outer = readUleb128(bytes, extraString.next);
          const inner = outer ? readUleb128(bytes, outer.next) : null;
          if (outer && inner && outer.value < 65536 && inner.value > 0 && inner.next + inner.value === outer.next + outer.value) {
            const labelEnd = inner.next + inner.value;
            if (labelEnd < bytes.length && bytes[labelEnd - 1] === 0 && bytes[labelEnd] === 10) {
              const text = decode(bytes.subarray(inner.next, labelEnd - 1));
              if (text !== null) labels = text.split('\r\n');
            }
          }
        }
        result.columns.push({ offset: p, length: end - p, rawName: yRecord.rawName, designation,
          longName: labels[0] ?? '', units: labels[1] ?? '', comments: labels.slice(2).join('\r\n') });
      } else {
        const xRecord = records[view.getUint16(35, true) - 1];
        if (xRecord) result.curveBindings.push({ offset: p, length: end - p, windowName: current.name, layerIndex,
          xDataset: xRecord.rawName, yDataset: yRecord.rawName, kindCode: header[76] });
      }
      p = end - 1;
    }
  }
  // Dataset IDs are one-based ordinals, not names. If an unsupported/missing
  // dataset header shifted that ordinal table, assigning graph references would
  // be unsafe. Require a complete independent book/sheet/column cross-check.
  const verifiedNames = new Set(result.columns.map((column) => column.rawName));
  if (verifiedNames.size !== records.length || verifiedNames.size !== result.columns.length) result.curveBindings = [];
  const counts = new Map<string, number>();
  for (const column of result.columns) counts.set(column.rawName, (counts.get(column.rawName) ?? 0) + 1);
  const duplicated = new Set([...counts].filter(([, count]) => count > 1).map(([name]) => name));
  if (duplicated.size) {
    result.columns = result.columns.filter((column) => !duplicated.has(column.rawName));
    result.warnings.push(`${duplicated.size} 个数据集存在重复列元数据，已拒绝其标签/列类型和图绑定，避免覆盖冲突。`);
  }
  return result;
}

export function extractXmlMetadata(bytes: Uint8Array): { offset: number; length: number; xml: string }[] {
  const result: { offset: number; length: number; xml: string }[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let expandedBytes = 0;
  // Verified short XML envelope only; PrvwOPJU is a preview pointer, not an XML/LZ4 header.
  for (let p = 0; p + 8 < bytes.length; p++) {
    if (bytes[p] !== 4 || bytes[p + 1] !== 1 || bytes[p + 3] !== 2) continue;
    const size = bytes[p + 2] - 4;
    if (size < 1 || p + 8 + size > bytes.length) continue;
    const expected = view.getUint32(p + 4, true);
    if (expected > 1_048_576 || expandedBytes + expected > 16_777_216) continue;
    const raw = decompressLz4Block(bytes.subarray(p + 8, p + 8 + size), expected);
    if (!raw) continue;
    let xml: string;
    try { xml = new TextDecoder('utf-8', { fatal: true }).decode(raw).replace(/\0$/, ''); } catch { continue; }
    if (!/^<OriginStorage(?:\s[^>]*)?>[\s\S]*<\/OriginStorage>$/.test(xml)) continue;
    expandedBytes += expected;
    result.push({ offset: p, length: size + 8, xml }); p += size + 7;
  }
  return result;
}

function extractEmbeddedPngDataUrls(bytes: Uint8Array): string[] {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  const urls: string[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let previewPixels = 0;
  for (let start = 0; start + 20 < bytes.length && urls.length < 64; start++) {
    if (!signature.every((v, i) => bytes[start + i] === v)) continue;
    let p = start + 8;
    let pixels = 0;
    while (p + 12 <= bytes.length) {
      const size = view.getUint32(p, false);
      if (size > bytes.length - p - 12) break;
      const tag = String.fromCharCode(...bytes.subarray(p + 4, p + 8));
      if (p === start + 8 && (tag !== 'IHDR' || size !== 13)) break;
      if (p === start + 8) {
        const width = view.getUint32(p + 8, false), height = view.getUint32(p + 12, false);
        pixels = width * height;
        if (!width || !height || pixels > 16_777_216 || previewPixels + pixels > 33_554_432) break;
      }
      p += size + 12;
      if (tag === 'IEND' && size === 0) {
        let binary = '';
        for (const byte of bytes.subarray(start, p)) binary += String.fromCharCode(byte);
        urls.push(`data:image/png;base64,${btoa(binary)}`);
        previewPixels += pixels;
        start = p - 1; break;
      }
    }
  }
  return urls;
}

/** Create useful partial graph views from verified original references only.
 * Colors, fonts, symbols, legends, and panel layout below are explicit display
 * defaults. They are not asserted to be recovered Origin styling. Independent
 * DOUBLEY's two verified source layers share one rendered layer only when their
 * X transforms and X data references agree. Other multi-layer graphs use panels.
 */
export function buildRecoveredGraphPages(
  workbooks: Workbook[], records: RecoveredDataset[], metadata: RecoveredObjectMetadata,
  folderId: string, warnings: string[]
): GraphPage[] {
  const locations = new Map<string, { workbookId: string; sheetId: string; column: DataColumn }>();
  for (const record of records) {
    const workbook = workbooks.find((w) => w.name === record.book);
    const sheet = workbook?.sheets.find((s) => s.id === `${workbook.id}_sheet_${record.sheetIndex}`);
    const column = sheet?.columns.find((c) => c.id === `col_opju_${record.offset}`);
    if (workbook && sheet && column) locations.set(record.rawName, { workbookId: workbook.id, sheetId: sheet.id, column });
  }
  const axis = (values: number[], scale: number): AxisConfig | null => {
    if ((scale !== 0 && scale !== 1) || values.length !== 3 || !values.every(Number.isFinite) || values[0] >= values[1] || (scale === 1 && values[0] <= 0)) return null;
    return { title: '', scale: scale === 1 ? 'log10' : 'linear', autoRange: false, min: values[0], max: values[1],
      majorStep: values[2] > 0 ? values[2] : undefined, minorTicks: scale === 1 ? 8 : 1,
      showLine: true, showOppositeLine: true, tickDir: 'in', oppositeTickDir: 'in', showLabels: true,
      showMajorGrid: false, showMinorGrid: false, lineWidth: 1, color: '#222222', tickFormat: 'auto' };
  };
  const graphs: GraphPage[] = [];
  for (const window of metadata.windows.filter((w) => !w.isWorkbook)) {
    if (metadata.windows.filter((w) => w.name === window.name).length !== 1) continue;
    const layers: GraphLayer[] = [];
    const sourceLayers = metadata.graphLayers.filter((l) => l.windowName === window.name);
    for (const source of sourceLayers) {
      const xAxis = axis(source.x, source.xScaleCode), yAxis = axis(source.y, source.yScaleCode);
      if (!xAxis || !yAxis) { warnings.push(`${window.name} 图层 ${source.index} 的轴编码/范围不受支持，未创建显示层。`); continue; }
      const bindings = metadata.curveBindings.filter((c) => c.windowName === window.name && c.layerIndex === source.index);
      const curves: CurvePlot[] = [];
      const sources = new Map<string, CurvePlot[]>();
      for (const binding of bindings.filter((c) => c.kindCode !== 231)) {
        const x = locations.get(binding.xDataset), y = locations.get(binding.yDataset);
        if (!x || !y || x.workbookId !== y.workbookId || x.sheetId !== y.sheetId || ![200, 202].includes(binding.kindCode)) {
          warnings.push(`${window.name} 的绑定 ${binding.yDataset} 需要未支持的跨表或图型表示，已跳过。`); continue;
        }
        const curve: CurvePlot = { id: `curve_opju_${binding.offset}`, name: y.column.comments || y.column.longName || y.column.shortName,
          workbookId: y.workbookId, sheetId: y.sheetId, xColId: x.column.id, yColId: y.column.id,
          plotType: binding.kindCode === 200 ? 'line' : 'line_symbol', visible: true,
          color: COLOR_PALETTES.origin_classic.colors[curves.length % COLOR_PALETTES.origin_classic.colors.length],
          lineStyle: 'solid', lineWidth: 1.5, connectMode: 'straight', symbolShape: binding.kindCode === 200 ? 'none' : 'circle',
          symbolHollow: false, symbolSize: 4, symbolSkip: 1, fillArea: false, fillOpacity: 0, yOffset: 0,
          errorBarCapWidth: 5, errorBarLineWidth: 1 };
        curves.push(curve);
        if (!sources.has(binding.yDataset)) sources.set(binding.yDataset, []);
        sources.get(binding.yDataset)!.push(curve);
      }
      for (const binding of bindings.filter((c) => c.kindCode === 231)) {
        const targets = sources.get(binding.xDataset), error = locations.get(binding.yDataset);
        if (targets?.length === 1 && error && targets[0].workbookId === error.workbookId && targets[0].sheetId === error.sheetId && !targets[0].yErrColId) {
          targets[0].yErrColId = error.column.id;
        } else warnings.push(`${window.name} 的误差棒 ${binding.yDataset} 目标不唯一或不受支持，已跳过。`);
      }
      if (!curves.length) continue;
      layers.push({ id: `layer_opju_${source.offset}`, name: `原图层 ${source.index}（部分恢复）`,
        bounds: { left: 14, top: 9, width: 76, height: 76 }, xAxis, yAxis, curves,
        legend: { visible: true, xPct: 56, yPct: 5, framed: false, shadow: false, backgroundColor: '#ffffff', fontSize: 11, columns: 1 },
        annotations: [] });
    }
    if (!layers.length) continue;
    if (window.template === 'DOUBLEY' && sourceLayers.length === 2 && layers.length === 2) {
      const [left, right] = layers;
      const a = left.xAxis, b = right.xAxis;
      const allCurves = [...left.curves, ...right.curves];
      const sharedX = new Set(allCurves.map((curve) => JSON.stringify([curve.workbookId, curve.sheetId, curve.xColId]))).size === 1;
      const bindings = metadata.curveBindings.filter((binding) => binding.windowName === window.name);
      const representedBindings = allCurves.length + allCurves.filter((curve) => curve.yErrColId).length;
      const sameX = a.min === b.min && a.max === b.max && a.scale === b.scale &&
        a.reversed === b.reversed && a.majorStep === b.majorStep;
      if (sameX && sharedX && representedBindings === bindings.length) {
        // PEBA embedded PNGs 2 and 6 independently show this DOUBLEY overlay.
        // Preserve both original axis objects and every dataset/error binding;
        // only the application rendering representation changes from 2 to 1.
        left.y2Axis = right.yAxis;
        const colorOffset = left.curves.length;
        left.curves.push(...right.curves.map((curve, index) => ({ ...curve, useRightY: true,
          color: COLOR_PALETTES.origin_classic.colors[(colorOffset + index) % COLOR_PALETTES.origin_classic.colors.length] })));
        left.name = `原图层 ${sourceLayers[0].index} + ${sourceLayers[1].index}（双 Y 轴，部分恢复）`;
        layers.splice(1, 1);
        warnings.push(`${window.name} 的 DOUBLEY 模板、共享 X 数据和 X 轴变换一致，已合并为左右 Y 轴显示；两套原始 Y 范围与误差棒绑定保留，源图层证据仍见诊断。`);
      }
    }
    if (layers.length > 1) {
      const slot = 90 / layers.length;
      layers.forEach((layer, i) => { layer.bounds = { left: 14, top: 5 + i * slot, width: 76, height: slot - 13 }; });
    }
    graphs.push({ id: `graph_opju_${window.offset}`, name: window.name,
      longName: `${window.longName || window.name}（部分恢复；样式/图例/布局未完全恢复）`, folderId,
      journalPreset: 'origin_classic', fontFamily: 'sans', baseFontSize: 12, widthPx: 740,
      heightPx: layers.length > 1 ? Math.max(720, layers.length * 360) : 530,
      dpi: 300, backgroundColor: '#ffffff', activeLayerId: layers[0].id, layers });
  }
  if (graphs.length) warnings.push(`已按原始数据绑定与轴范围创建 ${graphs.length} 个可编辑“部分恢复”图：颜色、线型、符号、图例文字与位置、字体、页尺寸及边距采用显示默认值；轴标题和原注释未恢复。满足共享 X 轴与完整引用校验的 DOUBLEY 使用左右 Y 轴，其余多层图分面显示。未确认数据行保持空位。`);
  return graphs;
}

/* ==================== Main .opju (CPYU + FPC) Parser ==================== */

export function parseOpjuArrayBuffer(
  buffer: ArrayBuffer,
  fileName: string
): { project: OriginProject; embeddedPngs: string[] } {
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const firstNl = bytes.indexOf(0x0a);
  const headerLine =
    firstNl > 0 && firstNl < 80
      ? decoder.decode(bytes.slice(0, firstNl)).trim()
      : decoder.decode(bytes.slice(0, 32)).trim();

  if (!headerLine.startsWith('CPYUA ')) throw new Error(`不支持的文件签名：${headerLine}。当前仅支持部分 Unicode OPJU 格式。`);
  const warnings = [
    '部分恢复：只导入经边界校验的数据集；尚未与 Origin 逐项对照，不代表完整 OPJU 兼容。',
    '工作表按 @N 数据集索引分组，并在窗口、层和列引用一致时恢复名称、列标签和类型；掩码及公式尚未恢复。缺失名称显示为“工作表索引 N”。',
    '原始文件夹树、完整图形样式、矩阵和笔记尚未恢复。仅使用已验证的图层范围与数据绑定创建明确标注的部分图视图；预览图片仅是文件内嵌快照。',
  ];
  const records = recoverOpjuDatasets(bytes);
  if (!records.length) warnings.push('未识别到受支持的数据集。没有创建示例数据；这不表示原工程为空。');
  const chunks: BinaryDiagnosticChunk[] = records.map((r, index) => ({ index,
    offsetHex: `0x${r.offset.toString(16)}`, length: r.dataEnd - r.offset, tag: 'DATASET',
    summary: `${r.rawName}: rows=${r.lastRow}, capacity=${r.capacity}, FPC blocks=${r.fpcBlocks}, unresolved=${r.unresolvedRows.length}${r.warnings.length ? '; ' + r.warnings.join('; ') : ''}`,
  }));
  const unresolved = records.reduce((sum, r) => sum + r.unresolvedRows.length, 0);
  const numeric = records.reduce((sum, r) => sum + r.values.filter((v) => typeof v === 'number').length, 0);
  const strings = records.reduce((sum, r) => sum + r.values.filter((v) => typeof v === 'string').length, 0);
  warnings.push(`已解码 ${numeric} 个数值、${strings} 个文本单元格；${unresolved} 个未确认单元格保留原行空位（不是已知缺失值）。逐列详情见数据块。`);
  if (strings) warnings.push('cell:// 文本保持原引用；不会被执行，不代表已经恢复原计算值。');
  const xmlBlocks = extractXmlMetadata(bytes);
  for (const block of xmlBlocks) chunks.push({ index: chunks.length, offsetHex: `0x${block.offset.toString(16)}`,
    length: block.length, tag: 'XML_UNASSOCIATED', summary: block.xml });
  if (xmlBlocks.length) warnings.push(`校验并解压 ${xmlBlocks.length} 个 XML 元数据块；对象归属未确定，保留在诊断详情，不冒充笔记或列名称。`);

  const metadata = recoverOpjuObjectMetadata(bytes, records);
  warnings.push(...metadata.warnings);
  const columnMetadata = new Map(metadata.columns.map((c) => [c.rawName, c]));
  for (const window of metadata.windows) chunks.push({ index: chunks.length, offsetHex: `0x${window.offset.toString(16)}`,
    length: window.length, tag: window.isWorkbook ? 'WORKBOOK_HEADER' : 'GRAPH_WINDOW_HEADER',
    summary: `${window.name}: ${window.longName}; template=${window.template}; sheets=${window.sheetNames.join(', ')}` });
  for (const layer of metadata.graphLayers) chunks.push({ index: chunks.length, offsetHex: `0x${layer.offset.toString(16)}`,
    length: layer.length, tag: 'GRAPH_LAYER_HEADER', summary: `${layer.windowName} layer ${layer.index}: X=${layer.x.join(',')} (scale code ${layer.xScaleCode}); Y=${layer.y.join(',')} (scale code ${layer.yScaleCode})` });
  for (const curve of metadata.curveBindings) chunks.push({ index: chunks.length, offsetHex: `0x${curve.offset.toString(16)}`,
    length: curve.length, tag: 'CURVE_BINDING', summary: `${curve.windowName} layer ${curve.layerIndex}: type=${curve.kindCode}; dataset=${curve.yDataset}; ${curve.kindCode === 231 ? 'error-bar target' : 'X dataset'}=${curve.xDataset}` });
  warnings.push(`识别 ${metadata.windows.filter((w) => !w.isWorkbook).length} 个图窗口头、${metadata.graphLayers.length} 个图层和 ${metadata.curveBindings.length} 条数据绑定（含误差棒），仅这些已验证关系可用于部分图视图；${metadata.columns.length} 列已交叉核对列类型。`);
  const folderId = 'fld_opju_recovered';
  const workbooks: Workbook[] = [];
  const bookMap = new Map<string, Map<number, RecoveredDataset[]>>();
  for (const record of records) {
    if (!bookMap.has(record.book)) bookMap.set(record.book, new Map());
    const sheets = bookMap.get(record.book)!;
    if (!sheets.has(record.sheetIndex)) sheets.set(record.sheetIndex, []);
    sheets.get(record.sheetIndex)!.push(record);
  }
  for (const [book, sheetMap] of bookMap) {
    const wbId = `wb_opju_${workbooks.length + 1}`;
    const matchingWindows = metadata.windows.filter((w) => w.isWorkbook && w.name === book);
    const window = matchingWindows.length === 1 ? matchingWindows[0] : undefined;
    if (matchingWindows.length > 1) warnings.push(`${book} 存在重复窗口头，未应用有歧义的工作簿长名和工作表名。`);
    const namedSheets = window && window.sheetNames.length === Math.max(...sheetMap.keys()) ? window.sheetNames : [];
    const sheets = [...sheetMap].sort(([a], [b]) => a - b).map(([sheetIndex, columns]) => ({
      id: `${wbId}_sheet_${sheetIndex}`, name: namedSheets[sheetIndex - 1] || `工作表索引 ${sheetIndex}`,
      columns: columns.map((r): DataColumn => ({ id: `col_opju_${r.offset}`, shortName: r.colName,
        longName: columnMetadata.get(r.rawName)?.longName ?? '', units: columnMetadata.get(r.rawName)?.units ?? '',
        comments: columnMetadata.get(r.rawName)?.comments ?? '', parameters: [], formula: '', designation: columnMetadata.get(r.rawName)?.designation ?? 'None',
        values: r.values, maskedRows: [],
      })),
    }));
    workbooks.push({ id: wbId, name: book, longName: window?.longName ?? '', folderId, activeSheetId: sheets[0].id, sheets });
  }
  const graphs = buildRecoveredGraphPages(workbooks, records, metadata, folderId, warnings);
  const embeddedPngs = extractEmbeddedPngDataUrls(bytes);
  const diagnostics: OpjuDiagnostics = {
    fileName, fileSize: bytes.length, magicHeader: headerLine,
    formatVersion: headerLine.split(/\s+/)[1] ?? '',
    parsedWorkbooks: workbooks.length, parsedColumns: records.length,
    parsedGraphs: graphs.length, parsedMatrices: 0, parsedNotes: 0, chunks, warnings,
  };
  const project: OriginProject = {
    id: `proj_${Date.now()}`, name: fileName.replace(/\.(opju|opj)$/i, ''), sourceFileName: fileName,
    folders: [{ id: folderId, name: '恢复的数据（原文件夹树未恢复）', parentId: null, expanded: true }],
    activeFolderId: folderId, workbooks, graphs, matrices: [], notes: [],
    openTabs: [...graphs.map((g) => ({ id: g.id, kind: 'graph' as const })), ...workbooks.map((w) => ({ id: w.id, kind: 'workbook' as const }))],
    activeWindowId: graphs[0]?.id ?? workbooks[0]?.id ?? '',
    splitSecondaryWindowId: graphs[0]?.layers[0]?.curves[0]?.workbookId ?? null, opjuDiagnostics: diagnostics,
  };

  return { project, embeddedPngs };
}

/* ==================== CSV / TSV / Excel / .omac Importers ==================== */

export interface TabularImportOptions {
  /** Auto is conservative: an all-text first row followed by numeric data.
   * Ambiguous all-text tables keep their first row unless explicitly requested.
   */
  header?: 'auto' | 'first-row' | 'none';
  encoding?: 'utf-8' | 'utf-16le' | 'utf-16be' | 'gb18030';
}

const DECIMAL_TEXT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

export async function importTabularFile(file: File, options: TabularImportOptions = {}): Promise<OriginProject> {
  const name = file.name;
  const lower = name.toLowerCase();
  if (lower.endsWith('.omac') || lower.endsWith('.json')) {
    return JSON.parse(await file.text()) as OriginProject; // Caller validates the saved-project schema.
  }
  if (!/\.(csv|tsv|txt|xlsx|xls)$/i.test(lower)) throw new Error('不支持的数据文件类型，请使用 CSV、TSV、TXT 或 Excel。');
  const buffer = await file.arrayBuffer();
  const XLSX = await import('xlsx');
  const plainText = /\.(csv|tsv|txt)$/i.test(lower);
  let input: ArrayBuffer | string = buffer;
  if (plainText) {
    const bytes = new Uint8Array(buffer);
    const encoding = options.encoding ?? (bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8');
    try { input = new TextDecoder(encoding, { fatal: true }).decode(bytes); }
    catch { throw new Error('文本编码无法识别，请另存为 UTF-8 后导入，或指定文件编码。'); }
  }
  // raw disables SheetJS guesses for text formats (IDs, dates, formula-looking text).
  // Excel retains its native numeric/text cell types; date cells are displayed as text.
  const source = XLSX.read(input, { type: plainText ? 'string' : 'array', raw: true,
    cellDates: true, cellText: true, cellFormula: true, sheetStubs: true, ...(lower.endsWith('.tsv') ? { FS: '\t' } : {}) });
  const warnings = new Set<string>();
  let headerSheets = 0, totalCells = 0;
  const folderId = 'fld_import';
  const workbookId = 'wb_imp_1';
  const sheets: Workbook['sheets'] = [];

  const normalize = (cell: import('xlsx').CellObject | undefined): number | string | null => {
    if (!cell) return null;
    if (cell.f) warnings.add('公式使用缓存值，未重新计算');
    if (cell.t === 'z' || cell.v === undefined || cell.v === null) {
      if (cell.f) { warnings.add('无缓存公式保留为文本'); return `=${cell.f}`; }
      return null;
    }
    if (cell.t === 'e') { warnings.add('Excel 错误值保留为文本'); return cell.w ?? XLSX.utils.format_cell(cell); }
    if (cell.t === 'd' || cell.v instanceof Date) {
      warnings.add('日期按原显示文本读取');
      return cell.w ?? XLSX.utils.format_cell(cell);
    }
    if (typeof cell.v === 'boolean') return cell.v ? 'TRUE' : 'FALSE';
    if (typeof cell.v === 'number') {
      if (Number.isFinite(cell.v)) return cell.v;
      warnings.add('非有限数值保留为空'); return null;
    }
    const value = String(cell.v), trimmed = value.trim();
    if (!trimmed) return null;
    if (!plainText || !DECIMAL_TEXT.test(trimmed)) return value;
    // Do not coerce identifiers or integer text beyond exact JavaScript integer precision.
    if (/^[+-]?0\d+$/.test(trimmed)) { warnings.add('前导零标识保留为文本'); return value; }
    const numeric = Number(trimmed);
    if (/^[+-]?\d+$/.test(trimmed) && !Number.isSafeInteger(numeric)) {
      warnings.add('超长整数保留为文本'); return value;
    }
    const mantissa = trimmed.split(/[eE]/)[0];
    if (!Number.isFinite(numeric) || (numeric === 0 && /[1-9]/.test(mantissa))) {
      warnings.add('超出数值范围的内容保留为文本'); return value;
    }
    return numeric;
  };

  source.SheetNames.forEach((sheetName, sheetIndex) => {
    const worksheet = source.Sheets[sheetName];
    const range = worksheet['!ref'] ? XLSX.utils.decode_range(worksheet['!ref']) : null;
    const rowCount = range ? range.e.r + 1 : 0, columnCount = range ? range.e.c + 1 : 0;
    if (!Number.isSafeInteger(rowCount * columnCount) || rowCount > 1_048_576 || columnCount > 16_384 || totalCells + rowCount * columnCount > 5_000_000) {
      throw new Error('表格超过当前导入容量（合计 500 万单元格），请拆分数据后导入。');
    }
    totalCells += rowCount * columnCount;
    const valuesByColumn: (number | string | null)[][] = Array.from({ length: columnCount }, () => []);
    const headerCandidates: boolean[] = [];
    for (let c = 0; c < columnCount; c++) {
      const column = valuesByColumn[c];
      for (let r = 0; r < rowCount; r++) {
        const cell = worksheet[XLSX.utils.encode_cell({ c, r })] as import('xlsx').CellObject | undefined;
        column.push(normalize(cell));
        if (r === 0) headerCandidates[c] = !cell?.f && cell?.t === 's' &&
          typeof cell.v === 'string' && !!cell.v.trim() && !DECIMAL_TEXT.test(cell.v.trim());
      }
    }
    const populatedFirstColumns = valuesByColumn.flatMap((values, c) => values[0] === null || values[0] === undefined ? [] : [c]);
    const allHeaderText = populatedFirstColumns.length > 0 && populatedFirstColumns.every((c) => headerCandidates[c]);
    const numericBelow = valuesByColumn.some((values) => values.slice(1, 33).some((value) => typeof value === 'number'));
    const hasHeader = rowCount > 0 && (options.header === 'first-row' || ((options.header ?? 'auto') === 'auto' && allHeaderText && numericBelow));
    if (hasHeader) headerSheets++;
    let assignedX = false;
    const columns = valuesByColumn.map((allValues, c): DataColumn => {
      const firstValue = allValues[0];
      const values = hasHeader ? allValues.slice(1) : allValues;
      const numeric = values.some((v) => typeof v === 'number');
      // Initial worksheet roles only; importing never creates a graph or chooses its axes.
      const designation: DataColumn['designation'] = numeric ? (assignedX ? 'Y' : 'X') : values.some((v) => typeof v === 'string') ? 'Label' : 'None';
      if (numeric) assignedX = true;
      return { id: `col_imp_${sheetIndex}_${c}`, shortName: XLSX.utils.encode_col(c),
        longName: hasHeader && firstValue !== null && firstValue !== undefined ? String(firstValue) : '',
        units: '', comments: '', parameters: [], formula: '', designation, values, maskedRows: [] };
    });
    sheets.push({ id: `sh_imp_${sheetIndex + 1}`, name: sheetName, columns });
  });
  if (!sheets.length) throw new Error('文件中没有可读取的工作表。');
  if (headerSheets) warnings.add(`首行按列名读取（${headerSheets} 张表）`);
  const projectName = name.replace(/\.[^.]+$/, '') || 'Imported Data';
  const workbook: Workbook = { id: workbookId, name: projectName, longName: '', folderId,
    activeSheetId: sheets[0].id, sheets };
  return {
    id: `proj_imp_${Date.now()}`, name: projectName, sourceFileName: name,
    folders: [{ id: folderId, name: 'Imported Data', parentId: null, expanded: true }], activeFolderId: folderId,
    workbooks: [workbook], graphs: [], matrices: [], notes: [],
    openTabs: [{ id: workbookId, kind: 'workbook' }], activeWindowId: workbookId, splitSecondaryWindowId: null,
    tabularImportWarnings: [...warnings],
  };
}
