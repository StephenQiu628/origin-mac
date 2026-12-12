import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readProject, serializeProject } from '../src/core/projectFile.ts';
import { decompressFpcDoubles, decompressLz4Block, decodeShortZeroRun, recoverOpjuDatasets, parseOpjuArrayBuffer, extractXmlMetadata, decodeObjectRun, recoverOpjuObjectMetadata, buildRecoveredGraphPages } from '../src/core/opjuParser.ts';
const golden = Buffer.from('0ce77b14ae47e17a843ffcca4ca6dc7d02', 'hex');
const ab = (b) => b.buffer.slice(b.byteOffset, b.byteOffset+b.length);
// Keep exact regression checks for private observations without committing the data.
const fixtureDigest = (values) => createHash('sha256').update(JSON.stringify(values)).digest('hex');
function synthetic(packet, name = 'Book_A@2', rows = 4, firstRow = 0, inline = null) {
  const header = Buffer.alloc(147); header.writeInt32LE(rows, 25); header.writeInt32LE(rows, 33); header.writeInt32LE(firstRow, 29);
  if (inline) {
    header[0x17] = inline.storage ?? 1;
    header[0x3d] = inline.width ?? 10;
    header.writeInt32LE(inline.used ?? rows, 33);
  }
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
  if (inline) return Buffer.concat([Buffer.from(`CPYUA ${inline.version ?? '4.3268'} 195\n`),
    Buffer.from([128,compact.length,...compact,inline.separator ?? 0]),packet]);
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
  assert.deepEqual(r[0].values,[.01,.010756,'中文','']);assert.deepEqual(r[0].unresolvedRows,[]);
  const malformed=Buffer.from(raw);malformed[malformed.length-1]=0;
  assert.equal(recoverOpjuDatasets(malformed).length,0);
});
test('high four bytes reconstruct signed doubles on both sides of an FPC run',()=>{
  const packet=Buffer.concat([Buffer.from([5,4,255,255,4,0,2,0x2c,0xf0,0x30,0xfb,0x40,3]),golden,Buffer.from([2,0x2c,0xc0,0x5c,0x15,0xc1,206,250])]);
  const r=recoverOpjuDatasets(synthetic(packet))[0];
  assert.deepEqual(r.values,[111375,.01,.010756,-350000]);assert.deepEqual(r.unresolvedRows,[]);
});
test('typed empty text and a literal leading BOM survive without becoming numeric missing values',()=>{
  const text=Buffer.from('\uFEFFvalue','utf8');
  const packet=Buffer.concat([Buffer.from([5,4,255,255,3,1,4,0,1,text.length]),text,Buffer.from([0,0,0x65,0xce,0xfa])]);
  const record=recoverOpjuDatasets(synthetic(packet,'Book_A',4))[0];
  assert.deepEqual(record.values,['','','\uFEFFvalue',null]);
  assert.deepEqual(record.unresolvedRows,[]);
});
test('a single short double followed by typed empty text preserves cell types',()=>{
  const packet=Buffer.from([5,4,0,0,0x2c,0xc0,0x5c,0x15,0x41,255,255,3,1,6,0,206,250]);
  const raw=synthetic(packet,'Book_A',4),record=recoverOpjuDatasets(raw)[0];
  assert.deepEqual(record.values,[350000,'','','']);assert.deepEqual(record.unresolvedRows,[]);
  const {project}=parseOpjuArrayBuffer(ab(raw),'unknown.opju');
  const column=project.workbooks[0].sheets[0].columns[0];
  assert.deepEqual(column.unresolvedRows,[]);
  assert.equal(column.opjuSource.rawDatasetName,'Book_A');
  assert.deepEqual(column.opjuSource.unresolvedRanges,[]);
  assert.deepEqual(column.opjuSource.pendingReferences,[]);
  assert.equal(column.opjuSource.originalColumnIndex,undefined);
  assert.ok(project.opjuDiagnostics.warnings.some(w=>w.includes('原始列顺序未完全确认')));
});
test('unsupported packets retain an explicit full-column failure with bounded source evidence',()=>{
  const packet=Buffer.from([4,4,255,255,4,1,8,0,206,250]);
  const raw=synthetic(packet),record=recoverOpjuDatasets(raw)[0];
  assert.deepEqual(record.unresolvedRows,[0,1,2,3]);
  assert.equal(record.unresolvedRanges.length,1);
  assert.deepEqual(record.unresolvedRanges[0],{startRow:0,rowCount:4,sourceOffset:record.dataOffset,sourceLength:packet.length,
    rawBytesHex:packet.toString('hex'),encoding:'unsupported-or-invalid-packet',reason:'尚未支持该列的紧凑整数/索引编码'});
});
test('verified scalar tags preserve IEEE754 signs and decode payloads rather than fixture constants',()=>{
  // Public paired-format examples establish 1a f0 3f = 1.0; independent
  // IEEE754 bit patterns exercise negative values and negative zero as well.
  const packet=Buffer.from([5,6,0,0,0x64,0,0,0x65,0,0,0x1a,0xf0,0x3f,
    0,0,0x1a,0x04,0xc0,0,0,0x1a,0,0x80,0,0,0x1a,0x14,0x40,0xce,0xfa]);
  const row=recoverOpjuDatasets(synthetic(packet,'Book_A',6))[0];
  assert.deepEqual(row.values,[0,null,1,-2.5,-0,5]);
  assert.ok(Object.is(row.values[4],-0));assert.deepEqual(row.unresolvedRows,[]);
  const repeated=Buffer.from([5,6,255,255,6,0,4,0x64,4,0x65,4,0x1a,0x14,0x40,0xce,0xfa]);
  assert.deepEqual(recoverOpjuDatasets(synthetic(repeated,'Book_A',6))[0].values,[0,0,null,null,5,5]);
});
test('truncated scalar payload, unknown tag or invalid tail rejects the entire otherwise decodable frame',()=>{
  const packets=[
    Buffer.from([5,3,255,255,3,0,6,0x2c,1,2,3,0xce,0xfa]),
    Buffer.from([5,3,0,0,0x1a,0xf0,0x3f,0,0,0x65,0,0,0x1a,0x14,0xce,0xfa]),
    Buffer.from([5,3,0,0,0x1a,0xf0,0x3f,0,0,0x65,0,0,0x66,0xce,0xfa]),
    Buffer.from([5,3,0,0,0x1a,0xf0,0x3f,0,0,0x65,0,0,0x64,7,0xce,0xfa]),
  ];
  for(const packet of packets){
    const record=recoverOpjuDatasets(synthetic(packet,'Book_A',3))[0];
    assert.deepEqual(record.values,[null,null,null]);assert.deepEqual(record.unresolvedRows,[0,1,2]);
    assert.equal(record.unresolvedRanges[0].encoding,'unsupported-or-invalid-packet');
  }
});
test('unrecognized file and recognized empty subset never create example data or original graphs',()=>{
  assert.throws(()=>parseOpjuArrayBuffer(ab(Buffer.from('Not an OPJU file')), 'bad.opju'));
  const {project}=parseOpjuArrayBuffer(ab(Buffer.from('CPYUA 4.3683 132\n')), 'empty.opju');
  assert.deepEqual(project.workbooks,[]);assert.deepEqual(project.graphs,[]);assert.equal(project.opjuDiagnostics.parsedColumns,0);
});
test('legacy inline packets end by row grammar, not embedded CE FA or optional properties',()=>{
  const value = Buffer.from('cefa00000000f03f','hex');
  const packet = Buffer.concat([Buffer.from([5,4,255,255,1,0,1,12,7]),value,
    Buffer.from([255,255,2,0,4,0x2c,0xf0,0x30,0xfb,0x40,255,255,1,1,2,0,206,250])]);
  const first = synthetic(packet,'Trial_X',4,0,{used:3});
  const second = synthetic(packet,'Trial_Y',4,0,{separator:10});
  const bytes = Buffer.concat([first,Buffer.from([2,1,0,10,0,0,0]),second.subarray(second.indexOf(10)+1)]);
  const records = recoverOpjuDatasets(bytes);
  assert.deepEqual(records.map(r=>r.rawName),['Trial_X','Trial_Y']);
  assert.equal(records[0].dataEnd,first.length);
  assert.equal(records[1].dataEnd,bytes.length);
  assert.deepEqual(records[0].values,[value.readDoubleLE(),111375,111375]);
  assert.deepEqual(records[1].values,[value.readDoubleLE(),111375,111375,'']);
  for(const config of [{version:'4.33'},{version:'4.3683'},{width:8},{storage:0},{separator:24}])
    assert.deepEqual(recoverOpjuDatasets(synthetic(packet,'Trial_X',4,0,config)),[]);
});

