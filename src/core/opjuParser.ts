import { readProject } from './projectFile';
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
  OpjuUnresolvedRange,
  OpjuIndexedStringSource,
} from '../types/origin';
import { COLOR_PALETTES } from './palettesAndPresets';
import { decodeIndexedStringDataset } from './opjuIndexedStrings';
import { decodeOpjuCurveStyle } from './opjuCurveStyle';
import { attachStoredReportResults } from './opjuReportResults';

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
  unresolvedRanges: OpjuUnresolvedRange[];
  fpcBlocks: number;
  warnings: string[];
  indexedStringStorage?: OpjuIndexedStringSource;
}

function splitDatasetName(name: string): { book: string; colName: string; sheetIndex: number } | null {
  // The @N suffix is the legacy dataset sheet index, NOT a worksheet display name.
  // Documented independently in liborigin OriginAnyParser::getColumnInfoAndData.
  const match = /^(.*)_([^_@]+)(?:@([1-9][0-9]*))?$/.exec(name);
  if (!match || !match[1] || !Number.isSafeInteger(Number(match[3] ?? 1))) return null;
  return { book: match[1], colName: match[2], sheetIndex: Number(match[3] ?? 1) };
}

/** Decode a 0x05 typed column. A sized packet must consume the entire envelope.
 * For an inline packet the next header is only an upper bound. Derive the end
 * from the row grammar, never by searching for CE FA inside compressed data.
 * PEBA Book1_B is 61 FPC + 5 constant + 38 FPC + 96 constant, NOT one 200-value FPC stream.
 * The independently documented value-spec family stores the high bytes of an IEEE754
 * double, with omitted low bytes zero. This reader enables 0x1a (two bytes),
 * 0x2c (four bytes), 0x50 (eight bytes), bare 0x64 (+0) and 0x65 (missing).
 * In the 4.3268 spectrum both 0x2c constants also occur in separate FPC streams.
 * Evidence (format facts; no implementation copied):
 * https://github.com/pquarterman17/quantized/blob/5748292c4e5fd6926ca97464042d5ef10d42db11/src/quantized/io/origin_project/opju_values.py
 * and its docs/origin_project_format.md section 3.5. Observed 2026-12-05.
 * A text cell beginning cell:// is retained literally; it is not evaluated or dereferenced.
 */
