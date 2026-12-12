import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parseOriginReportXml, recoverStoredReportTrees, attachStoredReportResults } from '../src/core/opjuReportResults.ts';
import { parseOpjuArrayBuffer } from '../src/core/opjuParser.ts';
import { validateOriginProject } from '../src/core/projectValidation.ts';
import { opjuCellStatus, opjuSheetPendingCounts, worksheetCellExportValue } from '../src/core/opjuCellStatus.ts';
import { readOriginRun } from '../scripts/opju-origin-compare.mjs';

test('report XML preserves quoted delimiters, Unicode and entities without executing declarations',()=>{
  const root=parseOriginReportXml('<OriginStorage><A Label="x > y &amp; z" EscTransl="&#x4e2d;&#25991;">a&lt;b</A><B/><C><![CDATA[x<&y]]></C></OriginStorage>');
  assert.equal(root.children[0].attributes.Label,'x > y & z');assert.equal(root.children[0].attributes.EscTransl,'中文');
  assert.equal(root.children[0].text,'a<b');assert.equal(root.children[1].text,'');assert.equal(root.children[2].text,'x<&y');
  for(const s of ['<!DOCTYPE x [<!ENTITY y SYSTEM "file:///etc/passwd">]><x>&y;</x>', '<a x="1" x="2"/>', '<a><b></a>', '<a/><b/>', '<a>&unknown;</a>', '<a>&#0;</a>', '<a>&#xD800;</a>', '<a x="<b"/>', '<a>\u0001</a>', '<a><![CDATA[\u0000]]></a>', '<a>\ud800</a>', '<a>'.repeat(66)+'</a>'.repeat(66)])assert.equal(parseOriginReportXml(s),null,s);
});

test('report results derive from framed source values and IDs independent of the private kinetics fixture',()=>{
  const uid=314159,resultUID=271828,book='IndependentBook',sheet='OtherReport',name='OtherAnalysis';
  const attrs='NodeID="912" AnalysisName="OtherAnalysis" Label="独立测试"';
  const leaves='<Parameters><Slope><Value ColDesignation="0">-17.03125</Value><Error ColDesignation="0">0.125</Error></Slope></Parameters><Info><Dataset Label="?$OP:Z=9">A</Dataset></Info>';
  const operation=`<OriginStorage><Operation><UID>${uid}</UID></Operation><NLFitXFName>${name}</NLFitXFName><GUI><Output><Report><BookName>${book}</BookName><SheetName>${sheet}</SheetName></Report></Output></GUI><Calculation UID="${resultUID}" ${attrs}>${leaves}</Calculation></OriginStorage>`;
  const cached=`<OriginStorage><Calculation ${attrs}>${leaves.replace('Label="?$OP:Z=9"','Label="?$OP:Z=9" EscTransl="独立数据集"')}</Calculation></OriginStorage>`;
  // Test-only literal encoder for object-RLE, deliberately no source-file bytes.
  const rle=raw=>Buffer.concat(Array.from({length:Math.ceil(raw.length/127)},(_,i)=>{const part=raw.subarray(i*127,(i+1)*127);return Buffer.concat([Buffer.from([part.length]),part]);}));
  const sized=xml=>{const data=Buffer.from(xml+'\0'),length=Buffer.alloc(4);length.writeUInt32LE(data.length);return Buffer.concat([length,data]);};
  const prefix=Buffer.from([128,9,0,0,0,0,190,32,0,0,181,192,255,141]);prefix.writeUInt32LE(uid,2);
  const bytes=Buffer.concat([rle(Buffer.concat([Buffer.from(name+'\0'),sized(operation)])),Buffer.from([0,0]),prefix,rle(sized(cached))]);
  assert.equal(recoverStoredReportTrees(bytes)[0].resultUID,resultUID);
  const keys=['Parameters.Slope.Value','Info.Dataset.row_label','Parameters.Slope.Value+Error'];
  const refs=keys.map(key=>`cell://[${book}]${sheet}!${key}`);
  const col={values:refs,opjuSource:{pendingReferences:refs.map((reference,rowIndex)=>({reference,rowIndex,kind:'cell-reference'})),
    indexedStringStorage:{cells:refs.map((_,rowIndex)=>({rowIndex,referenceTargetUID:resultUID}))}}};
  const workbooks=[{name:book,sheets:[{name:sheet,columns:[col]}]}];
  assert.equal(attachStoredReportResults(bytes,workbooks).resolved,2);
  assert.deepEqual(col.values,refs);
  const results=col.opjuSource.pendingReferences.map(ref=>ref.storedResult?.value);
  assert.deepEqual(results,[-17.03125,'独立数据集',undefined]);
  assert.equal(col.opjuSource.pendingReferences[0].storedResult.operationUID,uid);
});