test('malformed inline columns cannot borrow the next valid header or return partial rows',()=>{
  const packet=Buffer.from([5,4,255,255,4,0,8,0x2c,0xc0,0x5c,0x15,0x41,206,250]);
  const first=synthetic(packet,'Run_A',4,0,{});
  const second=synthetic(packet,'Run_B',4,0,{});
  const tail=second.subarray(second.indexOf(10)+1);
  for(let cut=1;cut<=packet.length;cut++){
    const records=recoverOpjuDatasets(Buffer.concat([first.subarray(0,-cut),tail]));
    assert.deepEqual(records.map(r=>r.rawName),['Run_B']);
    assert.deepEqual(records[0].values,Array(4).fill(350000));
  }
  for(const [index,byte] of [[1,5],[4,3],[6,10],[7,0x66],[12,0],[13,0]]){
    const damaged=Buffer.from(first);
    damaged[first.length-packet.length+index]=byte;
    const warnings=[];
    assert.deepEqual(recoverOpjuDatasets(Buffer.concat([damaged,tail]),warnings).map(r=>r.rawName),['Run_B']);
    assert.match(warnings[0],/Run_A/);
  }
});

const xpsFixture=process.env.ORIGINMAC_XPS_FIXTURE;
test('4.3268 XPS: full numeric payload, two real graph bindings, visibility, titles and .omac round trip',
  {skip:!xpsFixture&&'private XPS fixture absent'},async()=>{
    const b=readFileSync(xpsFixture);
    assert.equal(createHash('sha256').update(b).digest('hex'),'cc2c9e66c7a07a05c65efefbe6bb710a88e511b215b0aae84e13d2dfea6334fd');
    const records=recoverOpjuDatasets(b);
    assert.equal(records.length,35);
    assert.equal(records.reduce((n,r)=>n+r.unresolvedRows.length,0),0);
    const numbers=records.flatMap(r=>r.values).filter(v=>typeof v==='number');
    assert.equal(numbers.length,28034);
    const raw=Buffer.alloc(numbers.length*8);
    numbers.forEach((v,i)=>raw.writeDoubleLE(v,i*8));
    assert.equal(createHash('sha256').update(raw).digest('hex'),'e449de6fd22227cc398982108eb7a61b9981a02bf6a9265eff392eea84e5a64e');
    const {project,embeddedPngs}=parseOpjuArrayBuffer(ab(b),'spectrum.opju');
    assert.equal(embeddedPngs.length,2);
    const [fine,survey]=project.workbooks.map(w=>w.sheets[0]);
    assert.deepEqual([fine.name,survey.name,fine.columns.length,survey.columns.length],['Sheet1','Sheet1',19,16]);
    assert.deepEqual(fine.columns.map(c=>c.shortName),[...'ABCDEFGHIJKLMNOPQRS']);
    assert.deepEqual([fine.columns[0].units,fine.columns[1].units,survey.columns[0].units,survey.columns[0].comments],['eV','Counts / s','','eV']);
    for(const [sheet,count,book] of [[fine,401,'Book1'],[survey,1361,'Book2']]){
      const [x,y]=sheet.columns;
      assert.equal(x.designation,'X');assert.equal(y.designation,'Y');
      assert.equal(x.values.length,count);assert.equal(y.values.length,count);
      // Check against the full numeric digest above, including the worksheet mapping.
      assert.deepEqual(x.values,records.find(r=>r.rawName===book+'_A').values);
      assert.deepEqual(y.values,records.find(r=>r.rawName===book+'_B').values);
      const first=x.values[0],step=(first-x.values.at(-1))/(count-1);
      assert.ok(step>0);
      assert.ok(x.values.every((v,i)=>Number.isFinite(v)&&Math.abs(v-(first-step*i))<1e-10));
      assert.ok(y.values.every(Number.isFinite));
    }
    assert.deepEqual(survey.columns.at(-1).values,['','']);
    const [all,detail]=project.graphs.map(g=>g.layers[0]);
    assert.deepEqual([all.curves.length,detail.curves.length],[9,16]);
    assert.deepEqual(all.curves.filter(c=>c.visible).map(c=>c.yColId),[survey.columns[1].id,survey.columns[7].id]);
    assert.ok(all.curves.every(c=>c.xColId===survey.columns[6].id));
    assert.equal(detail.curves.filter(c=>c.visible).length,14);
    assert.equal(detail.curves[2].yColId,fine.columns[18].id);
    assert.equal(detail.curves[2].symbolOpacity,.4);
    assert.equal(detail.curves[2].symbolSize,6);
    assert.equal(detail.curves[3].xColId,fine.columns[0].id);
    assert.equal(fixtureDigest([detail.xAxis.min,detail.xAxis.max,detail.xAxis.majorStep]),
      'aa60d7c741a48f161294b269fff39cfc3cbdf132505e4c50c6a823dd5ac3a8ae');
    for(const l of [all,detail])assert.deepEqual([l.xAxis.title,l.yAxis.title],['Binding Energy (eV)','Intensity (a.u.)']);
    const reloaded=await readProject(await serializeProject(project));
    assert.deepEqual(reloaded.workbooks,project.workbooks);
    assert.deepEqual(reloaded.graphs,project.graphs);
    const damaged=Buffer.from(b);damaged[records[1].dataEnd-1]=0;
    const partial=parseOpjuArrayBuffer(ab(damaged),'damaged.opju').project;
    assert.equal(partial.opjuDiagnostics.parsedColumns,34);
    assert.deepEqual(partial.graphs,[]);
  });