function decodeDatasetPacket(packet: Uint8Array, record: RecoveredDataset, inline: boolean): number | null {
  const values: (number | string | null)[] = [];
  let p = 0, blocks = 0;
  const read = (): number => {
    const item = readUleb128(packet, p);
    if (!item) throw new Error('无效或截断的 ULEB128');
    p = item.next; return item.value;
  };
  const append = (value: number | string | null): void => {
    if (values.length >= record.capacity) throw new Error('记录超过声明容量');
    values.push(value);
  };
  const evidence = (startRow: number, rowCount: number, start: number, end: number, encoding: string, reason: string): OpjuUnresolvedRange => ({
    startRow, rowCount, sourceOffset: record.dataOffset + start, sourceLength: end - start,
    rawBytesHex: Array.from(packet.subarray(start, Math.min(end, start + 128)), (byte) => byte.toString(16).padStart(2, '0')).join(''),
    ...(end - start > 128 ? { rawBytesTruncated: true } : {}), encoding, reason,
  });
  const scalar = (): number | null => {
    const tag = packet[p++];
    if (tag === 0x64) return 0;
    if (tag === 0x65) return null;
    const width = tag === 0x50 ? 8 : tag === 0x1a ? 2 : tag === 0x2c ? 4 : -1;
    if (width < 0 || p + width > packet.length - 2) throw new Error(`未支持的标量编码 0x${tag?.toString(16)}`);
    const bits = new Uint8Array(8);
    bits.set(packet.subarray(p, p + width), 8 - width);
    const num = new DataView(bits.buffer).getFloat64(0, true);
    p += width;
    return Number.isFinite(num) && num !== -1.23456789e-300 ? num : null;
  };
  const text = (): string => {
    const encoded = read();
    // A zero-length value inside a text segment remains text. In particular,
    // Book2_G rows 2–5 are distinct from numeric missing-marker 0x65 cells.
    if (encoded === 0) return '';
    const length = encoded;
    if (p + length > packet.length - 2) throw new Error('文本长度越过列边界');
    const value = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(packet.subarray(p, p + length));
    p += length; return value;
  };
  try {
    if (record.firstRow !== 0) throw new Error('非零 firstRow 的行对齐尚未独立验证，暂不导入该列值');
    if (packet[p++] !== 0x05) throw new Error('尚未支持该列的紧凑整数/索引编码');
    if (read() !== record.capacity) throw new Error('列头与数据容量不一致');
    while (values.length < record.capacity) {
      if (packet[p] === 0 && packet[p + 1] === 0) {
        p += 2;
        append(scalar());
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
          for (let i = 0; i < run; i++) append(value);
        }
      }
    }
    if ((!inline && p !== packet.length - 2) || packet[p] !== 0xce || packet[p + 1] !== 0xfa) throw new Error('列尾标记或压缩长度不匹配');
    record.values = values.slice(0, record.lastRow);
    record.fpcBlocks = blocks;
    if (record.values.some((v) => typeof v === 'string' && v.startsWith('cell://'))) record.warnings.push('保留 cell:// 原始文本引用，尚未恢复其计算结果');
    return p + 2;
  } catch (error) {
    const reason = error instanceof Error ? error.message : '未知解码错误';
    // Without a declared length, a failed parse has no defensible end offset.
    // Do not include the next column or any following metadata in its evidence.
    if (inline) {
      record.warnings.push(reason);
      return null;
    }
    record.values = Array(record.lastRow).fill(null);
    record.unresolvedRows = Array.from({ length: record.lastRow }, (_, i) => i);
    record.unresolvedRanges = record.lastRow ? [evidence(0, record.lastRow, 0, packet.length, 'unsupported-or-invalid-packet', reason)] : [];
    record.warnings.push(reason);
    return null;
  }
}

/** Recover validated short dataset headers and independently bounded data packets.
 * Header offsets (name 0x58, rows 0x19, type 0x16) are public OPJ structure facts:
 * https://github.com/SciDAVis/liborigin/blob/master/OriginAnyParser.cpp
 * A 147-byte header can precede either 0x18 + a 24-byte length record + LF
 * or, before 4.33, 00/LF + a directly encoded type-05 packet. See §3.5:
 * https://github.com/pquarterman17/quantized/blob/main/docs/origin_project_format.md
 */
function nextDatasetHeader(bytes: Uint8Array, start: number) {
  for (let offset = start; offset + 2 < bytes.length; offset++) {
    if (bytes[offset] !== 0x80) continue;
    const size = bytes[offset + 1];
    if (!size || size >= 128 || offset + size + 2 > bytes.length) continue;
    const end = offset + size + 2;
    const header = decodeShortZeroRun(bytes.subarray(offset + 2, end), 147);
    if (!header) continue;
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
    return { end, offset, rawName, ...identity, capacity, firstRow, lastRow,
      dataType: hv.getUint16(22, true), elementWidth: header[0x3d] };
  }
  return null;
}

function hasLegacyLayout(bytes: Uint8Array): boolean {
  const version = /^CPYUA (4\.\d+)\s/.exec(new TextDecoder().decode(bytes.subarray(0, 48)));
  return !!version && Number(version[1]) < 4.33;
}

