import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeIndexedStringDataset } from '../src/core/opjuIndexedStrings.ts';
import { decompressLz4Block, recoverOpjuDatasets, parseOpjuArrayBuffer } from '../src/core/opjuParser.ts';

import { validateOriginProject } from '../src/core/projectValidation.ts';
import { buildEmptyOriginProject } from '../src/templates/scientificTemplates.ts';

const privateFixture = process.env.ORIGINMAC_GLYCOLYSIS_FIXTURE ?? process.env.ORIGIN_OPJU_TEST_FILE;
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const varint = (n) => { const b = []; do { const part = n % 128; n = Math.floor(n / 128); b.push(part | (n ? 128 : 0)); } while (n); return Buffer.from(b); };
const literalLz4 = (raw) => {
  const head = [Math.min(raw.length, 15) << 4];
  if (raw.length >= 15) { let n = raw.length - 15; while (n >= 255) { head.push(255); n -= 255; } head.push(n); }
  return Buffer.concat([Buffer.from(head), raw]);
};
function fixture(options = {}) {
  const values = options.values ?? ['绘图', 'cell://[Book3]FitLinear1!Notes.Equation', '斜率'];
  // Deliberately reverse pool order: mapping must come from byte indices.
  const poolValues = options.poolValues ?? [...new Set(values)].reverse();
  const starts = new Map(); let cursor = 1;
  const texts = poolValues.map((s) => { starts.set(s, cursor); const b = Buffer.from(s + '\0'); cursor += b.length; return b; });
  const heap = Buffer.concat(texts), poolHeader = Buffer.from('77111111020001000400000008000000', 'hex');
  const pool = Buffer.concat([poolHeader, u32(heap.length), u32(options.poolCount ?? poolValues.length), heap, u32(options.footer ?? 0)]);
  const referenceRows = options.referenceRows ?? values.flatMap((v, i) => v.startsWith('cell://') ? [i] : []);
  const references = Buffer.concat([u32(0), u32(referenceRows.length), ...referenceRows.map((row) =>
    Buffer.concat([u32(16), u32(0x1902), u32(row), u32(0xfffffc19), u32(1875), u32(0)])), u32(0)]);
  const property = (name, raw) => {
    const compressed = literalLz4(raw);
    return Buffer.concat([varint(name.length * 2 - 1), Buffer.from(name), Buffer.from([5, 1]),
      varint(compressed.length + 4), Buffer.from([0]), u32(raw.length), compressed]);
  };
  const entries = Buffer.concat([Buffer.from([1]), property('_Storage_Cell_Ref_Data_', references),
    property('_MSER_STRINGS_PSET', pool), ...(options.duplicate ? [property('_MSER_STRINGS_PSET', pool)] : []), Buffer.from([0])]);
  const indices = options.indices ?? values.map((s) => starts.get(s));
  const packet = Buffer.concat([Buffer.from([4]), varint(values.length), Buffer.from([255, 255]),
    varint(values.length), Buffer.from([1]), varint(2 * values.length - 1), ...indices.map(varint), Buffer.from([0xce, 0xfa])]);
  const prefix = Buffer.alloc(5), bytes = Buffer.concat([prefix, packet, varint(entries.length), entries, Buffer.from([10])]);
  return { bytes, values, record: { dataOffset: prefix.length, dataEnd: prefix.length + packet.length,
    dataType: 0x4121, capacity: values.length, firstRow: 0, lastRow: values.length } };
}
const decode = (f) => decodeIndexedStringDataset(f.bytes, f.record, decompressLz4Block);
function sourceProject(f) {
  const project=buildEmptyOriginProject(), column=project.workbooks[0].sheets[0].columns[0];
  const {values,referenceRows,...indexedStringStorage}=decode(f);
  column.values=values;column.unresolvedRows=[];
  column.opjuSource={rawDatasetName:'Book_A',recordOffset:0,dataOffset:f.record.dataOffset,dataEnd:f.record.dataEnd,
    dataTypeCode:f.record.dataType,firstRow:f.record.firstRow,lastRow:f.record.lastRow,capacity:f.record.capacity,
    unresolvedRanges:[],pendingReferences:referenceRows.map(rowIndex=>({rowIndex,reference:values[rowIndex],kind:'cell-reference'})),
    indexedStringStorage,warnings:[]};
  return {project,column};
}