const fixture=new URL('../validation/fixtures/peba-original.opju',import.meta.url);
test('PEBA exact source hash, 206 columns, 24 sheet indices, multiblock values and Chinese XML', {skip:!existsSync(fixture)&&'private fixture absent'},()=>{
  const bytes=readFileSync(fixture);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'0b74bbf99a8cde0f8356ceb8c41423bd6b536839a6488b06bc9428ffd568ccf8');
  const rows=recoverOpjuDatasets(bytes), get=(name)=>rows.find(x=>x.rawName===name);
  assert.equal(rows.length,206);assert.equal(new Set(rows.map(r=>r.book)).size,4);assert.equal(new Set(rows.map(r=>r.book+'@'+r.sheetIndex)).size,24);
  assert.equal(rows.flatMap(r=>r.values).filter(v=>typeof v==='number').length,17261);
  assert.equal(rows.flatMap(r=>r.values).filter(v=>typeof v==='string').length,160);
  assert.equal(rows.reduce((n,r)=>n+r.unresolvedRows.length,0),52);
  assert.equal(fixtureDigest([get('Book3_H@3').values[1],get('Book3_G@9').values[1]]),
    'c31889abcabe133489b5c5f11cf2c2861dfa4fba59f38ed05511a04846afc23b');
  assert.equal(rows.reduce((n,r)=>n+r.fpcBlocks,0),135);
  assert.deepEqual([get('Book1_A').values[0],get('Book1_A').values[100],get('Book1_A').values[199]],[.01,14.667184,20000]);
  assert.equal(get('Book1_B').fpcBlocks,2);assert.equal(get('Book1_B').values[60],56.049808);
  assert.deepEqual(get('Book1_B').values.slice(61,66),[0,0,0,0,0]);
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

// Private input is supplied explicitly; no experimental file is copied into the repository.
const glycolysisFixture=process.env.ORIGINMAC_GLYCOLYSIS_FIXTURE;
test('glycolysis sample keeps unknowns explicit, identifies references and restores validated worksheet column order',
  {skip:!glycolysisFixture&&'set ORIGINMAC_GLYCOLYSIS_FIXTURE to the original private OPJU'},()=>{
    const bytes=readFileSync(glycolysisFixture);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),'e0cade3a562409c85e6fa868a79efb00504fc46111d13edf8931c0bcbe1fdde3');
    const records=recoverOpjuDatasets(bytes),{project}=parseOpjuArrayBuffer(ab(bytes),'glycolysis.opju');
    assert.equal(records.length,67);
    assert.equal(records.reduce((n,r)=>n+r.unresolvedRows.length,0),0);
    const book2=project.workbooks.find(w=>w.name==='Book2');
    assert.deepEqual(book2.sheets[0].columns.map(c=>c.shortName),['A','B','C','D','E','F','G','H','I','J']);
    const book3=project.workbooks.find(w=>w.name==='Book3');
    assert.deepEqual(book3.sheets[0].columns.map(c=>c.shortName),['A','B','C','D','E','F','G','H','I','J','K']);
    assert.equal(book3.sheets[0].columns[2].units,'');
    assert.deepEqual(book3.sheets[0].columns[2].opjuSource.unresolvedMetadata,['units']);
    assert.ok(book3.sheets[0].columns[2].opjuSource.rawLabelText.includes('\0'));
    assert.equal(book2.sheets[0].columns[2].designation,'yEr');
    const d=project.workbooks.find(w=>w.name==='Book1').sheets[0].columns[3];
    assert.equal(fixtureDigest(d.values),'12e238f8d1376fb478931972de815865cbef02ce202c71e50e660b8db1fc3751');
    assert.deepEqual(d.unresolvedRows,[]);
    assert.deepEqual(d.opjuSource.unresolvedRanges,[]);
    const columns=project.workbooks.flatMap(w=>w.sheets.flatMap(s=>s.columns));
    assert.equal(columns.reduce((n,c)=>n+c.unresolvedRows.length,0),0);
    const references=columns.flatMap(c=>c.opjuSource.pendingReferences);
    assert.equal(references.length,65);
    assert.equal(references.filter(r=>r.kind==='cell-reference').length,63);
    assert.equal(references.filter(r=>r.kind==='embedded-object').length,2);
    for(const column of columns){
      assert.ok(Number.isInteger(column.opjuSource.originalColumnIndex));
      const rows=column.opjuSource.unresolvedRanges.flatMap(r=>Array.from({length:r.rowCount},(_,i)=>r.startRow+i));
      assert.deepEqual(rows,column.unresolvedRows);
      for(const span of column.opjuSource.unresolvedRanges){
        assert.equal(bytes.subarray(span.sourceOffset,span.sourceOffset+Math.min(span.sourceLength,128)).toString('hex'),span.rawBytesHex);
      }
    }
  });

