import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { buildObservationDiagnostic, renderObservationMarkdown } from '../scripts/opju-observation-diagnostic.mjs';
import { readOriginRun } from '../scripts/opju-origin-compare.mjs';

const hash = 'a'.repeat(64);
const hex = (value) => { const bytes = Buffer.alloc(8); bytes.writeDoubleLE(value); return bytes.toString('hex'); };
const atom = (value) => ({ kind: 'number', decimal: value.toPrecision(17), ieee754_le: hex(value) });
function pair() {
  const source = { rawDatasetName: 'Book_A', unresolvedMetadata: ['units'], rawLabelText: '\r\n\0\n',
    unresolvedRanges: [{ startRow: 2, rowCount: 1 }], pendingReferences: [{ rowIndex: 1, reference: 'cell://Parameters.Slope.Value' }], warnings: [] };
  const cells = [
    { row_1based: 1, status: 'number', stored_value: 0.1, ieee754_le: hex(0.1) },
    { row_1based: 2, status: 'reference', stored_value: 'cell://Parameters.Slope.Value', evaluation_status: 'not_decoded' },
    { row_1based: 3, status: 'unresolved', stored_value: null, evidence: [{ rawBytesHex: '64' }] },
    { row_1based: 4, status: 'missing', stored_value: null },
  ];
  const column = { index_1based: 1, original_index_1based: 1, name: 'A', long_name: 'Value', units: '', comments: '', designation: 0,
    rows_reported: 4, source, cells };
  const mac = { schema: 'originmac-data-manifest/1', source: { sha256: hash, bytes: 42 }, parser: { sha256: hash },
    counts: { workbooks: 1, worksheets: 1, columns: 1, cells: 4, numeric: 1, text: 0, missing: 1, unresolved: 1, references: 1, unresolved_metadata: 1 },
    workbooks: [{ name: 'Book', long_name: 'Experiment', sheets: [{ index_1based: 1, name: 'Sheet1', column_count: 1, columns: [column] }] }] };
  const channels = { numeric: { status: 'ok', count: 4, rank: 1, shape_returned: 'one_outer_column', bounds: [{ lower: 0, upper: 3 }] },
    variant: { status: 'error', count: 0 }, text: { status: 'error', count: 0 } };
  const origin = { manifest: { schema: 'origin-reference/1', status: 'extracted_with_issues',
    issues: ['variant', 'text'].map((ch) => ({ scope: `[Book]Sheet1!1/${ch}`, kind: 'getdata_failed', message: 'No vector' })),
    source: { path: '\\\\Mac\\Home\\sample.opju', active_project_path_before: '\\\\Mac\\Home\\sample.opju', active_project_path_after: '\\\\Mac\\Home\\sample.opju',
      sha256: hash, source_after_sha256: hash, bytes: 42, readonly_load: false, session_readonly: true,
      session_modified_before: false, session_modified_after: false, local_copy_sha256: null },
    environment: { origin_version: 10.150132, runtime: 'PyOrigin', session_mode: 'attached_active_origin', progid: null, data_modes: { numeric: 1 } },
    cleanup: { owned_origin_closed: false, user_origin_left_open: true }, finished_utc: '2026-12-05T00:00:00Z',
    outputs: Object.fromEntries(['inventory.json', 'cells.jsonl', 'cells.tsv'].map((name) => [name, { sha256: hash, bytes: 42 }])),
    counts: { workbooks: 1, worksheets: 1, columns: 1, cells: 4 }, coverage: { all_worksheet_pages_enumerated: true,
      all_layers_enumerated: true, pagebases_worksheet_names_match: true, visibility_filter_applied: false, physical_storage_complete: false } },
    inventory: { workbooks: [{ index_1based: 1, name: 'Book', long_name: 'Experiment', sheet_count: 1,
      sheets: [{ index_1based: 1, name: 'Sheet1', column_count: 1, columns: [{ ...column, cells: undefined, source: undefined, channels }] }] }] },
    cells: [atom(0.1), atom(3), { kind: 'text', value: 'not filled' }, { kind: 'nan', decimal: 'nan' }].map((numeric, i) => ({
      book_index_1based: 1, sheet_index_1based: 1, column_index_1based: 1, row_1based: i + 1, book: 'Book', sheet: 'Sheet1', column: 'A',
      classification: 'unresolved', numeric, variant: { kind: 'unavailable' }, text: { kind: 'unavailable' },
    })), integrity: { verified: true } };
  return { mac, origin, column, remoteColumn: origin.inventory.workbooks[0].sheets[0].columns[0] };
}

