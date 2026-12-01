import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { decompressFpcDoubles, decompressLz4Block, decodeShortZeroRun, recoverOpjuDatasets, parseOpjuArrayBuffer, extractXmlMetadata, decodeObjectRun, recoverOpjuObjectMetadata, buildRecoveredGraphPages } from '../src/core/opjuParser.ts';
const golden = Buffer.from('0ce77b14ae47e17a843ffcca4ca6dc7d02', 'hex');
const ab = (b) => b.buffer.slice(b.byteOffset, b.byteOffset+b.length);
function synthetic(packet, name = 'Book_A@2', rows = 4, firstRow = 0) {
  const header = Buffer.alloc(147); header.writeInt32LE(rows, 25); header.writeInt32LE(rows, 33); header.writeInt32LE(firstRow, 29);
  header.write(name, 88, 25, 'utf8');
  // Deliberately encode literals with embedded zeros, independently of production's zero-run decoder.
  const encoded = Buffer.concat([Buffer.from([127]), header.subarray(0,127), Buffer.from([20]), header.subarray(127)]);
  // Production's observed envelope permits only short <128-byte compressed headers.
  const compact=[]; let i=0;
  while(i<header.length) {
    if(header[i]===0) {let run=0;while(i+run<header.length&&header[i+run]===0&&run<66)run++;if(run>=3){compact.push(128+run-3);i+=run;continue;}}
    compact.push(1,header[i++]);
  }
  assert.ok(encoded.length>127); // The compact fixture exercises the actual supported short envelope.
  const outer=Buffer.alloc(26);outer[0]=24;outer.writeBigUInt64LE(24n,1);outer.writeBigUInt64LE(BigInt(packet.length),9);outer[25]=10;
  return Buffer.concat([Buffer.from('CPYUA 4.3683 132\n'),Buffer.from([128,compact.length,...compact]),outer,packet]);
}