test('glycolysis property-backed RLE labels match independently exported Origin metadata without evaluating expressions',
  {skip:!glycolysisFixture&&'set ORIGINMAC_GLYCOLYSIS_FIXTURE to the original private OPJU'},()=>{
    const bytes=readFileSync(glycolysisFixture),records=recoverOpjuDatasets(bytes);
    const meta=recoverOpjuObjectMetadata(bytes,records),get=name=>meta.columns.find(c=>c.rawName===name);
    // Gold labels were collected from Windows Origin 2024b for the same source
    // SHA, not generated from this parser's current output.
    const reportNames={D:'X数据',E:'Y数据',F:'范围',G:'备注',H:'备注',I:'值',J:'标准误差',K:'t值',L:'Prob>|t|',
      N:'截距',O:'截距',P:'斜率',Q:'斜率',R:'统计',S:'DF',T:'平方和',U:'均方',V:'F值',W:'Prob>F'};
    const curveNames={A:'自变量',B:'Sheet1列J的线性拟合',C:'自变量',D:'Sheet1列J的常规残差',E:'Sheet1列J的常规残差',
      F:'拟合Y值',G:'Sheet1列J的常规残差',H:'Sheet1列J的常规残差',I:'百分位数',J:'参照X',K:'参照线'};
    for(const [name,label] of Object.entries(reportNames))assert.equal(get(`Book3_${name}@2`).longName,label);
    for(const [name,label] of Object.entries(curveNames))assert.equal(get(`Book3_${name}@3`).longName,label);
    assert.equal(get('Book3_A@3').units,'min');
    assert.equal(fixtureDigest([get('Book3_J@3').units,get('Book3_K@3').units]),
      '3dd89b5f525fae97ad78db7a58de85977c40993e9ea9fd62398f9aafb1c08b39');
    assert.equal(get('Book3_A@3').comments,''); // XML L3 is not the comments field.
    assert.equal(get('Book3_M@2').longName,'');
    assert.deepEqual(get('Book3_M@2').unresolvedMetadata,['longName']);
    assert.equal(get('Book3_M@2').rawLabelText,'?$OP:A=1');
    assert.deepEqual(meta.windows.find(w=>w.name==='Book3').sheetNames,['Sheet1','FitLinear1','FitLinearCurve1']);
    assert.equal(records.reduce((n,r)=>n+r.unresolvedRows.length,0),0);
  });

