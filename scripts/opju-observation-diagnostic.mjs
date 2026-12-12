// Offline observations only. This report never changes the full comparison's gates.
// node --import ./scripts/opju-loader.mjs scripts/opju-observation-diagnostic.mjs
//   --source input.opju --expected-sha256 HASH --origin-run RUN --output DIRECTORY
import { readFileSync, writeFileSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMacManifest, readOriginRun, compareWithOrigin, validStoredReferenceResult } from './opju-origin-compare.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const hex = (n) => { const b = Buffer.alloc(8); b.writeDoubleLE(n); return b.toString('hex'); };
const rowKey = (b, s, c, r) => JSON.stringify([b, s, c, r]);
const colKey = (b, s, c) => JSON.stringify([b, s, c]);
const index = (n) => Number.isSafeInteger(n) && n > 0;
const countKinds = (rows) => rows.reduce((counts, r) => {
  const kind = r.windows_observation?.kind ?? 'unavailable'; counts[kind] = (counts[kind] ?? 0) + 1; return counts;
}, {});
const isReference = (v) => typeof v === 'string' && /^(cell:\/\/|embedding:)/.test(v);

function exactNumber(atom) {
  if (atom?.kind !== 'number' || typeof atom.decimal !== 'string' ||
      !/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(atom.decimal) ||
      !/^[0-9a-f]{16}$/i.test(atom.ieee754_le ?? '')) return null;
  const bits = atom.ieee754_le.toLowerCase();
  const value = Buffer.from(bits, 'hex').readDoubleLE(), decimal = Number(atom.decimal);
  if (!Number.isFinite(value) || !Number.isFinite(decimal)) return null;
  // The byte channel retains -0 even when a formatter prints its decimal as 0.
  if (hex(decimal) !== bits && !(decimal === 0 && value === 0)) return null;
  return { bits, value };
}