test('mixed mode-1 observations can match only ordinary numeric cells while full pass remains false', () => {
  const { mac, origin } = pair(), before = JSON.stringify(mac), report = buildObservationDiagnostic(mac, origin);
  assert.equal(report.passed, false); assert.equal(report.status, 'partial_observation_only');
  assert.equal(report.strict_comparison.passed, false); assert.equal(report.numeric_subset_match, true);
  assert.equal(report.counts.exact_ieee754, 1); assert.equal(report.counts.pending_references, 1);
  assert.equal(report.cells[1].stored_reference, 'cell://Parameters.Slope.Value');
  assert.equal(report.cells[1].mac_value, 'cell://Parameters.Slope.Value');
  assert.equal(report.cells[1].numeric_exact_ieee754, null); assert.equal(report.cells[2].mac_value, null);
  assert.equal(report.cells[3].mac_status, 'missing'); assert.equal(JSON.stringify(mac), before);
  assert.deepEqual(report.metadata.counts.labels, { total: 3, match: 2, unresolved: 1, mismatch: 0 });
  assert.match(renderObservationMarkdown(report), /完整验收未通过/);
});

test('saved results are separately counted and damaged provenance cannot produce a subset match',()=>{
  const input=pair(),cell=input.column.cells[1];
  cell.evaluation_status='stored-result';cell.evaluated_value=3;cell.evaluated_ieee754_le=hex(3);
  cell.stored_result={status:'stored-result',kind:'number',value:3,rawText:'3',treePath:'Parameters.Slope.Value',
    reportBook:'Book',reportSheet:'Sheet1',operationUID:9,resultUID:8,operationOffset:1,operationEnd:10,cacheOffset:20,cacheEnd:40};
  const report=buildObservationDiagnostic(input.mac,input.origin);
  assert.equal(report.numeric_subset_match,true);assert.equal(report.passed,false);
  assert.equal(report.counts.stored_reference_results,1);assert.equal(report.counts.exact_stored_reference_results,1);
  assert.equal(report.counts.pending_references,0);
  for(const mutate of [
    c=>{c.stored_result.rawText=' 3 ';},c=>{c.stored_result.treePath='Other.Value';},
    c=>{c.stored_result.cacheEnd=43;},c=>{c.evaluated_value=4;},c=>{c.evaluated_ieee754_le=hex(4);},
  ]){const bad=structuredClone(input);mutate(bad.column.cells[1]);assert.equal(buildObservationDiagnostic(bad.mac,bad.origin).numeric_subset_match,false);}
});

test('source/session/integrity/identity/count/shape failures block the numeric subset', () => {
  const mutations = [
    ({ origin }) => { origin.manifest.source.sha256 = 'b'.repeat(64); },
    ({ origin }) => { origin.manifest.source.session_modified_after = true; },
    ({ origin }) => { origin.manifest.source.active_project_path_after = '\\\\Mac\\Home\\other.opju'; },
    ({ origin }) => { origin.integrity.verified = false; },
    ({ origin }) => { origin.cells.push(structuredClone(origin.cells[0])); origin.manifest.counts.cells++; },
    ({ origin }) => { origin.cells.pop(); origin.manifest.counts.cells--; },
    ({ column }) => { column.original_index_1based = 2; },
    ({ remoteColumn }) => { remoteColumn.channels.numeric.count = 3; },
    ({ remoteColumn }) => { delete remoteColumn.channels.numeric.shape_returned; },
    ({ origin }) => { delete origin.manifest.environment.data_modes; },
    ({ remoteColumn }) => { remoteColumn.channels.numeric.bounds[0].lower = 1; },
    ({ origin }) => { origin.manifest.coverage.pagebases_worksheet_names_match = false; },
    ({ origin }) => { origin.manifest.issues.push({ scope: 'Book', kind: 'metadata_unavailable' }); },
    ({ origin }) => { origin.manifest.issues[0].scope = '[Other]Sheet1!1/variant'; },
  ];
  for (const mutate of mutations) {
    const input = pair(); mutate(input); const report = buildObservationDiagnostic(input.mac, input.origin);
    assert.equal(report.passed, false); assert.equal(report.numeric_subset_match, false, mutate.toString());
    assert.equal(report.status, 'failed'); assert.ok(report.issues.length);
  }
});