test('maps UTF-8 byte indices independently of heap order and retains raw references', () => {
  const f = fixture(), result = decode(f);
  assert.deepEqual(result.values, f.values);
  assert.deepEqual(result.referenceRows, [1]);
  assert.equal(result.cells[2].poolDecodedOffset, 24);
  assert.ok(result.extensionEnd === f.bytes.length);
  assert.equal(result.values[1], 'cell://[Book3]FitLinear1!Notes.Equation');
});
test('reads multibyte attachment lengths and indices without truncating to one byte', () => {
  const f = fixture({ values: ['x'.repeat(160), 'cell://[Book3]FitLinear1!Notes.Equation', '终'] });
  assert.deepEqual(decode(f).values, f.values);
  assert.ok(decode(f).poolSourceLength > 127);
});
test('preserves a leading UTF-8 BOM as stored string data across decoding and OMAC', () => {
  const f=fixture({values:['\uFEFF科研','\uFEFFcell://literal-text','cell://[Book3]FitLinear1!Notes.Equation']});
  const recovered=decode(f);
  assert.deepEqual(recovered.values,f.values);
  assert.deepEqual(recovered.referenceRows,[2]);
  for(const cell of recovered.cells) assert.equal(new TextEncoder().encode(recovered.values[cell.rowIndex]).length+1,cell.poolByteLength);
  const {project}=sourceProject(f),restored=JSON.parse(JSON.stringify(project));
  validateOriginProject(restored);
  assert.deepEqual(restored.workbooks[0].sheets[0].columns[0].values,f.values);
});
test('indexed provenance enforces canonical integer widths and the exact supported row bounds', () => {
  const f=fixture({poolValues:['斜率','cell://[Book3]FitLinear1!Notes.Equation','绘图','x'.repeat(300)]});
  for(const mutate of [
    c=>{const first=c.opjuSource.indexedStringStorage.cells[0];first.index=129;first.poolDecodedOffset=152;},
    c=>{c.opjuSource.firstRow=1;},
    c=>{c.opjuSource.capacity=65537;},
  ]) {
    const {project,column}=sourceProject(f);validateOriginProject(project);mutate(column);
    assert.throws(()=>validateOriginProject(project),/indexedStringStorage/);
  }
});
test('indexed provenance rejects shifted first indices, internal byte gaps and an unexplained tail', () => {
  const f=fixture();
  const extendPacket=source=>{
    source.dataEnd++;source.indexedStringStorage.extensionOffset++;
    source.indexedStringStorage.extensionEnd++;source.indexedStringStorage.poolSourceOffset++;
  };
  for(const mutate of [
    c=>{c.opjuSource.indexedStringStorage.cells[0].indexSourceOffset--;},
    c=>{const source=c.opjuSource;extendPacket(source);source.indexedStringStorage.cells.slice(1).forEach(cell=>cell.indexSourceOffset++);},
    c=>{extendPacket(c.opjuSource);},
  ]) {
    const {project,column}=sourceProject(f);mutate(column);
    assert.throws(()=>validateOriginProject(project),/indexedStringStorage/);
  }
  const partial=fixture();partial.record.lastRow=1;
  assert.doesNotThrow(()=>validateOriginProject(sourceProject(partial).project));
  const empty=fixture();empty.record.lastRow=0;
  assert.doesNotThrow(()=>validateOriginProject(sourceProject(empty).project));
});
test('rejects an index inside a UTF-8 string rather than returning the suffix', () => {
  assert.throws(() => decode(fixture({ indices: [2, 1, 1] })), /declared string start/);
});
test('requires explicit reference rows to match actual mapped link strings', () => {
  assert.throws(() => decode(fixture({ referenceRows: [0] })), /disagree/);
  assert.throws(() => decode(fixture({ referenceRows: [1, 1] })), /reference entry/);
});
test('rejects inconsistent pool count or footer', () => {
  assert.throws(() => decode(fixture({ poolCount: 4 })), /entry count/);
  assert.throws(() => decode(fixture({ footer: 1 })), /footer/);
});
test('rejects a duplicate pool even if it carries identical strings', () => {
  assert.throws(() => decode(fixture({ duplicate: true })), /duplicate/);
});
test('does not scan beyond a truncated declared property envelope for a nearby heap', () => {
  const f = fixture(), validTail = f.bytes.subarray(f.record.dataEnd);
  f.bytes = Buffer.concat([f.bytes.subarray(0, f.record.dataEnd), Buffer.from([2, 1, 0, 10]), validTail]);
  assert.throws(() => decode(f), /terminator\/count/);
});
test('rejects packet-tail damage and truncated file', () => {
  const f = fixture(); f.bytes[f.record.dataEnd - 1] = 0;
  assert.throws(() => decode(f), /tail mismatch/);
  const g = fixture(); g.bytes = g.bytes.subarray(0, g.bytes.length - 1);
  assert.throws(() => decode(g), /property envelope/);
});
test('rejects unsupported empty-index and nonzero-first-row semantics', () => {
  assert.throws(() => decode(fixture({ indices: [0, 1, 1] })), /declared string start/);
  const f = fixture(); f.record.firstRow = 1;
  assert.throws(() => decode(f), /bounds/);
});
test('returns null for unsupported type, and respects the declared used-row extent', () => {
  const f = fixture(); f.record.dataType = 0;
  assert.equal(decode(f), null);
  const g = fixture(); g.record.lastRow = 1;
  assert.deepEqual(decode(g).values, ['绘图']);
  assert.deepEqual(decode(g).referenceRows, []);
});
test('private kinetics fixture structurally recovers 15 references and 3 literals', { skip: !privateFixture }, () => {
  const bytes = readFileSync(privateFixture);
  const records = recoverOpjuDatasets(bytes).filter((r) => r.book === 'Table1');
  assert.equal(records.length, 2);
  const results = records.map((record) => decodeIndexedStringDataset(bytes, record, decompressLz4Block));
  assert.deepEqual(results.map((r) => r.values.length), [9, 9]);
  assert.equal(results.flatMap((r) => r.referenceRows).length, 15);
  assert.deepEqual(results.flatMap((r) => r.values).filter((v) => !v.startsWith('cell://')), ['绘图', '截距', '斜率']);
});