/** Pure comparison for tests; production callers must use readOriginRun's hashed buffers. */
export function buildObservationDiagnostic(mac, origin) {
  const strict = compareWithOrigin(mac, origin);
  const report = {
    schema: 'originmac-observation-diagnostic/1', generated_utc: new Date().toISOString(),
    status: 'partial_observation_only', passed: false, numeric_subset_match: false,
    source: mac.source, parser: mac.parser, windows_outputs: origin?.integrity ?? null,
    observed_channel: { name: 'numeric', runtime: origin?.manifest?.environment?.runtime,
      mode: origin?.manifest?.environment?.data_modes?.numeric,
      meaning: 'Collector channel name only. Every returned atom is checked; mixed text/references are not treated as numbers.' },
    strict_comparison: { status: strict.status, passed: strict.passed, issues: strict.issues },
    capture: { status: origin?.manifest?.status, issue_count: origin?.manifest?.issues?.length ?? null },
    limits: [
      '本报告只核对数值观测子集，不代表完整 OPJU 兼容性通过。',
      '只选择 Mac 已解析的普通数值。未知、引用、文本与空/缺失位置分开保留，不以 Windows 观测补值。',
      '值一致不证明原始单元格类型、公式、掩码、显示格式或引用语义已恢复。',
      '采集器声明未覆盖的活动/显示范围外存储位置仍未核验。',
      '未选用的 VARIANT/TEXT 通道错误继续保留，不能由成功通道冒充其结果。',
    ],
    issues: [], counts: {}, metadata: { labels: [], designations: [], counts: {} }, cells: [],
  };
  const issue = (category, location, message) => report.issues.push({ category, location, message });
  const manifest = origin?.manifest;
  const acceptableCaptureIssue = (i) => i?.kind === 'getdata_failed' && typeof i.scope === 'string' && /\/(variant|text)$/.test(i.scope);
  const captureIssues = manifest?.issues;
  const permittedCaptureFailures = Array.isArray(captureIssues) && captureIssues.every(acceptableCaptureIssue);
  // Ignore only declared value/metadata limitations. Identity, source, session,
  // integrity and every other coverage failure remain hard diagnostic errors.
  const valueLimitations = new Set(['value_mismatch', 'unresolved_mac_value', 'unevaluated_mac_reference',
    'missing_semantics_unconfirmed', 'unresolved_mac_metadata', 'metadata_mismatch',
    'reference_cell_unavailable', 'reference_numeric_precision', 'unrepresented_reference']);
  for (const i of strict.issues) {
    if (valueLimitations.has(i.category)) continue;
    if (i.category === 'reference_coverage' && i.reason_code === 'physical_storage_outside_active_range_unverified') continue;
    if (i.category === 'reference_issues' && permittedCaptureFailures) continue;
    if (i.category === 'reference_not_complete' && permittedCaptureFailures && manifest.status === 'extracted_with_issues' &&
        i.message === 'Reference status is extracted_with_issues; an error-free extraction is required.') continue;
    if (i.category === 'reference_channel' && permittedCaptureFailures && /^(variant|text) channel is incomplete\.$/.test(i.message)) continue;
    issue(i.category, i.location, i.message);
  }
  if (!origin?.inventory || !Array.isArray(origin.cells) || !Array.isArray(mac.workbooks)) {
    issue('missing_inputs', 'project', 'Worksheet inventory and cells are required.');
    report.status = 'failed'; return report;
  }
  if (!['extracted', 'extracted_with_issues'].includes(manifest.status) || !permittedCaptureFailures) {
    issue('untrusted_capture', 'project', 'Only completed captures with explicitly recorded VARIANT/TEXT GetData failures can support this subset.');
  }
  if (!Number.isSafeInteger(manifest.environment?.data_modes?.numeric) || manifest.environment.data_modes.numeric < 0) {
    issue('observation_method_unrecorded', 'project', 'The selected observation channel must record its actual API mode.');
  }
  const remoteColumns = new Map(), remoteRows = new Map();
  const remoteBookIndices = new Set();
  for (const b of origin.inventory.workbooks) {
    if (!index(b.index_1based) || remoteBookIndices.has(b.index_1based)) issue('duplicate_or_invalid_index', b.name, 'Workbook indices must be unique positive integers.');
    remoteBookIndices.add(b.index_1based);
    const sheetIndices = new Set();
    for (const s of b.sheets) {
      if (!index(s.index_1based) || sheetIndices.has(s.index_1based)) issue('duplicate_or_invalid_index', b.name, 'Worksheet indices must be unique positive integers.');
      sheetIndices.add(s.index_1based);
      const columnIndices = new Set();
      for (const c of s.columns) {
        const key = colKey(b.name, s.index_1based, c.name), where = `[${b.name}]${s.name}!${c.name}`;
        if (remoteColumns.has(key) || !index(c.index_1based) || columnIndices.has(c.index_1based)) issue('duplicate_or_invalid_index', where, 'Column identity and position must be unique.');
        remoteColumns.set(key, { b, s, c }); columnIndices.add(c.index_1based);
        const ch = c.channels?.numeric, n = c.rows_reported;
        const empty = n === 0 && ['empty_column', 'empty_active_range'].includes(ch?.status) && ch.count === 0;
        const shape = ch?.status === 'ok' && ch.count === n && ch.rank === 1 &&
          Array.isArray(ch.bounds) && ch.bounds.length === 1 && ch.bounds[0].lower === 0 && ch.bounds[0].upper === n - 1 &&
          ['vector', 'one_outer_column', 'one_inner_column', ...(n === 1 ? ['scalar'] : [])].includes(ch.shape_returned);
        if (!Number.isSafeInteger(n) || n < 0 || (!empty && !shape)) issue('observation_shape', where, 'Successful selected-channel shape, row bounds and count must be independently recorded.');
      }
    }
  }
  for (const i of captureIssues ?? []) {
    if (!acceptableCaptureIssue(i)) continue;
    const match = /^\[(.+)\](.+)!(\d+)\/(variant|text)$/.exec(i.scope);
    const found = match && [...remoteColumns.values()].find(({ b, s, c }) =>
      b.name === match[1] && s.name === match[2] && c.index_1based === Number(match[3]) && c.channels?.[match[4]]?.status === 'error');
    if (!found) issue('unmapped_capture_failure', i.scope, 'Ignored channel failure does not identify an actual failed inventory channel.');
  }
  for (const cell of origin.cells) {
    const key = rowKey(cell.book, cell.sheet_index_1based, cell.column, cell.row_1based);
    if (remoteRows.has(key)) issue('duplicate_identity', key, 'Duplicate Windows cell observations are forbidden.');
    remoteRows.set(key, cell);
  }
  let numeric = 0, exact = 0, storedResults = 0, exactResults = 0;
  for (const b of mac.workbooks) for (const s of b.sheets) for (const c of s.columns) {
    const where = `[${b.name}]${s.name}!${c.name}`, remote = remoteColumns.get(colKey(b.name, s.index_1based, c.name));
    if (!remote) { issue('missing_reference_column', where, 'No matching reference column.'); continue; }
    const unknown = new Set(c.source?.unresolvedMetadata ?? []);
    for (const field of ['long_name', 'units', 'comments', 'designation']) {
      const unresolved = unknown.has(field === 'long_name' ? 'longName' : field);
      const status = unresolved ? 'unresolved' : c[field] === remote.c[field] ? 'match' : 'mismatch';
      const item = { book: b.name, sheet: s.name, column: c.name, field, status, mac: c[field], windows: remote.c[field],
        ...(unresolved ? { raw_label_text: c.source.rawLabelText } : {}) };
      report.metadata[field === 'designation' ? 'designations' : 'labels'].push(item);
    }
    if (s.name !== remote.s.name || c.original_index_1based !== remote.c.index_1based || c.rows_reported !== remote.c.rows_reported) {
      issue('identity_mismatch', where, 'Worksheet name, original column order or row count differs.');
    }
    const sourceRows = new Set();
    for (const cell of c.cells) {
      const key = rowKey(b.name, s.index_1based, c.name, cell.row_1based), observed = remoteRows.get(key);
      if (!index(cell.row_1based) || cell.row_1based > c.rows_reported || sourceRows.has(cell.row_1based)) issue('invalid_mac_identity', key, 'Mac row identity is duplicate or outside its column.');
      sourceRows.add(cell.row_1based);
      if (!observed || observed.book_index_1based !== remote.b.index_1based || observed.sheet !== s.name ||
          observed.column_index_1based !== c.original_index_1based) issue('missing_or_misaligned_observation', key, 'Windows cell is absent or does not match the original row/column identity.');
      const row = { book: b.name, sheet_index_1based: s.index_1based, sheet: s.name, column: c.name,
        row_1based: cell.row_1based, source_dataset: c.source_dataset ?? c.source?.rawDatasetName,
        mac_status: cell.status, mac_value: cell.stored_value,
        ...(cell.status === 'reference' ? { stored_reference: cell.stored_value, evaluation_status: cell.evaluation_status ?? 'not_decoded', stored_result: cell.stored_result ?? null } : {}),
        mac_ieee754_le: cell.ieee754_le ?? null, windows_observation: observed?.numeric ?? null,
        unknown_evidence: cell.status === 'unresolved' ? cell.evidence : null, numeric_exact_ieee754: null };
      report.cells.push(row);
      if (cell.status === 'reference' && cell.evaluation_status === 'stored-result') {
        storedResults++;
        const result = cell.stored_result, observedValue = observed?.numeric;
        const actual = result?.kind === 'number' ? exactNumber(observedValue) : null;
        const matches = validStoredReferenceResult(cell, mac.source.bytes) && (
          result.kind === 'number' ? Number.isFinite(result.value) && Object.is(Number(result.rawText), result.value) &&
            actual?.bits === hex(result.value) && cell.evaluated_ieee754_le === actual.bits :
          result.kind === 'text' ? typeof result.value === 'string' && result.value === (result.displayText ?? result.translatedText ?? result.rawText) && observedValue?.kind === 'text' && observedValue.value === result.value :
          result.kind === 'missing' && result.value === null && ['nan', 'origin_missing_sentinel'].includes(observedValue?.kind));
        row.stored_result_matches = Boolean(matches);
        if (matches) exactResults++;
        else issue('stored_result_mismatch', key, 'The independently decoded saved analysis result differs from the Windows observation.');
      }
      if (cell.status !== 'number') continue;
      numeric++;
      const n = exactNumber(observed?.numeric);
      const macBits = /^[0-9a-f]{16}$/i.test(cell.ieee754_le ?? '') ? cell.ieee754_le.toLowerCase() : null;
      const macValue = macBits ? Buffer.from(macBits, 'hex').readDoubleLE() : NaN;
      const macValid = typeof cell.stored_value === 'number' && Number.isFinite(cell.stored_value) && Number.isFinite(macValue) &&
        (hex(cell.stored_value) === macBits || (cell.stored_value === 0 && macValue === 0));
      const rawReference = ['variant', 'text'].some((ch) => isReference(observed?.[ch]?.value)) ||
        (c.source?.pendingReferences ?? []).some((r) => r.rowIndex === cell.row_1based - 1) ||
        (c.source?.unresolvedRanges ?? []).some((r) => cell.row_1based - 1 >= r.startRow && cell.row_1based - 1 < r.startRow + r.rowCount);
      row.numeric_exact_ieee754 = Boolean(n && macValid && !rawReference && n.bits === macBits);
      if (row.numeric_exact_ieee754) exact++;
      else issue('numeric_observation_mismatch', key, 'Ordinary numeric cell lacks matching finite IEEE754/G17 evidence or conflicts with a stored reference/unknown marker.');
    }
  }
  const groups = Object.fromEntries(['number', 'unresolved', 'reference', 'missing', 'text'].map((status) => [status, report.cells.filter((r) => r.mac_status === status)]));
  report.counts = { observed_cells: origin.cells.length, existing_mac_numbers: numeric, exact_ieee754: exact,
    numeric_mismatches: numeric - exact, unknown_cells: groups.unresolved.length, unknown_windows_kinds: countKinds(groups.unresolved),
    pending_references: groups.reference.filter((r) => r.evaluation_status !== 'stored-result').length,
    stored_reference_results: storedResults, exact_stored_reference_results: exactResults,
    reference_windows_kinds: countKinds(groups.reference),
    known_empty_or_missing: groups.missing.length, ordinary_text: groups.text.length,
    empty_text: groups.text.filter((row) => row.mac_value === '').length };
  if (numeric !== mac.counts?.numeric) issue('mac_count_mismatch', 'project', 'Ordinary numeric cell count disagrees with the Mac manifest.');
  for (const key of ['labels', 'designations']) report.metadata.counts[key] = report.metadata[key].reduce((a, r) => {
    a.total++; a[r.status]++; return a;
  }, { total: 0, match: 0, unresolved: 0, mismatch: 0 });
  report.counts.unresolved_metadata = report.metadata.counts.labels.unresolved + report.metadata.counts.designations.unresolved;
  report.numeric_subset_match = report.issues.length === 0 && numeric > 0 && exact === numeric;
  if (report.issues.length) report.status = 'failed';
  return report;
}