const fixture=process.env.ORIGINMAC_GLYCOLYSIS_FIXTURE;
const source=()=>{const b=readFileSync(fixture);assert.equal(createHash('sha256').update(b).digest('hex'),'e0cade3a562409c85e6fa868a79efb00504fc46111d13edf8931c0bcbe1fdde3');return b;};
const project=(b)=>parseOpjuArrayBuffer(b.buffer.slice(b.byteOffset,b.byteOffset+b.length),'kinetics.opju').project;
const options={skip:!fixture&&'private kinetics file absent'};
test('two original result trees join by operation UID, report UID and qualified cell targets',options,()=>{
  const bytes=source(), reports=recoverStoredReportTrees(bytes);assert.equal(reports.length,1);
  assert.deepEqual(reports.map(r=>[r.book,r.sheet,r.operationUID,r.resultUID]),[['Book3','FitLinear1',1787,1875]]);
  const p=project(bytes),refs=p.workbooks.flatMap(b=>b.sheets.flatMap(s=>s.columns.flatMap(c=>c.opjuSource.pendingReferences)));
  assert.equal(refs.filter(r=>r.storedResult).length,61);assert.equal(refs.filter(r=>!r.storedResult).length,4);
  assert.equal(refs.filter(r=>r.storedResult?.kind==='number').length,32);
  const sheet=p.workbooks.find(b=>b.name==='Book3').sheets.find(s=>s.name==='FitLinear1'), slope=sheet.columns.find(c=>c.shortName==='I');
  assert.equal(slope.values[1],'cell://Parameters.Slope.Value');
  const savedSlope=slope.opjuSource.pendingReferences[1].storedResult.value;
  assert.equal(createHash('sha256').update(JSON.stringify(savedSlope)).digest('hex'),
    '053167e7c800756fd4d62e48d2cf2c2095ff47b78a4b61777271fa2debb602a8');
  assert.equal(opjuCellStatus(slope,1).kind,'stored-result');
  assert.equal(worksheetCellExportValue(slope,1),savedSlope);
  assert.equal(opjuSheetPendingCounts(sheet).references,2); // Two embedded graphs remain unsupported.
  const label=sheet.columns.find(c=>c.shortName==='M');assert.equal(label.longName,'J');
  assert.equal(label.opjuSource.resolvedLongName.expression,'?$OP:A=1');
  const roundtrip=JSON.parse(JSON.stringify(p));validateOriginProject(roundtrip);
  assert.deepEqual(roundtrip.workbooks,p.workbooks);
  for(const mutate of [
    p=>{p.workbooks.find(b=>b.name==='Book3').sheets[1].columns.find(c=>c.shortName==='I').opjuSource.pendingReferences[1].storedResult.value=999;},
    p=>{p.workbooks.find(b=>b.name==='Book3').sheets[1].columns.find(c=>c.shortName==='I').opjuSource.pendingReferences[1].storedResult.treePath='Parameters.Intercept.Value';},
    p=>{p.workbooks.find(b=>b.name==='Book3').sheets[1].columns.find(c=>c.shortName==='I').opjuSource.pendingReferences[1].storedResult.cacheEnd=p.opjuDiagnostics.fileSize+1;},
    p=>{p.workbooks.find(b=>b.name==='Table1').sheets[0].columns[1].opjuSource.indexedStringStorage.cells[5].referenceTargetUID=1;},
  ]){const bad=structuredClone(p);mutate(bad);assert.throws(()=>validateOriginProject(bad));}
});

test('wrong IDs, changed projected results, duplicate owners and truncated RLE never resolve a reference',options,()=>{
  const b=source(),r=recoverStoredReportTrees(b)[0];
  const wrongUID=Buffer.from(b);wrongUID[r.cached.offset-12]^=1;
  assert.equal(recoverStoredReportTrees(wrongUID).length,0);
  // Mutate one digit of the cached intercept without embedding the fitted value.
  const intercept=['Parameters','Intercept','Value'].reduce(
    (node,name)=>node.children.find(child=>child.name===name),r.calculation).text.replace(/^-/,'');
  assert.match(intercept,/^\d+\.\d+$/);
  const alteredText=Buffer.from(b),cache=alteredText.subarray(r.cached.offset,r.cached.end);
  const where=cache.indexOf(intercept);
  assert.ok(where>=0);cache[where+intercept.indexOf('.')+1]^=1;
  assert.equal(recoverStoredReportTrees(alteredText).length,0);
  assert.equal(recoverStoredReportTrees(b.subarray(0,r.cached.end-1)).length,0);
  assert.equal(recoverStoredReportTrees(Buffer.concat([b,b.subarray(r.cached.offset-14,r.cached.end)])).length,0);
  assert.equal(recoverStoredReportTrees(Buffer.concat([b,b.subarray(r.operation.offset,r.operation.end)])).length,0);
  const p=project(b);
  for(const w of p.workbooks)for(const s of w.sheets)for(const c of s.columns){
    for(const ref of c.opjuSource.pendingReferences)delete ref.storedResult;
    for(const cell of c.opjuSource.indexedStringStorage?.cells??[])if(cell.referenceTargetUID)cell.referenceTargetUID++;
  }
  assert.equal(attachStoredReportResults(b,p.workbooks).resolved,0);
});

const run=new URL('../validation/origin-reference/20261205_181625_inapp_2dfe5b90/',import.meta.url);
test('all 61 decoded saved results match independently captured Windows values while references remain intact',
  {skip:!fixture||!existsSync(new URL('manifest.json',run))?'private source/Windows capture absent':false},()=>{
    const p=project(source()), origin=readOriginRun(run.pathname);let compared=0;
    for(const b of p.workbooks)for(const s of b.sheets)for(const c of s.columns)for(const ref of c.opjuSource.pendingReferences){
      const result=ref.storedResult;if(!result)continue;
      const observed=origin.cells.find(o=>o.book===b.name&&o.sheet===s.name&&o.column===c.shortName&&o.row_1based===ref.rowIndex+1)?.numeric;
      assert.equal(c.values[ref.rowIndex],ref.reference);assert.equal(observed.kind,result.kind);
      if(result.kind==='number'){const bytes=Buffer.alloc(8);bytes.writeDoubleLE(result.value);assert.equal(observed.ieee754_le,bytes.toString('hex'));}
      else assert.equal(observed.value,result.value);
      compared++;
    }
    assert.equal(compared,61);assert.equal(origin.manifest.status,'extracted_with_issues');
  });
