import type { OpjuStoredResult, Workbook } from '../types/origin';

interface XmlNode { name: string; attributes: Record<string, string>; text: string; children: XmlNode[] }
interface XmlSource { offset: number; end: number; decodedOffset: number; xmlLength: number; root: XmlNode }
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const namePattern = /^[A-Za-z_][A-Za-z0-9_.:-]*/;
const decimal = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const uint = (s: string | undefined): number | null => s && /^\d+$/.test(s) && Number.isSafeInteger(Number(s)) && Number(s) > 0 && Number(s) <= 0xffffffff ? Number(s) : null;

/** Small non-executing XML subset: no DTD, custom entities or external loads. */
export function parseOriginReportXml(xml: string): XmlNode | null {
  if (xml.length > 1_048_576) return null;
  // oxlint-disable-next-line eslint/no-control-regex -- reject XML-forbidden literal characters, including CDATA
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/u.test(xml)) return null;
  const decode = (s: string): string => s.replace(/&([^;]*);|&/g, (_, entity: string | undefined) => {
    const simple: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    if (entity && Object.hasOwn(simple, entity)) return simple[entity];
    if (!entity || !/^#(?:\d+|x[\da-fA-F]+)$/.test(entity)) throw new Error('Unsupported XML entity');
    const n = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    if (!Number.isInteger(n) || n > 0x10ffff || n < 32 && ![9, 10, 13].includes(n) || n >= 0xd800 && n <= 0xdfff || [0xfffe, 0xffff].includes(n)) throw new Error('Invalid XML character');
    return String.fromCodePoint(n);
  });
  let p = 0, root: XmlNode | null = null, nodes = 0;
  const stack: XmlNode[] = [];
  try {
    while (p < xml.length) {
      if (xml[p] !== '<') {
        const next = xml.indexOf('<', p), end = next < 0 ? xml.length : next, text = decode(xml.slice(p, end));
        if (stack.length) stack.at(-1)!.text += text;
        else if (text.trim()) return null;
        p = end; continue;
      }
      if (xml.startsWith('<![CDATA[', p)) {
        const end = xml.indexOf(']]>', p + 9); if (end < 0 || !stack.length) return null;
        stack.at(-1)!.text += xml.slice(p + 9, end); p = end + 3; continue;
      }
      if (xml.startsWith('<!', p) || xml.startsWith('<?', p)) return null;
      let end = p + 1, quote = '';
      for (; end < xml.length; end++) {
        const c = xml[end];
        if (quote) { if (c === quote) quote = ''; }
        else if (c === '"' || c === "'") quote = c;
        else if (c === '>') break;
      }
      if (end === xml.length) return null;
      let tag = xml.slice(p + 1, end); p = end + 1;
      if (tag.startsWith('/')) {
        if (!stack.length || tag.slice(1).trim() !== stack.at(-1)!.name) return null;
        stack.pop(); continue;
      }
      const selfClosing = tag.endsWith('/'); if (selfClosing) tag = tag.slice(0, -1);
      const match = namePattern.exec(tag); if (!match || ++nodes > 10000 || stack.length >= 64) return null;
      const node: XmlNode = { name: match[0], attributes: Object.create(null), text: '', children: [] };
      let rest = tag.slice(match[0].length);
      while (rest.trim()) {
        const attr = /^\s+([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*(["'])([\s\S]*?)\2/.exec(rest);
        if (!attr || Object.hasOwn(node.attributes, attr[1]) || attr[3].includes('<')) return null;
        node.attributes[attr[1]] = decode(attr[3]); rest = rest.slice(attr[0].length);
      }
      if (stack.length) stack.at(-1)!.children.push(node);
      else if (root) return null; else root = node;
      if (!selfClosing) stack.push(node);
    }
    return stack.length ? null : root;
  } catch { return null; }
}

function path(node: XmlNode, names: string[]): XmlNode | null {
  for (const name of names) {
    const matches = node.children.filter((child) => child.name === name);
    if (matches.length !== 1) return null;
    node = matches[0];
  }
  return node;
}

// These result records use the same object-RLE grammar as fixed headers. The
// XML has its OWN uint32 byte count, including its final NUL. A token may carry
// the next field after that NUL; retain its source span but never parse that tail
// as part of XML. All reads remain bounded by the file and a 1 MiB expansion cap.
function readSizedXml(bytes: Uint8Array, offset: number, prefix: number): XmlSource | null {
  const output: number[] = []; let p = offset, target = 0;
  while (p < bytes.length && output.length < 1_048_576 && p - offset < 1_100_000) {
    const token = bytes[p++]; if (!token) return null;
    const count = token < 128 ? token : (token & 63) + 3;
    if (output.length + count > 1_048_576) return null;
    if (token < 128) {
      if (p + count > bytes.length) return null;
      for (let i = 0; i < count; i++) output.push(bytes[p++]);
    } else {
      if (token >= 192 && p >= bytes.length) return null;
      const value = token < 192 ? 0 : bytes[p++];
      for (let i = 0; i < count; i++) output.push(value);
    }
    if (!target && output.length >= prefix + 4) {
      const n = output[prefix] + output[prefix + 1] * 256 + output[prefix + 2] * 65536 + output[prefix + 3] * 16777216;
      if (n < 32 || n > 1_048_000) return null;
      target = prefix + 4 + n;
    }
    if (target && output.length >= target) {
      if (output[target - 1] !== 0) return null;
      try {
        const xml = utf8.decode(Uint8Array.from(output.slice(prefix + 4, target - 1)));
        if (!xml.startsWith('<OriginStorage') || !xml.endsWith('</OriginStorage>')) return null;
        const root = parseOriginReportXml(xml);
        return root?.name === 'OriginStorage' ? { offset, end: p, decodedOffset: prefix + 4, xmlLength: target - prefix - 5, root } : null;
      } catch { return null; }
    }
  }
  return null;
}

interface Report { book: string; sheet: string; operationUID: number; resultUID: number; operation: XmlSource; cached: XmlSource; calculation: XmlNode }

/** Recognize two independently framed copies, then join their actual operation
 * UID and the explicit report book/sheet. No external Windows results are read. */
export function recoverStoredReportTrees(bytes: Uint8Array): Report[] {
  const operations: { source: XmlSource; operationUID: number; resultUID: number; book: string; sheet: string; calculation: XmlNode }[] = [];
  const caches: { source: XmlSource; operationUID: number }[] = [];
  for (let p = 0; p + 40 < bytes.length; p++) {
    // Named operation record: first literal holds name\0, uint32 XML bytes,
    // and the start of XML. Require the declared operation to name itself.
    const n = bytes[p];
    if (n >= 24 && n <= 127 && p + n < bytes.length) {
      const first = bytes.subarray(p + 1, p + 1 + n), zero = first.indexOf(0);
      if (zero >= 2 && zero <= 63 && first[zero + 5] === 60) {
        const name = String.fromCharCode(...first.subarray(0, zero));
        if (/^[A-Za-z_][A-Za-z0-9_]+$/.test(name)) {
          const source = readSizedXml(bytes, p, zero + 1);
          if (source) {
            const calc = path(source.root, ['Calculation']), uid = uint(path(source.root, ['Operation', 'UID'])?.text), resultUID = uint(calc?.attributes.UID);
            const book = path(source.root, ['GUI', 'Output', 'Report', 'BookName'])?.text;
            const sheet = path(source.root, ['GUI', 'Output', 'Report', 'SheetName'])?.text;
            if (calc && uid && resultUID && book && sheet && name === path(source.root, ['NLFitXFName'])?.text && calc.attributes.AnalysisName === name) {
              operations.push({ source, operationUID: uid, resultUID, book, sheet, calculation: calc });
            }
            p = source.end - 1; continue;
          }
        }
      }
    }
    // Result-cache record: the stored operation UID precedes its class 0x20be,
    // signed marker -75, 16 zero bytes, then sized XML. This exact narrow shape
    // was observed independently of the operation's result text; other shapes
    // remain unsupported. UID bytes are data, never hardcoded fixture values.
    if (bytes[p] === 128 && bytes[p + 1] === 9 && [190, 32, 0, 0, 181, 192, 255, 141].every((v, i) => bytes[p + 6 + i] === v)) {
      const uid = new DataView(bytes.buffer, bytes.byteOffset + p + 2, 4).getUint32(0, true);
      const source = readSizedXml(bytes, p + 14, 0);
      if (uid && source) { caches.push({ source, operationUID: uid }); p = source.end - 1; }
    }
  }
  const reports: Report[] = [];
  for (const op of operations) {
    if (operations.filter((other) => other.operationUID === op.operationUID || other.resultUID === op.resultUID || other.book === op.book && other.sheet === op.sheet).length !== 1) continue;
    const matching = caches.filter((cache) => cache.operationUID === op.operationUID);
    if (matching.length !== 1) continue;
    const cached = matching[0].source, calc = path(cached.root, ['Calculation']);
    if (!calc || calc.attributes.NodeID !== op.calculation.attributes.NodeID || calc.attributes.AnalysisName !== op.calculation.attributes.AnalysisName || calc.attributes.Label !== op.calculation.attributes.Label) continue;
    // Cached projected leaves must agree with the original operation's own
    // leaves. EscTransl is a display cache, not authority to change numeric data.
    const agrees = (a: XmlNode, b: XmlNode): boolean => a.name === b.name && a.text === b.text &&
      Object.entries(a.attributes).every(([key, value]) => key === 'EscTransl' || b.attributes[key] === value) &&
      a.children.every((child) => { const target = path(b, [child.name]); return target !== null && agrees(child, target); });
    if (!agrees(calc, op.calculation)) continue;
    reports.push({ book: op.book, sheet: op.sheet, operationUID: op.operationUID, resultUID: op.resultUID, operation: op.source, cached, calculation: calc });
  }
  return reports;
}

function resultFor(report: Report, key: string): OpjuStoredResult | null {
  if (!/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(key)) return null;
  const names = key.split('.'), isLabel = names.at(-1) === 'row_label'; if (isLabel) names.pop();
  let node = path(report.calculation, names);
  // A transposed report table's row label names the shared leaf column. Only
  // accept it when every actual row has that same named/identified label.
  if (!node && isLabel && names.length === 2) {
    const table = path(report.calculation, [names[0]]), rows = table?.children.filter((row) => row.attributes.FOOTNOTE !== '1');
    if (table?.attributes.TABLE && rows?.length) {
      const leaves = rows.map((row) => path(row, [names[1]]));
      if (leaves.every((leaf) => leaf && leaf.attributes.Label === leaves[0]?.attributes.Label && leaf.attributes.DataID === leaves[0]?.attributes.DataID && leaf.attributes.NodeID === leaves[0]?.attributes.NodeID)) node = leaves[0];
    }
  }
  if (!node || (!isLabel && node.children.length)) return null;
  const rawText = isLabel ? node.attributes.Label : node.text;
  if (rawText === undefined) return null;
  const translated = rawText.startsWith('?$OP:') ? node.attributes.EscTransl : undefined;
  if (rawText.includes('?$OP:') && translated === undefined) return null;
  const displayed = isLabel ? translated ?? rawText : node.attributes.DisplayNodeVal ?? translated ?? rawText;
  let value: string | number | null = displayed, kind: OpjuStoredResult['kind'] = 'text';
  if (!isLabel && node.attributes.ColDesignation !== undefined && decimal.test(rawText) && node.attributes.DisplayNodeVal === undefined) {
    const n = Number(rawText); if (!Number.isFinite(n)) return null;
    value = n === -1.23456789e-300 ? null : n; kind = value === null ? 'missing' : 'number';
  }
  return { status: 'stored-result', kind, value, rawText, treePath: key, operationUID: report.operationUID, resultUID: report.resultUID,
    reportBook: report.book, reportSheet: report.sheet,
    operationOffset: report.operation.offset, operationEnd: report.operation.end,
    cacheOffset: report.cached.offset, cacheEnd: report.cached.end,
    ...(translated !== undefined ? { translatedText: translated } : {}),
    ...(node.attributes.DisplayNodeVal !== undefined ? { displayText: node.attributes.DisplayNodeVal } : {}) };
}

export function attachStoredReportResults(bytes: Uint8Array, workbooks: Workbook[]): { resolved: number; reports: number } {
  const reports = recoverStoredReportTrees(bytes); let resolved = 0;
  for (const report of reports) {
    const book = workbooks.filter((b) => b.name === report.book), sheets = book.length === 1 ? book[0].sheets.filter((s) => s.name === report.sheet) : [];
    if (sheets.length !== 1) continue;
    // Independently corroborate the output identity with a qualified cell link
    // whose dataset-owned reference entry carries this report's actual UID.
    const qualified = `cell://[${report.book}]${report.sheet}!`;
    const corroborated = workbooks.some((b) => b.sheets.some((s) => s.columns.some((c) => c.opjuSource?.pendingReferences.some((ref) =>
      ref.reference.startsWith(qualified) && c.opjuSource?.indexedStringStorage?.cells.some((cell) => cell.rowIndex === ref.rowIndex && cell.referenceTargetUID === report.resultUID)))));
    if (!corroborated) continue;
    for (const b of workbooks) for (const s of b.sheets) for (const c of s.columns) {
      for (const ref of c.opjuSource?.pendingReferences ?? []) {
        if (ref.kind !== 'cell-reference') continue;
        const key = ref.reference.startsWith(qualified) ? ref.reference.slice(qualified.length) :
          b === book[0] && s === sheets[0] && /^cell:\/\/[A-Za-z_]/.test(ref.reference) ? ref.reference.slice(7) : null;
        if (!key) continue;
        const ownUID = c.opjuSource?.indexedStringStorage?.cells.find((cell) => cell.rowIndex === ref.rowIndex)?.referenceTargetUID;
        if (ownUID !== undefined && ownUID !== report.resultUID) continue;
        const result = resultFor(report, key);
        if (result) { ref.storedResult = result; resolved++; }
      }
      // A dynamic label can be restored only through the operation's explicit
      // escape translations, requiring every matching occurrence to agree.
      if (b === book[0] && s === sheets[0] && c.opjuSource?.unresolvedMetadata?.includes('longName') && c.opjuSource.rawLabelText?.startsWith('?$OP:')) {
        const translations: string[] = [], raw = c.opjuSource.rawLabelText;
        const visit = (node: XmlNode): void => {
          if (node.attributes.Label === raw && node.attributes.EscTransl !== undefined) translations.push(node.attributes.EscTransl);
          node.children.forEach(visit);
        };
        visit(report.calculation);
        if (translations.length && new Set(translations).size === 1) {
          c.longName = translations[0]; c.opjuSource.unresolvedMetadata = c.opjuSource.unresolvedMetadata.filter((field) => field !== 'longName');
          c.opjuSource.resolvedLongName = { expression: raw, value: c.longName, operationUID: report.operationUID,
            sourceOffset: report.cached.offset, sourceEnd: report.cached.end };
        }
      }
    }
  }
  return { resolved, reports: reports.length };
}
