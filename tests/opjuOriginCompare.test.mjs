import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compareWithOrigin, buildMacManifest, renderComparisonMarkdown, readOriginRun } from '../scripts/opju-origin-compare.mjs';

const hash = 'a'.repeat(64);
const hex = (n) => { const b = Buffer.alloc(8); b.writeDoubleLE(n); return b.toString('hex'); };
const atom = (n) => ({ kind: 'number', decimal: n.toPrecision(17), ieee754_le: hex(n) });
function pair() {
  const source = { rawDatasetName: 'Book_A', unresolvedRanges: [], pendingReferences: [], warnings: [] };
  const column = { index_1based: 1, original_index_1based: 1, name: 'A', long_name: 'Time', units: 'min', comments: '', designation: 3,
    rows_reported: 2, source, cells: [{ row_1based: 1, status: 'number', stored_value: 0.1, ieee754_le: hex(0.1) }, { row_1based: 2, status: 'missing', stored_value: null }] };
  const mac = { schema: 'originmac-data-manifest/1', source: { sha256: hash, bytes: 42 }, parser: { sha256: hash },
    counts: { workbooks: 1, worksheets: 1, columns: 1, cells: 2, numeric: 1, text: 0, missing: 1, unresolved: 0, references: 0, unresolved_metadata: 0 },
    workbooks: [{ name: 'Book', long_name: 'Experiment', sheets: [{ index_1based: 1, name: 'Sheet1', column_count: 1, columns: [column] }] }] };
  const channels = Object.fromEntries(['variant', 'numeric', 'text'].map((key) => [key, { status: 'ok', count: 2 }]));
  const origin = { manifest: { schema: 'origin-reference/1', status: 'extracted', issues: [],
    source: { sha256: hash, local_copy_sha256: hash, source_after_sha256: hash, bytes: 42, readonly_load: true },
    environment: { origin_version: 10.150132, progid: 'Origin.Application' }, finished_utc: '2026-12-05T00:00:00Z',
    cleanup: { owned_origin_closed: true },
    outputs: Object.fromEntries(['inventory.json','cells.jsonl','cells.tsv'].map((name)=>[name,{sha256:hash,bytes:42}])),
    counts: { workbooks: 1, worksheets: 1, columns: 1, cells: 2 },
    coverage: { all_worksheet_pages_enumerated: true, all_layers_enumerated: true, pagebases_worksheet_names_match: true, visibility_filter_applied: false } },
    inventory: { workbooks: [{ index_1based: 1, name: 'Book', long_name: 'Experiment', sheet_count: 1,
      sheets: [{ index_1based: 1, name: 'Sheet1', column_count: 1, columns: [{ ...column, cells: undefined, source: undefined, channels }] }] }] },
    cells: [{ book_index_1based: 1, sheet_index_1based: 1, column_index_1based: 1, row_1based: 1, book: 'Book', sheet: 'Sheet1', column: 'A',
      classification: 'number', variant: atom(0.1), numeric: atom(0.1), text: { kind: 'text', value: '0.1' } },
    { book_index_1based: 1, sheet_index_1based: 1, column_index_1based: 1, row_1based: 2, book: 'Book', sheet: 'Sheet1', column: 'A',
      classification: 'missing_as_returned_by_origin', variant: { kind: 'origin_missing_sentinel' }, numeric: { kind: 'origin_missing_sentinel' }, text: { kind: 'text', value: '' } }],
    integrity: { verified: true } };
  return { mac, origin, column };
}
const categories = (report) => report.issues.map((issue) => issue.category);
function writeReferenceRun(t, origin) {
  const directory = mkdtempSync(join(tmpdir(),'origin-reference-test-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const buffers = { 'inventory.json':Buffer.from(JSON.stringify(origin.inventory)),
    'cells.jsonl':Buffer.from(origin.cells.map((cell)=>JSON.stringify(cell)).join('\n')+'\n'),
    'cells.tsv':Buffer.from('test-only TSV; JSONL is authoritative\n') };
  origin.manifest.outputs={};
  for(const [name,bytes] of Object.entries(buffers)) {
    writeFileSync(join(directory,name),bytes);
    origin.manifest.outputs[name]={sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length};
  }
  writeFileSync(join(directory,'manifest.json'),JSON.stringify(origin.manifest));
  return directory;
}
function attachedPair() {
  const result=pair(),manifest=result.origin.manifest;
  manifest.environment={origin_version:10.150132,runtime:'PyOrigin',session_mode:'attached_active_origin',progid:null};
  manifest.source={sha256:hash,source_after_sha256:hash,bytes:42,readonly_load:false,session_readonly:true,
    path:'\\\\Mac\\Home\\科研\\醇解动力学.opju',
    active_project_path_before:'\\\\Mac\\Home\\科研\\醇解动力学.opju',
    active_project_path_after:'\\\\Mac\\Home\\科研\\醇解动力学.opju',
    session_modified_before:false,session_modified_after:false,local_copy_sha256:null};
  manifest.cleanup={owned_origin_closed:false,user_origin_left_open:true};
  // Synthetic complete-coverage fixture. The current real in-app collector
  // explicitly records false and therefore must never achieve a full pass.
  manifest.coverage.physical_storage_complete=true;
  return result;
}

test('matching independent data scope passes exact IEEE754 and explicit missing observations', () => {
  const { mac, origin } = pair(), report = compareWithOrigin(mac, origin);
  assert.equal(report.passed, true); assert.equal(report.counts.exact_numbers, 1); assert.equal(report.counts.missing_matches, 1);
  assert.ok(report.not_verified.includes('Complete reversible OPJU writing'));
});
test('attached PyOrigin reference requires exact active-project identity without pretending a new instance', (t) => {
  const {mac,origin}=attachedPair();
  origin.manifest.source.active_project_path_after='//MAC/HOME/科研/醇解动力学.opju';
  const directory=writeReferenceRun(t,origin),report=compareWithOrigin(mac,readOriginRun(directory));
  assert.equal(report.passed,true);assert.equal(report.reference_mode,'attached_active_origin');
  assert.equal(origin.manifest.source.readonly_load,false);
  assert.equal(origin.manifest.cleanup.owned_origin_closed,false);
});
test('attached dirty, switched, relative, unproven or misrepresented sessions never pass', () => {
  for(const mutate of [
    (m)=>{m.source.session_modified_before=true;},
    (m)=>{m.source.session_modified_after=true;},
    (m)=>{delete m.source.session_modified_before;},
    (m)=>{m.source.active_project_path_after='\\\\Mac\\Home\\其他文件夹\\醇解动力学.opju';},
    (m)=>{m.source.active_project_path_before='醇解动力学.opju';},
    (m)=>{m.source.path='\\科研\\醇解动力学.opju';},
    (m)=>{m.source.source_after_sha256='b'.repeat(64);},
    (m)=>{m.source.session_readonly=false;},
    (m)=>{m.source.readonly_load=true;},
    (m)=>{m.source.local_copy_sha256=hash;},
    (m)=>{m.environment.progid='Origin.Application';},
    (m)=>{m.environment.runtime='unknown';},
    (m)=>{m.cleanup.owned_origin_closed=true;},
    (m)=>{m.cleanup.user_origin_left_open=false;},
  ]) {
    const {mac,origin}=attachedPair();mutate(origin.manifest);
    assert.equal(compareWithOrigin(mac,origin).passed,false);
  }
});
test('attached mode does not relax integrity, coverage, unknown or raw-reference gates', () => {
  for(const mutate of [
    ({origin})=>{origin.integrity.verified=false;},
    ({origin})=>{origin.manifest.coverage.all_layers_enumerated=false;},
    ({column})=>{column.cells[0]={row_1based:1,status:'unresolved',stored_value:null};},
    ({origin})=>{origin.cells[0].text={kind:'text',value:'cell://Parameters.Slope.Value'};},
  ]) {
    const result=attachedPair();mutate(result);
    assert.equal(compareWithOrigin(result.mac,result.origin).passed,false);
  }
});
test('attached active-range-only extraction never passes even when every observed cell matches', () => {
  for (const complete of [false, undefined]) {
    const {mac,origin}=attachedPair();
    origin.manifest.coverage.physical_storage_complete=complete;
    origin.manifest.coverage.row_policy='GetUpperBound()+1 active/display range; outside bounds not verified';
    const report=compareWithOrigin(mac,origin);
    assert.equal(report.passed,false);assert.equal(report.counts.exact_numbers,1);
    assert.ok(categories(report).includes('reference_coverage'));
    assert.ok(report.not_verified.includes('Stored worksheet rows outside Origin active/display ranges'));
    assert.match(renderComparisonMarkdown(mac,report),/Stored worksheet rows outside Origin active\/display ranges/);
  }
});
test('empty active ranges are valid zero-length channels without proving physical coverage', () => {
  const {mac,origin,column}=attachedPair();
  column.rows_reported=0;column.cells=[];
  const remote=origin.inventory.workbooks[0].sheets[0].columns[0];
  remote.rows_reported=0;
  remote.channels=Object.fromEntries(['variant','numeric','text'].map((name)=>[name,{status:'empty_active_range',count:0}]));
  origin.cells=[];origin.manifest.counts.cells=0;
  origin.manifest.coverage.physical_storage_complete=false;
  const report=compareWithOrigin(mac,origin);
  assert.equal(report.passed,false);assert.ok(categories(report).includes('reference_coverage'));
  assert.equal(categories(report).includes('reference_channel'),false);
  for (const status of ['empty_active_range','empty_column']) {
    const nonempty=attachedPair();
    nonempty.origin.inventory.workbooks[0].sheets[0].columns[0].channels.numeric.status=status;
    assert.ok(categories(compareWithOrigin(nonempty.mac,nonempty.origin)).includes('reference_channel'));
  }
});
test('a missing Origin row cannot pass even when surviving numbers match', () => {
  const { mac, origin } = pair(); origin.cells.pop();
  const report = compareWithOrigin(mac, origin);
  assert.equal(report.passed, false); assert.ok(categories(report).includes('missing_reference_row'));
});
test('missing columns and hidden/embedded worksheets cannot be silently excluded', () => {
  const { mac, origin } = pair(); origin.inventory.workbooks[0].sheets[0].columns = []; origin.inventory.workbooks[0].sheets[0].column_count = 0;
  origin.cells = []; origin.manifest.counts.columns = 0; origin.manifest.counts.cells = 0;
  assert.ok(categories(compareWithOrigin(mac, origin)).includes('missing_reference_column'));
  const second = pair(); second.mac.workbooks.push({ name: 'Table1', long_name: 'Table1', sheets: [] });
  assert.ok(categories(compareWithOrigin(second.mac, second.origin)).includes('missing_reference_workbook'));
});
test('unknown null is not accepted as a real missing value', () => {
  const { mac, origin, column } = pair(); column.cells[1] = { row_1based: 2, status: 'unresolved', stored_value: null, evidence: [{ rawBytesHex: '64' }] };
  const report = compareWithOrigin(mac, origin);
  assert.equal(report.passed, false); assert.ok(categories(report).includes('unresolved_mac_value'));
});
test('matching raw cell reference does not certify its unevaluated result', () => {
  const { mac, origin, column } = pair(); column.cells[0] = { row_1based: 1, status: 'reference', stored_value: 'cell://Parameters.Slope.Value' };
  origin.cells[0].text = { kind: 'text', value: 'cell://Parameters.Slope.Value' };
  const report = compareWithOrigin(mac, origin);
  assert.equal(report.passed, false); assert.equal(report.counts.raw_reference_matches, 1);
  assert.ok(categories(report).includes('unevaluated_mac_reference'));
});

test('saved reference results require raw identity, source precision and independent Origin agreement',()=>{
  function referencePair(kind='number') {
    const input=pair(),{column,origin}=input;
    const result={status:'stored-result',kind,value:kind==='number'?0.1:'独立结果',rawText:kind==='number'?'0.10000000000000001':'?$OP:A=2',
      treePath:'Parameters.Slope.Value',operationUID:7,resultUID:8,reportBook:'Book',reportSheet:'Sheet1',operationOffset:1,operationEnd:10,cacheOffset:20,cacheEnd:40,
      ...(kind==='text'?{translatedText:'独立结果'}:{})};
    column.cells[0]={row_1based:1,status:'reference',stored_value:'cell://Parameters.Slope.Value',evaluation_status:'stored-result',
      evaluated_value:result.value,stored_result:result,...(kind==='number'?{evaluated_ieee754_le:hex(0.1)}:{})};
    origin.cells[0].text={kind:'text',value:column.cells[0].stored_value};origin.cells[0].classification='linked_cell';
    if(kind==='text')origin.cells[0].variant=origin.cells[0].numeric={kind:'text',value:result.value};
    return input;
  }
  for(const kind of ['number','text']){const {mac,origin}=referencePair(kind);assert.equal(compareWithOrigin(mac,origin).passed,true);}
  for(const [kind,mutate] of [
    ['number',({column})=>{column.cells[0].stored_result.rawText='0.2';}],
    ['number',({column})=>{column.cells[0].stored_result.rawText=' 0.1 ';}],
    ['number',({column})=>{column.cells[0].stored_result.treePath='Other.Value';}],
    ['number',({column})=>{column.cells[0].stored_result.cacheEnd=43;}],
    ['number',({column})=>{delete column.cells[0].evaluated_ieee754_le;}],
    ['number',({origin})=>{origin.cells[0].text.value='cell://Other.Value';}],
    ['number',({origin})=>{origin.cells[0].variant=atom(0.2);}],
    ['text',({column})=>{column.cells[0].stored_result.translatedText='different';}],
    ['text',({origin})=>{origin.cells[0].numeric={kind:'text',value:'different'};}],
  ]){const input=referencePair(kind);mutate(input);assert.equal(compareWithOrigin(input.mac,input.origin).passed,false,mutate.toString());}
});
test('Origin references cannot be certified as ordinary Mac numbers after dropping raw identity', () => {
  for (const reference of ['cell://Parameters.Slope.Value', 'embedding:FitLine']) {
    const { mac, origin } = pair();
    origin.cells[0].text = { kind: 'text', value: reference };
    origin.cells[0].classification = reference.startsWith('cell://') ? 'linked_cell' : 'embedded_reference';
    const report = compareWithOrigin(mac, origin);
    assert.equal(report.passed, false); assert.ok(categories(report).includes('unrepresented_reference'));
  }
});
test('numeric comparison requires available and consistent Origin VARIANT evidence', () => {
  for (const variant of [
    { kind: 'text', value: '0.1' }, { kind: 'unavailable', reason: 'failed' },
    { kind: 'number', decimal: '8', clr_type: 'System.Int32' },
    { kind: 'number', decimal: '0.1', clr_type: 'System.Double' },
  ]) {
    const { mac, origin } = pair(); origin.cells[0].variant = variant;
    assert.equal(compareWithOrigin(mac, origin).passed, false);
  }
});
test('source, completion, channels and duplicate cells are independent gates', () => {
  for (const mutate of [
    (o) => { o.manifest.source.local_copy_sha256 = 'b'.repeat(64); },
    (o) => { o.manifest.status = 'extracted_with_issues'; },
    (o) => { o.inventory.workbooks[0].sheets[0].columns[0].channels.numeric.status = 'shape_mismatch'; },
    (o) => { o.cells[1] = structuredClone(o.cells[0]); },
    (o) => { o.manifest.coverage.visibility_filter_applied = true; },
    (o) => { o.manifest.source.readonly_load = false; },
    (o) => { o.manifest.environment.progid = 'Origin.ApplicationSI'; },
    (o) => { o.manifest.cleanup.owned_origin_closed = false; },
    (o) => { delete o.integrity; },
  ]) {
    const { mac, origin } = pair(); mutate(origin); assert.equal(compareWithOrigin(mac, origin).passed, false);
  }
});
test('reference reader hashes the exact bytes before parsing and rejects changed or truncated data', (t) => {
  const {mac,origin}=pair(),directory=writeReferenceRun(t,origin);
  const checked=readOriginRun(directory);
  assert.equal(checked.integrity.verified,true);assert.equal(compareWithOrigin(mac,checked).passed,true);
  const path=join(directory,'cells.jsonl'),original=readFileSync(path);
  writeFileSync(path,Buffer.concat([original,Buffer.from(' ')]));
  assert.throws(()=>readOriginRun(directory),/integrity mismatch/);
  writeFileSync(path,original.subarray(0,original.length-5));
  assert.throws(()=>readOriginRun(directory),/integrity mismatch/);
});
test('reference hashes are required for every core output and unsafe names/symlinks are rejected', (t) => {
  for(const mode of ['missing-hash','traversal','absolute','symlink']) {
    const {origin}=pair(),directory=writeReferenceRun(t,origin);
    if(mode==='missing-hash')delete origin.manifest.outputs['cells.tsv'];
    if(mode==='traversal')origin.manifest.outputs['../cells.jsonl']={sha256:hash,bytes:1};
    if(mode==='absolute')origin.manifest.outputs['/tmp/cells.jsonl']={sha256:hash,bytes:1};
    if(mode==='symlink') {
      const target=join(directory,'real-tsv');writeFileSync(target,readFileSync(join(directory,'cells.tsv')));
      rmSync(join(directory,'cells.tsv'));symlinkSync(target,join(directory,'cells.tsv'));
    }
    writeFileSync(join(directory,'manifest.json'),JSON.stringify(origin.manifest));
    assert.throws(()=>readOriginRun(directory),/hash missing|not allowed|regular file/);
  }
});
test('an exported report-tree reference must be covered by its matching file digest', (t) => {
  const {origin}=pair();
  origin.inventory.workbooks[0].sheets[0].report_tree={status:'exported',file:'report_B1_S1.xml',sha256:hash};
  const directory=writeReferenceRun(t,origin);
  assert.throws(()=>readOriginRun(directory),/report tree.*digest/);
});
test('new CLI source hash/read/parse failures invalidate previous JSON and Markdown passes', (t) => {
  const directory=mkdtempSync(join(tmpdir(),'origin-cli-failure-test-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const source=join(directory,'input.opju');
  for(const failure of ['hash','missing','parse']) {
    writeFileSync(join(directory,'comparison.json'),JSON.stringify({passed:true,status:'passed_for_declared_data_scope'}));
    writeFileSync(join(directory,'comparison.md'),'Previously PASSED');
    if(failure==='missing')rmSync(source,{force:true});
    else writeFileSync(source,failure==='parse'?'not an OPJU':'CPYUA 4.3683 132\n');
    const expectedSource=failure==='missing'?null:readFileSync(source);
    const result=spawnSync(process.execPath,['--import','./scripts/opju-loader.mjs','scripts/opju-origin-compare.mjs',
      '--source',source,'--output',directory,'--expected-sha256','b'.repeat(64)],
    {cwd:fileURLToPath(new URL('..',import.meta.url)),encoding:'utf8'});
    assert.equal(result.status,1,result.stderr);
    const report=JSON.parse(readFileSync(join(directory,'comparison.json'),'utf8'));
    assert.equal(report.passed,false);assert.equal(report.status,'failed');
    assert.ok(readFileSync(join(directory,'comparison.md'),'utf8').includes('前次核对结果已失效'));
    if(expectedSource)assert.deepEqual(readFileSync(source),expectedSource);
  }
});
test('numeric tolerance must be explicitly requested; +0 and -0 differ under exact policy', () => {
  const { mac, origin, column } = pair(); column.cells[0].stored_value = 0.10000000000001; column.cells[0].ieee754_le = hex(column.cells[0].stored_value);
  assert.equal(compareWithOrigin(mac, origin).passed, false);
  const tolerant = compareWithOrigin(mac, origin, { absoluteTolerance: 1e-12 });
  assert.equal(tolerant.passed, true); assert.equal(tolerant.counts.tolerance_numbers, 1);
  column.cells[0].stored_value = -0; column.cells[0].ieee754_le = hex(-0);
  origin.cells[0].numeric = atom(0); origin.cells[0].variant = atom(0);
  assert.equal(compareWithOrigin(mac, origin).passed, false);
  origin.cells[0].numeric = atom(-0); origin.cells[0].variant = atom(-0);
  assert.equal(compareWithOrigin(JSON.parse(JSON.stringify(mac)), origin).passed, true);
});
test('unknown metadata and undisambiguated blank values prevent a full declared-scope pass', () => {
  const { mac, origin, column } = pair(); column.source.unresolvedMetadata = ['units']; column.source.rawLabelText = '\0\n';
  assert.ok(categories(compareWithOrigin(mac, origin)).includes('unresolved_mac_metadata'));
  delete column.source.unresolvedMetadata;
  origin.cells[1].variant = { kind: 'com_empty' };
  assert.ok(categories(compareWithOrigin(mac, origin)).includes('missing_semantics_unconfirmed'));
});
test('manifest creation never invents data; absence of Origin evidence stays incomplete', () => {
  const mac = buildMacManifest(Buffer.from('CPYUA 4.3683 132\n'), 'empty.opju', hash);
  assert.deepEqual(mac.workbooks, []); assert.equal(mac.counts.cells, 0);
  const report = compareWithOrigin(mac, null);
  assert.equal(report.passed, false); assert.ok(renderComparisonMarkdown(mac, report).includes('未通过 / 尚未完成'));
});