test('FPC independently recorded first pair and strict truncated/bad-parameter rejection',()=>{
  assert.deepEqual(decompressFpcDoubles(golden,0,2),{values:[.01,.010756],nextPos:golden.length});
  for(let n=0;n<golden.length;n++)assert.equal(decompressFpcDoubles(golden.subarray(0,n),0,2),null);
  assert.equal(decompressFpcDoubles(golden,-1,2),null);
  assert.equal(decompressFpcDoubles(golden,0,1.5),null);
  assert.equal(decompressFpcDoubles(Buffer.from([21,0]),0,1),null);
});
test('missing sentinel is exact; nearby legitimate small negative numbers survive',()=>{
  for(const value of [-1.23456789e-300,-2e-300]) {
    const raw=Buffer.alloc(10);raw[0]=12;raw[1]=7;raw.writeDoubleLE(value,2);
    assert.equal(decompressFpcDoubles(raw,0,1).values[0],value===-2e-300?value:null);
  }
});
test('short zero run and LZ4 reject invalid boundaries instead of returning partial metadata',()=>{
  assert.deepEqual([...decodeShortZeroRun(Uint8Array.from([1,65,128]),4)],[65,0,0,0]);
  assert.equal(decodeShortZeroRun(Uint8Array.from([192]),67),null);
  assert.equal(decodeShortZeroRun(Uint8Array.from([2,65]),2),null);
  assert.deepEqual([...decompressLz4Block(Uint8Array.from([0x30,65,66,67]),3)],[65,66,67]);
  assert.equal(decompressLz4Block(Uint8Array.from([0x30,65,66]),3),null);
  assert.equal(decompressLz4Block(Uint8Array.from([0,0,0]),4),null);
  assert.equal(decompressLz4Block(Uint8Array.from([0x10,65,1,0]),3),null);
});
test('bounded mixed numeric/text segments retain Unicode identities and row indices',()=>{
  const text=Buffer.from('中文','utf8');
  const packet=Buffer.concat([Buffer.from([5,4,255,255,2,0,3]),golden,Buffer.from([255,255,2,1,3,text.length]),text,Buffer.from([0,206,250])]);
  const raw=synthetic(packet,'实验_A@2');const r=recoverOpjuDatasets(raw);
  assert.equal(r.length,1);assert.equal(r[0].book,'实验');assert.equal(r[0].sheetIndex,2);
  assert.deepEqual(r[0].values,[.01,.010756,'中文',null]);assert.deepEqual(r[0].unresolvedRows,[]);
  const malformed=Buffer.from(raw);malformed[malformed.length-1]=0;
  assert.equal(recoverOpjuDatasets(malformed).length,0);
});
test('unknown constants preserve positions and never become invented zeros',()=>{
  const packet=Buffer.concat([Buffer.from([5,4,255,255,4,0,2,100,3]),golden,Buffer.from([2,100,206,250])]);
  const r=recoverOpjuDatasets(synthetic(packet))[0];
  assert.deepEqual(r.values,[null,.01,.010756,null]);assert.deepEqual(r.unresolvedRows,[0,3]);
});
test('unrecognized file and recognized empty subset never create example data or original graphs',()=>{
  assert.throws(()=>parseOpjuArrayBuffer(ab(Buffer.from('Not an OPJU file')), 'bad.opju'));
  const {project}=parseOpjuArrayBuffer(ab(Buffer.from('CPYUA 4.3683 132\n')), 'empty.opju');
  assert.deepEqual(project.workbooks,[]);assert.deepEqual(project.graphs,[]);assert.equal(project.opjuDiagnostics.parsedColumns,0);
});
const fixture=new URL('../validation/fixtures/peba-original.opju',import.meta.url);
test('PEBA exact source hash, 206 columns, 24 sheet indices, multiblock values and Chinese XML', {skip:!existsSync(fixture)&&'private fixture absent'},()=>{
  const bytes=readFileSync(fixture);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'0b74bbf99a8cde0f8356ceb8c41423bd6b536839a6488b06bc9428ffd568ccf8');
  const rows=recoverOpjuDatasets(bytes), get=(name)=>rows.find(x=>x.rawName===name);
  assert.equal(rows.length,206);assert.equal(new Set(rows.map(r=>r.book)).size,4);assert.equal(new Set(rows.map(r=>r.book+'@'+r.sheetIndex)).size,24);
  assert.equal(rows.flatMap(r=>r.values).filter(v=>typeof v==='number').length,13327);
  assert.equal(rows.flatMap(r=>r.values).filter(v=>typeof v==='string').length,160);
  assert.equal(rows.reduce((n,r)=>n+r.unresolvedRows.length,0),3986);
  assert.equal(rows.reduce((n,r)=>n+r.fpcBlocks,0),135);
  assert.deepEqual([get('Book1_A').values[0],get('Book1_A').values[100],get('Book1_A').values[199]],[.01,14.667184,20000]);
  assert.equal(get('Book1_B').fpcBlocks,2);assert.equal(get('Book1_B').values[60],56.049808);
  assert.deepEqual(get('Book1_B').values.slice(61,66),[null,null,null,null,null]);
  assert.equal(get('Book1_B').values[66],1.068902);assert.equal(get('Book1_B').values[100],487.177124);
  assert.equal(get('Book1_C').values[0],.01);assert.equal(get('Book3_B').values[36],.128);
  assert.equal(get('Book1_G').values.length,0);assert.equal(get('Book3_C@10').values[0],'cell://Notes.Description');
  const {project,embeddedPngs}=parseOpjuArrayBuffer(ab(bytes),'PEBA.opju');
  assert.equal(project.graphs.length,4);assert.equal(project.notes.length,0);assert.equal(project.workbooks[0].sheets.length,9);
  assert.equal(embeddedPngs.length,8);assert.equal(extractXmlMetadata(bytes).length,99);
  assert.ok(extractXmlMetadata(bytes).some(x=>x.xml.includes('<L0>总数N</L0>')));
});
test('PEBA damaged FPC packet cannot consume next dataset', {skip:!existsSync(fixture)&&'private fixture absent'},()=>{
  const b=readFileSync(fixture);b[318]=255;const rows=recoverOpjuDatasets(b);
  assert.equal(rows.length,206);assert.equal(rows[0].unresolvedRows.length,200);
  assert.equal(rows[1].rawName,'Book1_B');assert.equal(rows[1].values[0],.23067);
});