const md = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/[\r\n]/g, ' ');
export function renderObservationMarkdown(report) {
  const counts = report.counts ?? {};
  const lines = ['# Windows 观测与 Mac 数据子集诊断', '',
    `**完整验收未通过**；本报告 passed=false，状态 ${report.status}。`, '',
    `原文件 SHA-256：\`${report.source?.sha256 ?? '未确认'}\`。`,
    `数值观测子集匹配：**${report.numeric_subset_match ? '是' : '否'}**；逐位一致 ${counts.exact_ieee754 ?? 0} / ${counts.existing_mac_numbers ?? 0}。`,
    '“匹配”仅指原文件已解码普通数值与 Windows 成功返回数值逐格一致，不是完整格式兼容或 OPJU 可逆写入验证。', '',
    `未知位置 ${counts.unknown_cells ?? 0}；未求值引用 ${counts.pending_references ?? 0}；已解码空/缺失位置 ${counts.known_empty_or_missing ?? 0}；普通文本 ${counts.ordinary_text ?? 0}（含文本型空值 ${counts.empty_text ?? 0}）。各类均保留原状态，未用 Windows 观测补值。`, ''];
  lines.push(`另有 ${counts.stored_reference_results ?? 0} 个引用的保存结果从原 OPJU 独立读取，其中 ${counts.exact_stored_reference_results ?? 0} 个与 Windows 观测一致；原始引用保持不变。`, '');
  if (report.capture) lines.push(`Windows 采集状态 ${report.capture.status}，保留 ${report.capture.issue_count} 项采集问题；成功观测通道名为 numeric，实际模式 ${report.observed_channel.mode}，按每个返回值的实际类型核查。`, '');
  for (const key of ['labels', 'designations']) {
    const c = report.metadata?.counts?.[key];
    if (c) lines.push(`${key === 'labels' ? '列长名/单位/备注' : '列用途'}：${c.match} 项一致，${c.unresolved} 项未知，${c.mismatch} 项差异（共 ${c.total}）。`);
  }
  lines.push('', '## 诊断阻塞', '');
  for (const i of report.issues ?? []) lines.push(`- ${md(i.location)}：${md(i.message)}`);
  if (!(report.issues?.length)) lines.push('本次数值观测子集未发现阻塞；完整核对的所有限制仍保留。');
  lines.push('', '## 保留的限制', '');
  for (const limit of report.limits ?? []) lines.push(`- ${md(limit)}`);
  for (const [status, title] of [['unresolved', '未解析位置'], ['reference', '引用及其独立读取的保存结果'], ['missing', '已解码空或缺失位置'], ['text', '文本单元格（空字符串保留为双引号）']]) {
    lines.push('', `## ${title}`, '', '| 位置 | Mac 原状态/原文 | Windows 成功通道观测 |', '|---|---|---|');
    for (const r of report.cells ?? []) if (r.mac_status === status) lines.push(`| ${md(`[${r.book}]${r.sheet}!${r.column}[${r.row_1based}]`)} | ${md(status === 'text' ? JSON.stringify(r.mac_value) : r.stored_reference ? `${r.stored_reference}${r.stored_result ? ` → ${JSON.stringify(r.stored_result.value)}` : '（未恢复结果）'}` : r.mac_status)} | ${md(JSON.stringify(r.windows_observation))} |`);
  }
  lines.push('', '完整逐格证据、哈希、严格比较阻塞和标签对照见同名 JSON。', '');
  return lines.join('\n');
}