test('numeric atoms require finite consistent bits/decimal and cannot hide reference or unknown evidence', () => {
  const mutations = [
    ({ origin }) => { origin.cells[0].numeric = { kind: 'text', value: '0.1' }; },
    ({ origin }) => { origin.cells[0].numeric = { kind: 'number', decimal: 'NaN', ieee754_le: hex(NaN) }; },
    ({ origin }) => { origin.cells[0].numeric.decimal = '0.2'; },
    ({ origin }) => { origin.cells[0].numeric = atom(0.2); },
    ({ origin }) => { delete origin.cells[0].numeric.ieee754_le; },
    ({ origin }) => { origin.cells[0].text = { kind: 'text', value: 'cell://Parameters.Slope.Value' }; },
    ({ column }) => { column.source.pendingReferences.push({ rowIndex: 0, reference: 'cell://a' }); },
    ({ column }) => { column.source.unresolvedRanges.push({ startRow: 0, rowCount: 1 }); },
  ];
  for (const mutate of mutations) {
    const input = pair(); mutate(input); const report = buildObservationDiagnostic(input.mac, input.origin);
    assert.equal(report.numeric_subset_match, false, mutate.toString());
    assert.equal(report.counts.numeric_mismatches, 1);
  }
  const input = pair(); input.column.cells[0].stored_value = -0; input.column.cells[0].ieee754_le = hex(-0);
  input.origin.cells[0].numeric = { kind: 'number', decimal: '0', ieee754_le: hex(-0) };
  assert.equal(buildObservationDiagnostic(input.mac, input.origin).numeric_subset_match, true);
  input.origin.cells[0].numeric.ieee754_le = hex(0);
  assert.equal(buildObservationDiagnostic(input.mac, input.origin).numeric_subset_match, false);
});

test('hashed reference files are consumed before partial diagnosis and modified bytes are rejected', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'opju-observation-reference-')); t.after(() => rmSync(directory, { recursive: true, force: true }));
  const { mac, origin } = pair(); origin.manifest.outputs = {};
  for (const [name, text] of Object.entries({ 'inventory.json': JSON.stringify(origin.inventory),
    'cells.jsonl': origin.cells.map((r) => JSON.stringify(r)).join('\n') + '\n', 'cells.tsv': 'reference test\n' })) {
    const bytes = Buffer.from(text); writeFileSync(join(directory, name), bytes);
    origin.manifest.outputs[name] = { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
  }
  writeFileSync(join(directory, 'manifest.json'), JSON.stringify(origin.manifest));
  assert.equal(buildObservationDiagnostic(mac, readOriginRun(directory)).numeric_subset_match, true);
  writeFileSync(join(directory, 'cells.jsonl'), '{}\n');
  assert.throws(() => readOriginRun(directory), /integrity mismatch/);
});

test('CLI invalidates an older subset match before rejecting another source hash', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'opju-observation-stale-')); t.after(() => rmSync(directory, { recursive: true, force: true }));
  const source = join(directory, 'different.opju'); writeFileSync(source, 'CPYUA 4.3683 132\n');
  const reportPath = join(directory, 'numeric-channel-diagnostic.json');
  writeFileSync(reportPath, JSON.stringify({ passed: false, numeric_subset_match: true, stale: true }));
  const cwd = fileURLToPath(new URL('../', import.meta.url));
  const result = spawnSync(process.execPath, ['--import', './scripts/opju-loader.mjs', 'scripts/opju-observation-diagnostic.mjs',
    '--source', source, '--expected-sha256', hash, '--origin-run', join(directory, 'absent-run'), '--output', directory], { cwd, encoding: 'utf8' });
  assert.equal(result.status, 1);
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  assert.equal(report.status, 'failed'); assert.equal(report.numeric_subset_match, false); assert.equal(report.passed, false);
  assert.equal(report.stale, undefined); assert.match(report.issues[0].message, /SHA-256/);
});