export function recoverOpjuDatasets(bytes: Uint8Array, warnings?: string[]): RecoveredDataset[] {
  const result: RecoveredDataset[] = [];
  if (!new TextDecoder().decode(bytes.subarray(0, 6)).startsWith('CPYUA ')) return result;
  const allowInline = hasLegacyLayout(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let totalRows = 0, attempts = 0;
  let candidate = nextDatasetHeader(bytes, 0);
  while (candidate) {
    const { end, elementWidth, ...header } = candidate;
    const { capacity, rawName } = header;
    const inline = allowInline && elementWidth === 10 && (header.dataType & 0x100) !== 0 &&
      (bytes[end] === 0 || bytes[end] === 10) && bytes[end + 1] === 5;
    const dataOffset = end + (inline ? 1 : 26);
    let dataEnd: number;
    if (inline) {
      candidate = nextDatasetHeader(bytes, dataOffset);
      dataEnd = candidate?.offset ?? bytes.length;
    } else {
      const sized = bytes[end] === 0x18 && dataOffset <= bytes.length &&
        view.getBigUint64(end + 1, true) === 24n && bytes[end + 25] === 10;
      const length = sized ? Number(view.getBigUint64(end + 9, true)) : 0;
      dataEnd = dataOffset + length;
      if (!Number.isSafeInteger(length) || length < 4 || dataEnd > bytes.length ||
          bytes[dataEnd - 2] !== 0xce || bytes[dataEnd - 1] !== 0xfa) {
        candidate = nextDatasetHeader(bytes, end);
        continue;
      }
    }
    if (totalRows + capacity > 5_000_000 || ++attempts > 10000) throw new Error('OPJU 数据超过当前解析预算（500万容量位置 / 1万列）');
    totalRows += capacity;
    const record: RecoveredDataset = { ...header, dataOffset, dataEnd,
      values: [], unresolvedRows: [], unresolvedRanges: [], fpcBlocks: 0, warnings: [] };
    const consumed = decodeDatasetPacket(bytes.subarray(dataOffset, dataEnd), record, inline);
    if (inline) {
      if (consumed === null) {
        warnings?.push(`${rawName} 的内联数据包未通过校验，已跳过该列（${record.warnings[0]}）。`);
        continue;
      }
      record.dataEnd = dataOffset + consumed;
    }
    if (bytes[dataOffset] === 4) {
      try {
        const indexed = decodeIndexedStringDataset(bytes, record, decompressLz4Block);
        if (indexed) {
          const { values, referenceRows, ...storage } = indexed;
          record.values = values;
          record.unresolvedRows = [];
          record.unresolvedRanges = [];
          record.indexedStringStorage = storage;
          record.warnings = referenceRows.length ? ['字符串池保留 cell:// 原始引用，尚未恢复其计算结果'] : [];
        }
      } catch (error) {
        // The initial packet decode already retained every row as unknown.
        // A malformed attachment must never leave partially recovered strings.
        const reason = error instanceof Error ? error.message : '无效的字符串索引存储';
        record.warnings.push(reason);
        for (const range of record.unresolvedRanges) range.reason = reason;
      }
    }
    result.push(record);
    if (!inline) candidate = nextDatasetHeader(bytes, record.indexedStringStorage?.extensionEnd ?? dataEnd);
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
  columns: { offset: number; length: number; rawName: string; designation: DataColumn['designation']; longName: string; units: string; comments: string; unresolvedMetadata?: string[]; rawLabelText?: string }[];
  graphLayers: { offset: number; length: number; windowName: string; index: number; x: number[]; y: number[]; xScaleCode: number; yScaleCode: number;
    xTitle?: string; yTitle?: string; hasLegendObject?: boolean }[];
  curveBindings: { offset: number; length: number; windowName: string; layerIndex: number; xDataset: string; yDataset: string; kindCode: number;
    hidden?: boolean; symbolTransparency?: number; style?: import('../types/origin').OpjuCurveSource }[];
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
  const legacy = hasLegacyLayout(bytes);
  let current: RecoveredObjectMetadata['windows'][number] | null = null;
  let graphLayer: RecoveredObjectMetadata['graphLayers'][number] | undefined;
  let curveHeaderSize = 0;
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
      result.windows.push(current); layerIndex = 0; curveHeaderSize = 0; graphLayer = undefined; p = end - 1;
    } else if ((header.length === 405 || (legacy && header.length === 361)) && current) {
      curveHeaderSize = 0;
      graphLayer = undefined;
      const label = suffix(end, false);
      if (!label || bytes[label.next] !== 0) continue;
      // The older layer and curve sizes form a pair. A truncated modern curve
      // cannot pass as a valid older curve merely by losing four bytes.
      curveHeaderSize = header.length === 361 ? 515 : 519;
      layerIndex++;
      if (current.isWorkbook) current.sheetNames.push(label.value);
      else {
        const x = [15, 23, 31].map((offset) => view.getFloat64(offset, true));
        const y = [58, 66, 74].map((offset) => view.getFloat64(offset, true));
        if ([...x, ...y].every(Number.isFinite) && x[0] !== x[1] && y[0] !== y[1]) {
          graphLayer = { offset: p, length: end - p, windowName: current.name, index: layerIndex,
            x, y, xScaleCode: header[56], yScaleCode: header[99],
            ...(curveHeaderSize === 515 ? { hasLegendObject: false } : {}) };
          result.graphLayers.push(graphLayer);
        }
      }
      p = end - 1;
    } else if (header.length === 133 && graphLayer && curveHeaderSize === 515) {
      // Legacy bottom/left axis objects: named header, bounded 103-byte
      // formatting record, terminated text. Never evaluate LabTalk.
      const id = cString(header.subarray(70, 102));
      if (id === 'Legend') { graphLayer.hasLegendObject = true; continue; }
      if (id !== 'XB' && id !== 'YL') continue;
      const key = id === 'XB' ? 'xTitle' : 'yTitle';
      const duplicate = graphLayer[key] !== undefined;
      graphLayer[key] = '';
      if (duplicate || bytes[end] !== 0 || bytes[end + 1] !== 128) continue;
      const format = readUleb128(bytes, end + 2);
      if (!format || format.value > 256 || format.next + format.value >= bytes.length) continue;
      const formatEnd = format.next + format.value;
      if (decodeObjectRun(bytes.subarray(format.next, formatEnd), 103)?.length !== 103) continue;
      const title = suffix(formatEnd, true);
      const literal = title && /^\\p\d{1,4}\(([^\\%\r\n]+)\)$/.exec(title.value);
      if (literal) graphLayer[key] = literal[1].trim();
    } else if (header.length === curveHeaderSize && current && layerIndex > 0) {
      const yRecord = records[view.getUint16(4, true) - 1];
      if (!yRecord) continue; // Axis/break records share size 519 but carry zero data IDs.
      if (current.isWorkbook) {
        const name = cString(header.subarray(18, 30));
        if (yRecord.book !== current.name || yRecord.sheetIndex !== layerIndex || yRecord.colName !== name) continue;
        const designation = ({ 0: 'Y', 2: 'yEr', 3: 'X', 4: 'Label', 5: 'Z', 6: 'xEr' } as Record<number, DataColumn['designation']>)[header[17]] ?? 'None';
        let labels: string[] = [];
        const unresolvedMetadata: string[] = [];
        const extensionSize = readUleb128(bytes, end);
        // A column's first length-delimited extension can be a property block,
        // not a Unicode string. In the independently checked OPJU, ColComment
        // contains LZ4 XML and sometimes SYSTEM properties. The subsequent
        // length-delimited RLE label record carries the actual stored labels.
        // Skip only a recognized property envelope, never search for the next
        // readable string or associate XML merely by proximity.
        const propertyPrefix = [1, 19, ...new TextEncoder().encode('ColComment')];
        const hasProperties = extensionSize !== null && propertyPrefix.every((byte, index) => bytes[extensionSize.next + index] === byte);
        // Zero-length blocks are a single zero byte without an LF delimiter.
        // A nonempty, unrecognized extension is unresolved, not an empty label.
        let labelsStart = extensionSize?.value === 0 ? extensionSize.next : suffix(end, true)?.next;
        if (hasProperties) {
          const propertyEnd = extensionSize!.next + extensionSize!.value;
          let occurrences = 0;
          if (extensionSize!.value <= 65536 && propertyEnd < bytes.length && bytes[propertyEnd] === 10 && bytes[propertyEnd - 1] === 0) {
            for (let q = extensionSize!.next; q + propertyPrefix.length <= propertyEnd; q++) {
              if (propertyPrefix.every((byte, index) => bytes[q + index] === byte)) occurrences++;
            }
          }
          if (occurrences === 1) labelsStart = propertyEnd + 1;
          else { labelsStart = undefined; unresolvedMetadata.push('longName', 'units', 'comments'); }
        }
        let labelsDecoded = false;
        if (labelsStart !== undefined) {
          const outer = readUleb128(bytes, labelsStart);
          // Explicit empty labels must be followed by the observed zero column
          // terminator. A damaged length byte must not hide a leftover payload.
          if (outer?.value === 0 && bytes[outer.next] === 0) labelsDecoded = true;
          if (outer && outer.value > 0 && outer.value < 65536) {
            const labelEnd = outer.next + outer.value;
            if (labelEnd < bytes.length && bytes[labelEnd] === 10) {
              const labelBytes = decodeObjectRun(bytes.subarray(outer.next, labelEnd), 65536);
              // The older label can end with NUL/LF/NUL. Do not trim other
              // embedded control bytes or move comments into the units field.
              const doubleTerminator = header.length === 515 && labelBytes && labelBytes.length >= 3 &&
                labelBytes.indexOf(0) === labelBytes.length - 3 && labelBytes.at(-2) === 10;
              const text = labelBytes?.length && labelBytes.at(-1) === 0 ? decode(labelBytes.subarray(0, doubleTerminator ? -3 : -1)) : null;
              if (text !== null) { labels = text.split('\r\n'); labelsDecoded = true; }
            }
          }
        }
        if (!labelsDecoded) unresolvedMetadata.push('longName', 'units', 'comments');
        const rawLabelText = labels.join('\r\n');
        labels = labels.map((label, index) => {
          // Do not present arbitrary binary control bytes as a recovered label.
          // oxlint-disable-next-line eslint/no-control-regex -- this guards binary metadata parsing
          if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(label) || label.includes('?$OP:')) {
            unresolvedMetadata.push(index === 0 ? 'longName' : index === 1 ? 'units' : 'comments');
            return '';
          }
          return label;
        });
        if (unresolvedMetadata.length) result.warnings.push(`${yRecord.rawName} 的 ${[...new Set(unresolvedMetadata)].join('/')} 标签含未支持的控制字节、未求值表达式或无效/歧义属性边界，已标为未解析并保留可读原文。`);
        result.columns.push({ offset: p, length: end - p, rawName: yRecord.rawName, designation,
          longName: labels[0] ?? '', units: labels[1] ?? '', comments: labels.slice(2).join('\r\n'),
          ...(unresolvedMetadata.length ? { unresolvedMetadata: [...new Set(unresolvedMetadata)], rawLabelText } : {}) });
      } else {
        const xRecord = records[view.getUint16(35, true) - 1];
        if (xRecord) result.curveBindings.push({ offset: p, length: end - p, windowName: current.name, layerIndex,
          xDataset: xRecord.rawName, yDataset: yRecord.rawName, kindCode: header[76], hidden: header[0x26] === 33,
          symbolTransparency: header[0x139],
          style: decodeOpjuCurveStyle(header, p, end - p) ?? undefined });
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
 * Supported curve fields come from their own complete record; remaining fonts,
 * line/interior styles, legends, and layout are explicit display defaults. Independent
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
  const verifiedAxisTitle = (col: DataColumn | undefined): string => {
    if (!col) return '';
    const unresolved = new Set(col.opjuSource?.unresolvedMetadata ?? []);
    const name = !unresolved.has('longName') && col.longName.trim() ? col.longName.trim() : '';
    const units = !unresolved.has('units') && col.units.trim() ? col.units.trim() : '';
    if (!name && !units) return '';
    if (name && units) return `${name} (${units})`;
    return name || `(${units})`;
  };
  const axis = (values: number[], scale: number): AxisConfig | null => {
    const scaleName: AxisConfig['scale'] | null =
      scale === 0 ? 'linear' : scale === 1 ? 'log10' : scale === 7 ? 'ln' : null;
    if (!scaleName || values.length !== 3 || !values.every(Number.isFinite) || values[0] === values[1]) return null;
    const reversed = values[0] > values[1];
    const min = reversed ? values[1] : values[0];
    const max = reversed ? values[0] : values[1];
    if (scaleName !== 'linear' && min <= 0) return null;
    const step = Math.abs(values[2]);
    return { title: '', scale: scaleName, autoRange: false, min, max,
      ...(reversed ? { reversed: true } : {}),
      majorStep: step > 0 ? step : undefined, minorTicks: scaleName === 'log10' ? 8 : 1,
      showLine: true, showOppositeLine: true, tickDir: 'in', oppositeTickDir: 'in', showLabels: true,
      showMajorGrid: false, showMinorGrid: false, lineWidth: 1.5, color: '#111111', tickFormat: 'auto' };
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
      const primaryXCols: DataColumn[] = [];
      const primaryYCols: DataColumn[] = [];
      for (const binding of bindings.filter((c) => c.kindCode !== 231 && c.kindCode !== 233)) {
        const x = locations.get(binding.xDataset), y = locations.get(binding.yDataset);
        const mappedPlotType = ({ 200: 'line', 201: 'scatter', 202: 'line_symbol', 203: 'column', 204: 'area' } as const)[
          binding.kindCode as 200 | 201 | 202 | 203 | 204
        ];
        if (!x || !y || x.workbookId !== y.workbookId || x.sheetId !== y.sheetId || !mappedPlotType) {
          warnings.push(`${window.name} 的绑定 ${binding.yDataset} 需要未支持的跨表或图型表示 (code=${binding.kindCode})，已跳过。`); continue;
        }
        const curve: CurvePlot = { id: `curve_opju_${binding.offset}`, name: y.column.comments || y.column.longName || y.column.shortName,
          workbookId: y.workbookId, sheetId: y.sheetId, xColId: x.column.id, yColId: y.column.id,
          plotType: mappedPlotType, visible: !binding.hidden,
          color: binding.style?.recovered.color ?? COLOR_PALETTES.origin_classic.colors[curves.length % COLOR_PALETTES.origin_classic.colors.length],
          lineStyle: 'solid', lineWidth: binding.style?.recovered.lineWidthPt === undefined ? 1.5 : binding.style.recovered.lineWidthPt * 96 / 72,
          connectMode: 'straight', symbolShape: binding.style?.recovered.symbolShape ?? (mappedPlotType === 'line' || mappedPlotType === 'column' || mappedPlotType === 'area' ? 'none' : 'circle'),
          // Origin's size is the full symbol in points. The canvas draws from a radius.
          symbolHollow: false, symbolSize: binding.style?.recovered.symbolSizePt === undefined ? 4 : binding.style.recovered.symbolSizePt * 96 / 72 / 2,
          // Approximate partial fill transparency on the marker group as a whole.
          // An unfilled marker still needs a visible edge.
          ...(binding.symbolTransparency && binding.symbolTransparency < 255 && mappedPlotType === 'scatter'
            ? { symbolOpacity: 1 - binding.symbolTransparency / 255 } : {}),
          symbolSkip: 1, fillArea: mappedPlotType === 'area', fillOpacity: mappedPlotType === 'area' ? 0.28 : 0,
          yOffset: 0, errorBarCapWidth: 5, errorBarLineWidth: 1,
          ...(binding.style ? { opjuSource: binding.style } : {}) };
        curves.push(curve);
        if (curve.visible) {
          primaryXCols.push(x.column);
          primaryYCols.push(y.column);
        }
        if (!sources.has(binding.yDataset)) sources.set(binding.yDataset, []);
        sources.get(binding.yDataset)!.push(curve);
      }
      for (const binding of bindings.filter((c) => !c.hidden && (c.kindCode === 231 || c.kindCode === 233))) {
        const targets = sources.get(binding.xDataset), error = locations.get(binding.yDataset);
        const isXErr = binding.kindCode === 233;
        if (targets?.length === 1 && error && targets[0].workbookId === error.workbookId && targets[0].sheetId === error.sheetId && (isXErr ? !targets[0].xErrColId : !targets[0].yErrColId)) {
          if (isXErr) targets[0].xErrColId = error.column.id;
          else targets[0].yErrColId = error.column.id;
        } else warnings.push(`${window.name} 的${isXErr ? ' X ' : ' Y '}误差棒 ${binding.yDataset} 目标不唯一或不受支持，已跳过。`);
      }
      if (!curves.length) continue;
      xAxis.title = source.xTitle || primaryXCols.map(verifiedAxisTitle).find(Boolean) || '';
      yAxis.title = source.yTitle || primaryYCols.map(verifiedAxisTitle).find(Boolean) || '';
      // Do not overlay a synthetic legend on a legacy layer without a legend object.
      const showLegend = source.hasLegendObject ?? true;
      layers.push({ id: `layer_opju_${source.offset}`, name: `原图层 ${source.index}（部分恢复）`,
        bounds: { left: 14, top: 9, width: 76, height: 76 }, xAxis, yAxis, curves,
        legend: { visible: showLegend, xPct: 56, yPct: 5, framed: true, shadow: false, backgroundColor: 'rgba(255,255,255,0.92)', fontSize: 11, columns: 1 },
        annotations: [] });
    }
    if (!layers.length) continue;
    if (window.template === 'DOUBLEY' && sourceLayers.length === 2 && layers.length === 2) {
      const [left, right] = layers;
      const a = left.xAxis, b = right.xAxis;
      const allCurves = [...left.curves, ...right.curves];
      const sharedX = new Set(allCurves.map((curve) => JSON.stringify([curve.workbookId, curve.sheetId, curve.xColId]))).size === 1;
      const bindings = metadata.curveBindings.filter((binding) => binding.windowName === window.name);
      const representedBindings = allCurves.length + allCurves.filter((curve) => curve.yErrColId).length + allCurves.filter((curve) => curve.xErrColId).length;
      const sameX = a.min === b.min && a.max === b.max && a.scale === b.scale &&
        a.reversed === b.reversed && a.majorStep === b.majorStep;
      if (sameX && sharedX && representedBindings === bindings.length) {
        // Preserve both original axis objects and every dataset/error binding;
        // leave room on the right margin for the Y2 axis labels and title.
        left.y2Axis = right.yAxis;
        left.bounds = { left: 13, top: 9, width: 73, height: 76 };
        const colorOffset = left.curves.length;
        left.curves.push(...right.curves.map((curve, index) => ({ ...curve, useRightY: true,
          color: curve.opjuSource?.recovered.color ?? COLOR_PALETTES.origin_classic.colors[(colorOffset + index) % COLOR_PALETTES.origin_classic.colors.length] })));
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
      dpi: 600, backgroundColor: '#ffffff', activeLayerId: layers[0].id, layers });
  }
  if (graphs.length) warnings.push(`已按原始数据绑定与轴范围创建 ${graphs.length} 张可编辑图（部分恢复）。保留可识别的曲线可见性、图型、颜色、符号、线宽和误差棒。轴标题优先使用可确认的原图文字，其余取自绑定列。填充、自动配色、线型、图例和注释尚未完整恢复。`);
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
  const records = recoverOpjuDatasets(bytes, warnings);
  if (!records.length) warnings.push('未识别到受支持的数据集。没有创建示例数据；这不表示原工程为空。');
  const chunks: BinaryDiagnosticChunk[] = records.map((r, index) => ({ index,
    offsetHex: `0x${r.offset.toString(16)}`, length: r.dataEnd - r.offset, tag: 'DATASET',
    summary: `${r.rawName}: rows=${r.lastRow}, capacity=${r.capacity}, FPC blocks=${r.fpcBlocks}, unresolved=${r.unresolvedRows.length}${r.warnings.length ? '; ' + r.warnings.join('; ') : ''}`,
  }));
  const unresolved = records.reduce((sum, r) => sum + r.unresolvedRows.length, 0);
  const numeric = records.reduce((sum, r) => sum + r.values.filter((v) => typeof v === 'number').length, 0);
  const strings = records.reduce((sum, r) => sum + r.values.filter((v) => typeof v === 'string').length, 0);
  warnings.push(`已解码 ${numeric} 个数值、${strings} 个文本单元格。` +
    (unresolved ? `${unresolved} 个未确认单元格保留原行空位，未作为已知缺失值处理。` : '') + '逐列详情见数据块。');
  if (records.some(r => r.values.some(v => typeof v === 'string' && v.startsWith('cell://')))) {
    warnings.push('cell:// 文本保持原引用且不会被执行；从原文件读取的保存结果另行标记，未恢复的结果明确保留为未知。');
  }
  const xmlBlocks = extractXmlMetadata(bytes);
  for (const block of xmlBlocks) chunks.push({ index: chunks.length, offsetHex: `0x${block.offset.toString(16)}`,
    length: block.length, tag: 'XML_UNASSOCIATED', summary: block.xml });
  if (xmlBlocks.length) warnings.push(`校验并解压 ${xmlBlocks.length} 个 XML 元数据块；对象归属未确定，保留在诊断详情，不冒充笔记或列名称。`);

  const metadata = recoverOpjuObjectMetadata(bytes, records);
  warnings.push(...metadata.warnings);
  const columnMetadata = new Map(metadata.columns.map((c) => [c.rawName, c]));
  const columnOrder = new Map(metadata.columns.map((c, index) => [c.rawName, index]));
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
    const sheets = [...sheetMap].sort(([a], [b]) => a - b).map(([sheetIndex, rawColumns]) => {
      // Dataset packet order can differ from the visible worksheet order (e.g.
      // inserted error columns). Only independently matched column objects may
      // determine order; never sort by the letter or infer a missing position.
      const hasOrder = new Set(rawColumns.map((r) => r.rawName)).size === rawColumns.length &&
        rawColumns.every((r) => columnOrder.has(r.rawName));
      const columns = hasOrder ? [...rawColumns].sort((a, b) => columnOrder.get(a.rawName)! - columnOrder.get(b.rawName)!) : rawColumns;
      if (!hasOrder) warnings.push(`${book} 工作表索引 ${sheetIndex} 的原始列顺序未完全确认，暂按数据记录顺序显示。`);
      return {
        id: `${wbId}_sheet_${sheetIndex}`, name: namedSheets[sheetIndex - 1] || `工作表索引 ${sheetIndex}`,
        columns: columns.map((r, originalColumnIndex): DataColumn => ({ id: `col_opju_${r.offset}`, shortName: r.colName,
          longName: columnMetadata.get(r.rawName)?.longName ?? '', units: columnMetadata.get(r.rawName)?.units ?? '',
          comments: columnMetadata.get(r.rawName)?.comments ?? '', parameters: [], formula: '', designation: columnMetadata.get(r.rawName)?.designation ?? 'None',
          values: r.values, maskedRows: [], unresolvedRows: [...r.unresolvedRows],
          opjuSource: { rawDatasetName: r.rawName, recordOffset: r.offset, dataOffset: r.dataOffset, dataEnd: r.dataEnd,
            dataTypeCode: r.dataType, firstRow: r.firstRow, lastRow: r.lastRow, capacity: r.capacity,
            ...(hasOrder ? { originalColumnIndex } : {}), unresolvedRanges: r.unresolvedRanges.map((range) => ({ ...range })),
            pendingReferences: r.values.flatMap((value, rowIndex) => typeof value === 'string' && (value.startsWith('cell://') || value.startsWith('embedding:'))
              ? [{ rowIndex, reference: value, kind: value.startsWith('cell://') ? 'cell-reference' as const : 'embedded-object' as const }] : []),
            ...(columnMetadata.get(r.rawName)?.unresolvedMetadata ? { unresolvedMetadata: columnMetadata.get(r.rawName)!.unresolvedMetadata,
              rawLabelText: columnMetadata.get(r.rawName)!.rawLabelText } : {}),
            ...(r.indexedStringStorage ? { indexedStringStorage: r.indexedStringStorage } : {}),
            warnings: [...r.warnings] },
        })),
      };
    });
    workbooks.push({ id: wbId, name: book, longName: window?.longName ?? '', folderId, activeSheetId: sheets[0].id, sheets });
  }
  const reportRecovery = attachStoredReportResults(bytes, workbooks);
  const pendingReferences = workbooks.flatMap((w) => w.sheets.flatMap((s) => s.columns.flatMap((c) => c.opjuSource?.pendingReferences.filter((ref) => !ref.storedResult) ?? [])));
  if (reportRecovery.resolved) warnings.push(`${reportRecovery.resolved} 个引用的保存结果已从原文件分析树读取，原始引用仍完整保留；这不是重新拟合或自动重算。`);
  if (pendingReferences.length) warnings.push(`${pendingReferences.length} 个 cell:// 或 embedding: 引用尚未恢复显示结果；不计为已恢复的分析结果。`);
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
    return readProject(await file.text());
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