test('object RLE nonzero repetition is bounded and consistent with window/layer metadata', {skip:!existsSync(fixture)&&'private fixture absent'},()=>{
  assert.deepEqual([...decodeObjectRun(Uint8Array.from([0xc0,0x66,0xc1,0xff]))],[0x66,0x66,0x66,255,255,255,255]);
  assert.equal(decodeObjectRun(Uint8Array.from([0xc0])),null);
  assert.equal(decodeObjectRun(Uint8Array.from([0xc1,255]),3),null);
  const bytes=readFileSync(fixture);const records=recoverOpjuDatasets(bytes);const m=recoverOpjuObjectMetadata(bytes,records);
  assert.equal(m.windows.length,8);assert.equal(m.columns.length,206);assert.equal(m.graphLayers.length,6);assert.equal(m.curveBindings.length,17);
  assert.equal(m.curveBindings.filter(c=>c.kindCode===231).length,4);
  assert.deepEqual(m.windows.find(w=>w.name==='Book1').sheetNames,['35D','1014','55D','63D','PEBA-RT','PEBA-50','PEBA-70','PEBA-90','PEBA-110']);
  const x=m.columns.find(c=>c.rawName==='Book2_A');assert.equal(x.units,'ms');assert.equal(x.designation,'X');assert.equal(x.longName,'\\i(T)\\-(2)');
  assert.equal(m.columns.find(c=>c.rawName==='Book2_B').comments,'35D');
  assert.equal(m.columns.find(c=>c.rawName==='Book2_C@2').designation,'yEr');
  assert.deepEqual(m.graphLayers[0].x,[.01,1000,1]);assert.equal(m.graphLayers[0].xScaleCode,1);
  assert.equal(m.curveBindings[0].xDataset,'Book2_A');assert.equal(m.curveBindings[0].yDataset,'Book2_B');
  const project=parseOpjuArrayBuffer(ab(bytes),'PEBA.opju').project;
  assert.equal(project.workbooks[0].longName,'原始数据');assert.equal(project.workbooks[0].sheets[0].name,'35D');
  assert.equal(project.workbooks[1].sheets[0].columns[0].units,'ms');assert.equal(project.graphs.length,4);
});
test('missing dataset ordinal disables graph bindings instead of silently shifting IDs', {skip:!existsSync(fixture)&&'private fixture absent'},()=>{
  const raw=readFileSync(fixture);const damaged=Buffer.concat([raw.subarray(0,229),raw.subarray(1830)]);
  const records=recoverOpjuDatasets(damaged);assert.equal(records.length,205);
  assert.equal(recoverOpjuObjectMetadata(damaged,records).curveBindings.length,0);
});
test('duplicate column metadata is rejected rather than last-wins applied', {skip:!existsSync(fixture)&&'private fixture absent'},()=>{
  const raw=readFileSync(fixture);const damaged=Buffer.concat([raw.subarray(0,188703),raw.subarray(188629,188703),raw.subarray(188703)]);
  const records=recoverOpjuDatasets(damaged);const meta=recoverOpjuObjectMetadata(damaged,records);
  assert.equal(meta.columns.filter(c=>c.rawName==='Book2_A').length,0);assert.equal(meta.curveBindings.length,0);
  assert.ok(meta.warnings.some(w=>w.includes('重复列元数据')));
  const project=parseOpjuArrayBuffer(ab(damaged),'duplicate.opju').project;
  assert.equal(project.workbooks.find(w=>w.name==='Book2').sheets[0].columns[0].designation,'None');
});

test('nonzero firstRow is explicitly unresolved until row alignment has an oracle',()=>{
  const packet=Buffer.from([5,4,255,255,4,0,8,100,206,250]);
  const record=recoverOpjuDatasets(synthetic(packet,'Book_A',4,1))[0];
  assert.deepEqual(record.unresolvedRows,[0,1,2,3]);assert.ok(record.warnings[0].includes('firstRow'));
});