test('glycolysis FPC prefixes commit only after complete frames, including missing-value runs and capacity tails',
  {skip:!glycolysisFixture&&'set ORIGINMAC_GLYCOLYSIS_FIXTURE to the original private OPJU'},()=>{
    const bytes=readFileSync(glycolysisFixture),records=recoverOpjuDatasets(bytes);
    for(const name of ['Book3_E','Book3_G']){
      const r=records.find(c=>c.rawName===name);
      assert.equal(fixtureDigest(r.values.slice(0,5)),'6be5112a0fea8df077309055408c8702833317de9420ff9c7671463ac18eed4b');
      assert.deepEqual(r.values.slice(5),[null,null,null,null]);
      assert.deepEqual(r.unresolvedRows,[]);assert.equal(r.fpcBlocks,1);
      const packet=bytes.subarray(r.dataOffset,r.dataEnd),tail=packet.indexOf(Buffer.from('0865ffff14012800cefa','hex'));
      assert.ok(tail>0);
      for(const relative of [tail+1,tail+4]){
        const damaged=Buffer.from(bytes);damaged[r.dataOffset+relative]++;
        const after=recoverOpjuDatasets(damaged),broken=after.find(c=>c.rawName===name);
        assert.deepEqual(broken.values,Array(9).fill(null));assert.deepEqual(broken.unresolvedRows,[0,1,2,3,4,5,6,7,8]);
        assert.equal(broken.unresolvedRanges[0].encoding,'unsupported-or-invalid-packet');
        assert.deepEqual(after.find(c=>c.rawName==='Book3_F').values,records.find(c=>c.rawName==='Book3_F').values);
      }
    }
    assert.equal(records.flatMap(r=>r.values).filter(v=>typeof v==='number').length,248);
    assert.equal(records.reduce((n,r)=>n+r.unresolvedRows.length,0),0);
    assert.equal(records.reduce((n,r)=>n+r.values.filter(v=>v===null).length-r.unresolvedRows.length,0),8);
    assert.deepEqual(records.find(r=>r.rawName==='Book2_G').values,[0,'','','','',0,0,0,0]);
  });

