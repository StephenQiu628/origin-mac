import * as XLSX from 'xlsx';
import type {
  BinaryDiagnosticChunk,
  DataColumn,
  GraphPage,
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
      return { value: val, next: pos };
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
  if (start >= bytes.length || count <= 0 || count > 2_000_000) return null;
  let pos = start;
  const pLog2 = bytes[pos++];
  if (pLog2 > 20) return null;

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
      if (!Number.isFinite(num) || (num < -1e-299 && num > -1.24e-300)) {
        values[i] = null;
      } else {
        values[i] = num;
      }
      i++;
    }
  }

  return { values, nextPos: pos };
}

/**
 * Best-effort LZ4 block decompressor for Origin <OriginStorage> / XML metadata chunks.
 */
function decompressLz4Block(src: Uint8Array, maxOut = 512_000): Uint8Array | null {
  const out: number[] = [];
  let pos = 0;

  while (pos < src.length && out.length < maxOut) {
    const token = src[pos++];
    let litLen = (token >> 4) & 0x0f;
    if (litLen === 15) {
      while (pos < src.length) {
        const b = src[pos++];
        litLen += b;
        if (b !== 255) break;
      }
    }
    if (pos + litLen > src.length) break;
    for (let i = 0; i < litLen; i++) out.push(src[pos++]);
    if (pos >= src.length) break;

    if (pos + 2 > src.length) break;
    const offset = src[pos] | (src[pos + 1] << 8);
    pos += 2;
    if (offset === 0 || offset > out.length) break;

    let matchLen = (token & 0x0f) + 4;
    if ((token & 0x0f) === 15) {
      while (pos < src.length) {
        const b = src[pos++];
        matchLen += b;
        if (b !== 255) break;
      }
    }
    for (let i = 0; i < matchLen && out.length < maxOut; i++) {
      out.push(out[out.length - offset]);
    }
  }
  return out.length > 0 ? new Uint8Array(out) : null;
}