test('partial original graphs use verified bindings, axes and error targets, not guessed pairs', {skip:!existsSync(fixture)&&'private fixture absent'},()=>{
  const bytes=readFileSync(fixture);const {project}=parseOpjuArrayBuffer(ab(bytes),'PEBA.opju');
  assert.equal(project.graphs.length,4);assert.equal(project.graphs.flatMap(g=>g.layers).length,4);
  const curves=project.graphs.flatMap(g=>g.layers.flatMap(l=>l.curves));
  assert.equal(curves.length,13);assert.equal(curves.filter(c=>c.yErrColId).length,4);
  for(const g of project.graphs)assert.ok(g.longName.includes('部分恢复'));
  const graph=project.graphs.find(g=>g.name==='Graph2'), layer=graph.layers[0];
  assert.equal(layer.xAxis.scale,'log10');assert.equal(layer.xAxis.min,.01);assert.equal(layer.xAxis.max,1000);
  assert.equal(layer.yAxis.max,3500);assert.equal(layer.curves.length,4);
  const workbook=project.workbooks.find(w=>w.name==='Book2'),sheet=workbook.sheets[0];
  assert.equal(layer.curves[0].workbookId,workbook.id);assert.equal(layer.curves[0].sheetId,sheet.id);
  assert.equal(layer.curves[0].xColId,sheet.columns[0].id);assert.equal(layer.curves[0].yColId,sheet.columns[1].id);
  const dual=project.graphs.find(g=>g.name==='Graph1');assert.equal(dual.layers.length,1);
  assert.deepEqual([dual.layers[0].yAxis.min,dual.layers[0].yAxis.max],[.05,.3]);
  assert.deepEqual([dual.layers[0].y2Axis.min,dual.layers[0].y2Axis.max],[50,90]);
  assert.equal(dual.layers[0].curves[0].useRightY,undefined);assert.equal(dual.layers[0].curves[1].useRightY,true);
  assert.equal(dual.layers[0].curves[0].yErrColId,workbook.sheets[1].columns[2].id);
  assert.equal(dual.layers[0].curves[1].yErrColId,workbook.sheets[1].columns[4].id);
  const records=recoverOpjuDatasets(bytes),meta=recoverOpjuObjectMetadata(bytes,records);
  const altered=structuredClone(meta);for(const l of altered.graphLayers)l.xScaleCode=255;
  const warnings=[];assert.deepEqual(buildRecoveredGraphPages(project.workbooks,records,altered,project.activeFolderId,warnings),[]);
  assert.ok(warnings.length);assert.equal(project.opjuDiagnostics.parsedGraphs,4);
});

test('DOUBLEY overlay preserves both Y ranges and falls back for mismatched X or template', {skip:!existsSync(fixture)&&'private fixture absent'},()=>{
  const bytes=readFileSync(fixture),records=recoverOpjuDatasets(bytes),meta=recoverOpjuObjectMetadata(bytes,records);
  const {project}=parseOpjuArrayBuffer(ab(bytes),'PEBA.opju');
  assert.equal(meta.graphLayers.length,6);assert.equal(project.graphs.flatMap(g=>g.layers).length,4);
  assert.equal(project.graphs.flatMap(g=>g.layers).filter(l=>l.y2Axis).length,2);
  const anneal=project.graphs.find(g=>g.name==='Graph3').layers[0];
  assert.deepEqual([anneal.yAxis.min,anneal.yAxis.max,anneal.y2Axis.min,anneal.y2Axis.max],[.08,.16,60,80]);
  assert.equal(anneal.curves[1].useRightY,true);assert.ok(anneal.curves[1].yErrColId);
  const altered=structuredClone(meta);altered.graphLayers.find(l=>l.windowName==='Graph1'&&l.index===2).x[0]=31;
  const fallback=buildRecoveredGraphPages(project.workbooks,records,altered,project.activeFolderId,[]).find(g=>g.name==='Graph1');
  assert.equal(fallback.layers.length,2);assert.ok(fallback.layers.every(l=>!l.y2Axis));
  const unknownTemplate=structuredClone(meta);unknownTemplate.windows.find(w=>w.name==='Graph1').template='UNCONFIRMED';
  assert.equal(buildRecoveredGraphPages(project.workbooks,records,unknownTemplate,project.activeFolderId,[]).find(g=>g.name==='Graph1').layers.length,2);
});