function atomic(path, text) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try { writeFileSync(temporary, text, { flag: 'wx' }); renameSync(temporary, path); }
  finally { rmSync(temporary, { force: true }); }
}
function main(args) {
  const options = new Map();
  for (let i = 0; i < args.length; i += 2) {
    if (!['--source', '--expected-sha256', '--origin-run', '--output'].includes(args[i]) || !args[i + 1] || options.has(args[i])) throw new Error(`Invalid argument ${args[i]}`);
    options.set(args[i], args[i + 1]);
  }
  if (options.size !== 4) throw new Error('Required: --source input.opju --expected-sha256 HASH --origin-run RUN --output DIRECTORY');
  const source = resolve(options.get('--source')), output = resolve(options.get('--output'));
  if (['numeric-channel-diagnostic.json', 'numeric-channel-diagnostic.md'].some((n) => join(output, n) === source)) throw new Error('Source cannot be a diagnostic output.');
  mkdirSync(output, { recursive: true });
  const publish = (report) => {
    atomic(join(output, 'numeric-channel-diagnostic.md'), renderObservationMarkdown(report));
    atomic(join(output, 'numeric-channel-diagnostic.json'), JSON.stringify(report, null, 2) + '\n');
  };
  const failure = (status, message) => ({ schema: 'originmac-observation-diagnostic/1', generated_utc: new Date().toISOString(),
    status, passed: false, numeric_subset_match: false, source: { path: source, expected_sha256: options.get('--expected-sha256') },
    issues: [{ category: status, location: 'project', message }], limits: [], counts: {}, cells: [] });
  try {
    // Invalidate an earlier subset match before any source/reference read can fail.
    publish(failure('running', 'New diagnostic started; previous subset matches are invalid for this run.'));
    const expected = options.get('--expected-sha256').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(expected)) throw new Error('Expected source SHA-256 must contain exactly 64 hexadecimal digits.');
    const bytes = readFileSync(source);
    if (digest(bytes) !== expected) throw new Error('Source SHA-256 does not match the explicitly designated file.');
    const mac = buildMacManifest(bytes, source), originRun = resolve(options.get('--origin-run'));
    const origin = readOriginRun(originRun), report = buildObservationDiagnostic(mac, origin);
    if (digest(readFileSync(source)) !== expected) throw new Error('Source changed while the diagnostic was running.');
    report.windows_run = originRun;
    publish(report);
    console.log(JSON.stringify({ status: report.status, passed: false, numeric_subset_match: report.numeric_subset_match, counts: report.counts, output }, null, 2));
    process.exitCode = report.numeric_subset_match ? 0 : 2;
  } catch (error) {
    publish(failure('failed', error instanceof Error ? error.message : String(error)));
    throw error;
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
}