test('main import and OMAC preserve pooled references, literals and checked per-row storage evidence', { skip: !privateFixture }, () => {
  const bytes=readFileSync(privateFixture);
  const {project}=parseOpjuArrayBuffer(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'kinetics.opju');
  const table=project.workbooks.find(w=>w.name==='Table1'), columns=table.sheets[0].columns;
  assert.deepEqual(columns.map(c=>c.values.length),[9,9]);
  assert.equal(columns.flatMap(c=>c.opjuSource.pendingReferences).length,15);
  assert.deepEqual(columns.flatMap(c=>c.values).filter(v=>!v.startsWith('cell://')),['绘图','截距','斜率']);
  for(const col of columns){
    assert.deepEqual(col.unresolvedRows,[]);
    assert.equal(col.opjuSource.indexedStringStorage.cells.length,9);
    assert.equal(col.opjuSource.indexedStringStorage.extensionOffset,col.opjuSource.dataEnd);
  }
  const restored=JSON.parse(JSON.stringify(project));
  validateOriginProject(restored);
  assert.deepEqual(restored.workbooks.find(w=>w.name==='Table1'),table);
  for(const mutate of [
    c=>{c.opjuSource.indexedStringStorage.cells[0].index++;},
    c=>{c.opjuSource.indexedStringStorage.cells[0].indexSourceOffset=c.opjuSource.dataEnd;},
    c=>{c.opjuSource.indexedStringStorage.cells[0].poolDecodedOffset=0;},
    c=>{c.opjuSource.indexedStringStorage.cells.pop();},
    c=>{c.opjuSource.indexedStringStorage.extensionOffset++;},
    c=>{c.values[0]='truncated';},
  ]){
    const bad=structuredClone(project);mutate(bad.workbooks.find(w=>w.name==='Table1').sheets[0].columns[0]);
    assert.throws(()=>validateOriginProject(bad));
  }
});

test('damaged pooled index fails the entire original column without consuming the next dataset', { skip: !privateFixture }, () => {
  const bytes=readFileSync(privateFixture), records=recoverOpjuDatasets(bytes);
  const first=records.find(r=>r.rawName==='Table1_A'), second=records.find(r=>r.rawName==='Table1_B');
  const damaged=Buffer.from(bytes);
  damaged[first.indexedStringStorage.cells[0].indexSourceOffset]=2;
  const decoded=recoverOpjuDatasets(damaged);
  assert.equal(decoded.length,records.length);
  const failed=decoded.find(r=>r.rawName==='Table1_A');
  assert.deepEqual(failed.values,Array(9).fill(null));
  assert.deepEqual(failed.unresolvedRows,[0,1,2,3,4,5,6,7,8]);
  assert.equal(failed.indexedStringStorage,undefined);
  assert.deepEqual(decoded.find(r=>r.rawName==='Table1_B').values,second.values);
});