function indexOfBytes(haystack: Uint8Array, needle: Uint8Array, start = 0): number {
  outer: for (let i = start; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function extractReadableAsciiBefore(bytes: Uint8Array, pos: number, maxLookback = 96): string | null {
  const start = Math.max(0, pos - maxLookback);
  // Look backwards for length-prefixed printable identifier (e.g. Book1_A, SE_A)
  for (let p = pos - 1; p >= start + 1; p--) {
    const len = bytes[p - 1];
    if (len >= 2 && len <= 48 && p + len <= pos) {
      let valid = true;
      let str = '';
      for (let k = 0; k < len; k++) {
        const ch = bytes[p + k];
        if (ch < 0x20 || ch > 0x7e) {
          valid = false;
          break;
        }
        str += String.fromCharCode(ch);
      }
      if (valid && /^[A-Za-z0-9_.\-\u4e00-\u9fa5]+$/.test(str)) {
        return str;
      }
    }
  }
  return null;
}

function splitDatasetName(dsName: string): { book: string; col: string } {
  const lastUnderscore = dsName.lastIndexOf('_');
  if (lastUnderscore > 0 && lastUnderscore < dsName.length - 1) {
    return {
      book: dsName.slice(0, lastUnderscore),
      col: dsName.slice(lastUnderscore + 1),
    };
  }
  return { book: 'Book1', col: dsName };
}

function extractEmbeddedPngDataUrls(bytes: Uint8Array): string[] {
  const pngSig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const iendSig = new Uint8Array([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  const urls: string[] = [];
  let pos = 0;
  while (urls.length < 4) {
    const start = indexOfBytes(bytes, pngSig, pos);
    if (start === -1) break;
    const end = indexOfBytes(bytes, iendSig, start + 8);
    if (end === -1) break;
    const slice = bytes.slice(start, end + 8);
    let bin = '';
    for (let i = 0; i < slice.length; i++) bin += String.fromCharCode(slice[i]);
    urls.push(`data:image/png;base64,${btoa(bin)}`);
    pos = end + 8;
  }
  return urls;
}

function extractXmlMetadataSnippets(bytes: Uint8Array): {
  longNames: string[];
  notesText: string[];
} {
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const needle = new TextEncoder().encode('<OriginStorage>');
  const longNames: string[] = [];
  const notesText: string[] = [];

  let pos = 0;
  while (pos < bytes.length) {
    const idx = indexOfBytes(bytes, needle, pos);
    if (idx === -1) break;
    const rawSlice = bytes.slice(idx, Math.min(bytes.length, idx + 4096));
    const decoded = decoder.decode(rawSlice);
    const lnMatch = decoded.match(/<LongName>([^<]+)<\/LongName>/gi);
    if (lnMatch) {
      for (const m of lnMatch) {
        const clean = m.replace(/<\/?LongName>/gi, '').trim();
        if (clean) longNames.push(clean);
      }
    }
    const cdataMatch = decoded.match(/<!\[CDATA\[([\s\S]*?)\]\]>/g);
    if (cdataMatch) {
      for (const m of cdataMatch) {
        const clean = m.replace(/^<!\[CDATA\[|\]\]>$/g, '').trim();
        if (clean.length > 4) notesText.push(clean);
      }
    }
    pos = idx + 15;
  }

  // Also attempt LZ4 decompression around TREE / PrvwOPJU sections
  const treeSig = new TextEncoder().encode('PrvwOPJU');
  const prvwIdx = indexOfBytes(bytes, treeSig);
  if (prvwIdx !== -1 && prvwIdx + 16 <= bytes.length) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const prvwOffset = Number(view.getBigUint64(prvwIdx + 8, true));
    if (prvwOffset > 0 && prvwOffset + 64 < bytes.length) {
      const maybeXml = decompressLz4Block(bytes.slice(prvwOffset + 32, Math.min(bytes.length, prvwOffset + 8192)));
      if (maybeXml) {
        const txt = decoder.decode(maybeXml);
        if (txt.includes('<OriginStorage>')) {
          notesText.push(txt.slice(0, 1200));
        }
      }
    }
  }

  return { longNames, notesText };
}

function buildAutoGraphForWorkbook(wb: Workbook, folderId: string, idx: number): GraphPage | null {
  const sheet = wb.sheets[0];
  if (!sheet || sheet.columns.length < 2) return null;

  const xCol = sheet.columns.find((c) => c.designation === 'X') ?? sheet.columns[0];
  const yCols = sheet.columns.filter((c) => c.id !== xCol.id && c.designation !== 'yEr');
  if (yCols.length === 0) return null;

  const xNums = xCol.values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const yNums = yCols.flatMap((yc) =>
    yc.values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  );

  const xMinRaw = xNums.length ? Math.min(...xNums) : 0;
  const xMaxRaw = xNums.length ? Math.max(...xNums) : 100;
  const yMinRaw = yNums.length ? Math.min(...yNums) : 0;
  const yMaxRaw = yNums.length ? Math.max(...yNums) : 100;

  const isLogX = xMinRaw > 0 && xMaxRaw / Math.max(xMinRaw, 1e-12) >= 200;
  const xSpan = xMaxRaw - xMinRaw || 1;
  const ySpan = yMaxRaw - yMinRaw || 1;
  const palette = COLOR_PALETTES.origin_classic.colors;

  return {
    id: `gr_auto_${idx + 1}`,
    name: `Graph${idx + 1}`,
    longName: `${wb.name} 自动还原科研图`,
    folderId,
    journalPreset: 'origin_classic',
    fontFamily: 'sans',
    baseFontSize: 13,
    widthPx: 740,
    heightPx: 530,
    dpi: 600,
    backgroundColor: '#ffffff',
    activeLayerId: `ly_auto_${idx + 1}`,
    layers: [
      {
        id: `ly_auto_${idx + 1}`,
        name: 'Layer 1',
        bounds: { left: 12, top: 8, width: 83, height: 79 },
        xAxis: {
          title: xCol.units ? `${xCol.longName || xCol.shortName} (${xCol.units})` : xCol.longName || xCol.shortName,
          scale: isLogX ? 'log10' : 'linear',
          autoRange: false,
          min: isLogX ? Number((xMinRaw * 0.8).toPrecision(3)) : Number((xMinRaw - xSpan * 0.04).toPrecision(4)),
          max: isLogX ? Number((xMaxRaw * 1.25).toPrecision(3)) : Number((xMaxRaw + xSpan * 0.04).toPrecision(4)),
          minorTicks: isLogX ? 8 : 1,
          showLine: true,
          showOppositeLine: true,
          tickDir: 'in',
          oppositeTickDir: 'in',
          showLabels: true,
          showMajorGrid: false,
          showMinorGrid: false,
          lineWidth: 1.5,
          color: '#111111',
          tickFormat: 'auto',
        },
        yAxis: {
          title: yCols[0].units
            ? `${yCols[0].longName || yCols[0].shortName} (${yCols[0].units})`
            : yCols[0].longName || 'Intensity (a.u.)',
          scale: 'linear',
          autoRange: false,
          min: Number((yMinRaw >= 0 && yMinRaw < ySpan * 0.15 ? 0 : yMinRaw - ySpan * 0.06).toPrecision(4)),
          max: Number((yMaxRaw + ySpan * 0.1).toPrecision(4)),
          minorTicks: 1,
          showLine: true,
          showOppositeLine: true,
          tickDir: 'in',
          oppositeTickDir: 'in',
          showLabels: true,
          showMajorGrid: false,
          showMinorGrid: false,
          lineWidth: 1.5,
          color: '#111111',
          tickFormat: 'auto',
        },
        curves: yCols.slice(0, 8).map((yc, cIdx) => ({
          id: `cv_auto_${idx}_${cIdx}`,
          name: yc.comments || yc.longName || yc.shortName,
          workbookId: wb.id,
          sheetId: sheet.id,
          xColId: xCol.id,
          yColId: yc.id,
          plotType: xNums.length > 80 ? 'line' : 'line_symbol',
          visible: true,
          color: palette[cIdx % palette.length],
          lineStyle: 'solid',
          lineWidth: 2.0,
          connectMode: 'straight',
          symbolShape: xNums.length > 80 ? 'none' : (['circle', 'square', 'triangle_up', 'diamond'] as const)[cIdx % 4],
          symbolHollow: cIdx % 2 === 1,
          symbolSize: 4.5,
          symbolSkip: xNums.length > 40 ? Math.ceil(xNums.length / 25) : 1,
          fillArea: false,
          fillOpacity: 0,
          yOffset: 0,
          errorBarCapWidth: 6,
          errorBarLineWidth: 1.2,
        })),
        legend: {
          visible: true,
          xPct: 58,
          yPct: 5,
          framed: true,
          shadow: false,
          backgroundColor: 'rgba(255,255,255,0.92)',
          fontSize: 11.5,
          columns: 1,
        },
        annotations: [],
      },
    ],
  };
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

  const isCpyu = headerLine.startsWith('CPYU');
  const warnings: string[] = [];
  if (!isCpyu) {
    warnings.push(`文件头签名为 "${headerLine}"，非标准 CPYU .opju 格式，已启用启发式数值流扫描。`);
  }

  const chunks: BinaryDiagnosticChunk[] = [];
  const extractedColumns: { book: string; colName: string; values: (number | null)[] }[] = [];
  const seenOffsets = new Set<number>();

  // Scan for Origin Dataset blocks: 0x05 <cap: uleb128> 0xff 0xff <cnt: uleb128> <z: uleb128> <unk: uleb128> <FPC>
  for (let i = 0x40; i < bytes.length - 12; i++) {
    if (bytes[i] !== 0xff || bytes[i + 1] !== 0xff) continue;

    // Search backwards 1..5 bytes for 0x05 + uleb128(cap)
    let foundHeaderStart = -1;
    let capVal = 0;
    for (let back = 2; back <= 5; back++) {
      const hStart = i - back;
      if (hStart < 0 || bytes[hStart] !== 0x05) continue;
      const capRead = readUleb128(bytes, hStart + 1);
      if (capRead && capRead.next === i && capRead.value >= 1 && capRead.value <= 2_000_000) {
        foundHeaderStart = hStart;
        capVal = capRead.value;
        break;
      }
    }
    if (foundHeaderStart === -1 || seenOffsets.has(foundHeaderStart)) continue;

    const cntRead = readUleb128(bytes, i + 2);
    if (!cntRead || cntRead.value < 1 || cntRead.value > capVal + 1024) continue;
    const zRead = readUleb128(bytes, cntRead.next);
    if (!zRead) continue;
    const unkRead = readUleb128(bytes, zRead.next);
    if (!unkRead) continue;

    const fpcResult = decompressFpcDoubles(bytes, unkRead.next, cntRead.value);
    if (!fpcResult) continue;

    seenOffsets.add(foundHeaderStart);
    const rawDsName =
      extractReadableAsciiBefore(bytes, foundHeaderStart) ??
      `Book1_Col${extractedColumns.length + 1}`;
    const { book, col } = splitDatasetName(rawDsName);

    extractedColumns.push({
      book,
      colName: col,
      values: fpcResult.values,
    });

    chunks.push({
      index: chunks.length,
      offsetHex: `0x${foundHeaderStart.toString(16).padStart(5, '0')}`,
      length: fpcResult.nextPos - foundHeaderStart,
      tag: 'FPC_DATASET',
      summary: `${rawDsName} (${cntRead.value} rows, cap=${capVal})`,
    });

    i = Math.max(i, fpcResult.nextPos - 1);
  }

  // Group extracted columns into Origin Workbooks
  const bookMap = new Map<string, DataColumn[]>();
  for (const item of extractedColumns) {
    if (!bookMap.has(item.book)) bookMap.set(item.book, []);
    const list = bookMap.get(item.book)!;
    const isFirst = list.length === 0;
    list.push({
      id: `col_opju_${item.book}_${item.colName}_${list.length}`,
      shortName: item.colName,
      longName: item.colName === 'A' ? 'X Axis' : `Dataset ${item.colName}`,
      units: '',
      comments: `${item.book}_${item.colName}`,
      parameters: [],
      formula: '',
      designation: isFirst ? 'X' : 'Y',
      values: item.values,
      maskedRows: [],
    });
  }

  if (bookMap.size === 0) {
    warnings.push('未检测到标准 FPC 压缩数值列（可能为纯文本表或加密工程），已创建空白工作簿供核查。');
    bookMap.set('Book1', [
      {
        id: 'col_empty_a',
        shortName: 'A',
        longName: 'X',
        units: '',
        comments: '',
        parameters: [],
        formula: '',
        designation: 'X',
        values: [1, 2, 3, 4, 5],
        maskedRows: [],
      },
      {
        id: 'col_empty_b',
        shortName: 'B',
        longName: 'Y',
        units: '',
        comments: '',
        parameters: [],
        formula: '',
        designation: 'Y',
        values: [0, 0, 0, 0, 0],
        maskedRows: [],
      },
    ]);
  }

  const folderId = 'fld_opju_root';
  const workbooks: Workbook[] = [];
  const graphs: GraphPage[] = [];

  let wbIdx = 0;
  for (const [bookName, cols] of bookMap.entries()) {
    const wbId = `wb_opju_${wbIdx + 1}`;
    const wb: Workbook = {
      id: wbId,
      name: bookName,
      longName: `${bookName} (${fileName})`,
      folderId,
      activeSheetId: `sh_opju_${wbIdx + 1}`,
      sheets: [
        {
          id: `sh_opju_${wbIdx + 1}`,
          name: 'Sheet1',
          columns: cols,
        },
      ],
    };
    workbooks.push(wb);
    const autoGraph = buildAutoGraphForWorkbook(wb, folderId, wbIdx);
    if (autoGraph) graphs.push(autoGraph);
    wbIdx++;
  }

  const { notesText } = extractXmlMetadataSnippets(bytes);
  const embeddedPngs = extractEmbeddedPngDataUrls(bytes);

  const notes = notesText.length
    ? [
        {
          id: 'note_opju_meta',
          name: 'OPJU_Notes',
          longName: '从 .opju 提取的历史脚本与元数据',
          folderId,
          createdAt: new Date().toISOString().slice(0, 10),
          content: notesText.join('\n\n---\n\n'),
        },
      ]
    : [];

  const diagnostics: OpjuDiagnostics = {
    fileName,
    fileSize: bytes.length,
    magicHeader: headerLine,
    formatVersion: headerLine.split(/\s+/)[1] || 'Unicode CPYU',
    parsedWorkbooks: workbooks.length,
    parsedColumns: extractedColumns.length,
    parsedGraphs: graphs.length,
    parsedMatrices: 0,
    parsedNotes: notes.length,
    chunks,
    warnings,
  };

  const openTabs = [
    ...(graphs[0] ? [{ id: graphs[0].id, kind: 'graph' as const }] : []),
    ...(workbooks[0] ? [{ id: workbooks[0].id, kind: 'workbook' as const }] : []),
    ...graphs.slice(1).map((g) => ({ id: g.id, kind: 'graph' as const })),
    ...workbooks.slice(1).map((w) => ({ id: w.id, kind: 'workbook' as const })),
  ];

  const project: OriginProject = {
    id: `proj_${Date.now()}`,
    name: fileName.replace(/\.(opju|opj)$/i, ''),
    sourceFileName: fileName,
    folders: [{ id: folderId, name: fileName.replace(/\.(opju|opj)$/i, ''), parentId: null, expanded: true }],
    activeFolderId: folderId,
    workbooks,
    graphs,
    matrices: [],
    notes,
    openTabs,
    activeWindowId: graphs[0]?.id ?? workbooks[0]?.id ?? '',
    splitSecondaryWindowId: graphs[0] && workbooks[0] ? workbooks[0].id : null,
    opjuDiagnostics: diagnostics,
  };

  return { project, embeddedPngs };
}

/* ==================== CSV / TSV / Excel / .omac Importers ==================== */

export async function importTabularFile(file: File): Promise<OriginProject> {
  const name = file.name;
  const lower = name.toLowerCase();

  if (lower.endsWith('.omac') || lower.endsWith('.json')) {
    const text = await file.text();
    const parsed = JSON.parse(text) as OriginProject;
    return parsed;
  }

  const buffer = await file.arrayBuffer();
  const wbXlsx = XLSX.read(buffer, { type: 'array' });
  const folderId = 'fld_import';
  const workbooks: Workbook[] = [];
  const graphs: GraphPage[] = [];

  wbXlsx.SheetNames.forEach((sheetName, sIdx) => {
    const ws = wbXlsx.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<(string | number | null)[]>(ws, {
      header: 1,
      defval: null,
    });
    if (rows.length === 0) return;

    const colCount = Math.max(...rows.map((r) => r.length));
    // Detect optional Long Name / Units header rows
    const row0 = rows[0] || [];
    const hasStringHeader = row0.some((v) => typeof v === 'string' && Number.isNaN(Number(v)));
    const dataStartRow = hasStringHeader ? 1 : 0;

    const columns: DataColumn[] = [];
    for (let c = 0; c < colCount; c++) {
      const shortName = String.fromCharCode(65 + (c % 26)) + (c >= 26 ? Math.floor(c / 26) : '');
      const headerLabel = hasStringHeader && row0[c] ? String(row0[c]) : `Col(${shortName})`;
      const values: (number | string | null)[] = [];
      for (let r = dataStartRow; r < rows.length; r++) {
        const cell = rows[r]?.[c] ?? null;
        if (cell === null || cell === '') {
          values.push(null);
        } else {
          const num = Number(cell);
          values.push(!Number.isNaN(num) && typeof cell !== 'boolean' ? num : String(cell));
        }
      }
      columns.push({
        id: `col_imp_${sIdx}_${c}`,
        shortName,
        longName: headerLabel,
        units: '',
        comments: headerLabel,
        parameters: [],
        formula: '',
        designation: c === 0 ? 'X' : 'Y',
        values,
        maskedRows: [],
      });
    }

    const wb: Workbook = {
      id: `wb_imp_${sIdx + 1}`,
      name: wbXlsx.SheetNames.length === 1 ? name.replace(/\.[^.]+$/, '') : sheetName,
      longName: `${name} — ${sheetName}`,
      folderId,
      activeSheetId: `sh_imp_${sIdx + 1}`,
      sheets: [{ id: `sh_imp_${sIdx + 1}`, name: sheetName, columns }],
    };
    workbooks.push(wb);
    const g = buildAutoGraphForWorkbook(wb, folderId, sIdx);
    if (g) graphs.push(g);
  });

  return {
    id: `proj_imp_${Date.now()}`,
    name: name.replace(/\.[^.]+$/, ''),
    sourceFileName: name,
    folders: [{ id: folderId, name: 'Imported Data', parentId: null, expanded: true }],
    activeFolderId: folderId,
    workbooks,
    graphs,
    matrices: [],
    notes: [],
    openTabs: [
      ...(graphs[0] ? [{ id: graphs[0].id, kind: 'graph' as const }] : []),
      ...(workbooks[0] ? [{ id: workbooks[0].id, kind: 'workbook' as const }] : []),
    ],
    activeWindowId: graphs[0]?.id ?? workbooks[0]?.id ?? '',
    splitSecondaryWindowId: graphs[0] && workbooks[0] ? workbooks[0].id : null,
  };
}