test('glycolysis malformed or ambiguous property/label envelopes cannot consume adjacent column labels',
  {skip:!glycolysisFixture&&'set ORIGINMAC_GLYCOLYSIS_FIXTURE to the original private OPJU'},()=>{
    const original=readFileSync(glycolysisFixture);
    // Book3_D@2: column header 53732..53772, property extension length at
    // 53773, property LF at 53838, RLE label block at 53839..53849.
    for(const mutate of [
      b=>{b[53773]--;},
      b=>{b[53776]=88;}, // unknown property key must not become known empty labels
      b=>{b[53838]=0;},
      b=>{b[53839]=0;}, // empty marker cannot hide the original nonempty payload
      b=>{b[53840]=127;},
      b=>{b[53841]=255;},
      b=>{b[53848]=65;},
      b=>{b[53849]=0;},
      b=>{Buffer.from([1,19,...Buffer.from('ColComment')]).copy(b,53800);},
    ]) {
      const bytes=Buffer.from(original);mutate(bytes);
      const meta=recoverOpjuObjectMetadata(bytes,recoverOpjuDatasets(bytes));
      const broken=meta.columns.find(c=>c.rawName==='Book3_D@2');
      assert.equal(broken.longName,'');
      assert.deepEqual(broken.unresolvedMetadata,['longName','units','comments']);
      assert.equal(meta.columns.find(c=>c.rawName==='Book3_E@2').longName,'Y数据');
    }
    const duplicate=Buffer.concat([original.subarray(0,53851),original.subarray(53732,53851),original.subarray(53851)]);
    const meta=recoverOpjuObjectMetadata(duplicate,recoverOpjuDatasets(duplicate));
    assert.equal(meta.columns.some(c=>c.rawName==='Book3_D@2'),false);
    assert.deepEqual(meta.curveBindings,[]);
    const originalMeta=recoverOpjuObjectMetadata(original,recoverOpjuDatasets(original));
    for(const name of ['Book3_A@2','Table1_A','Table1_B']) {
      const empty=originalMeta.columns.find(c=>c.rawName===name);
      assert.equal(empty.longName,'');assert.equal(empty.units,'');assert.equal(empty.comments,'');
      assert.equal(empty.unresolvedMetadata,undefined);
    }
  });
