import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { importTabularFile } from '../src/core/opjuParser.ts';
import { validateOriginProject } from '../src/core/projectValidation.ts';
const csv = (content,name='arbitrary-data.csv')=>new File([content],name,{type:'text/csv'});
const excel = (sheets,name='general-workbook.xlsx')=>{
  const book=XLSX.utils.book_new();
  for(const [name,content] of sheets)XLSX.utils.book_append_sheet(book,Array.isArray(content)?XLSX.utils.aoa_to_sheet(content):content,name);
  return new File([XLSX.write(book,{bookType:'xlsx',type:'array',cellDates:true})],name);
};
const first=(p)=>p.workbooks[0].sheets[0];
function checkDataOnly(p){validateOriginProject(p);assert.deepEqual(p.graphs,[]);assert.equal(p.workbooks.length,1);assert.equal(p.activeWindowId,p.workbooks[0].id);assert.equal(p.openTabs[0].kind,'workbook');}

test('arbitrary numeric CSV preserves all rows and only imports data',async()=>{
  const p=await importTabularFile(csv('0,2\n1,4\n2,8'));checkDataOnly(p);
  assert.deepEqual(first(p).columns.map(c=>c.values),[[0,1,2],[2,4,8]]);
  assert.equal(first(p).columns[0].longName,'');assert.equal(p.tabularImportWarnings.length,0);
});
test('UTF-8 labels and quoted comma/newline fields survive conservative header detection',async()=>{
  const p=await importTabularFile(csv('\ufeff时间,数值,备注\n0,2,"a,b"\n1,4,"一行\n二行"','任意试验.csv'));checkDataOnly(p);
  assert.equal(first(p).columns[0].longName,'时间');assert.equal(first(p).columns[2].values[0],'a,b');
  assert.equal(first(p).columns[2].values[1],'一行\n二行');assert.ok(p.tabularImportWarnings.some(w=>w.includes('首行按列名')));
});
test('mixed or entirely textual first data rows are never discarded as headers',async()=>{
  const mixed=await importTabularFile(csv('sample-A,1.25,2\nsample-B,2.5,3'));checkDataOnly(mixed);
  assert.deepEqual(first(mixed).columns[0].values,['sample-A','sample-B']);assert.deepEqual(first(mixed).columns[1].values,[1.25,2.5]);
  assert.equal(first(mixed).columns[0].designation,'Label');assert.equal(first(mixed).columns[1].designation,'X');
  const allText=await importTabularFile(csv('name,category\na,b'));assert.equal(first(allText).columns[0].values[0],'name');
  const explicit=await importTabularFile(csv('name,category\na,b'),{header:'first-row'});
  assert.equal(first(explicit).columns[0].longName,'name');assert.deepEqual(first(explicit).columns[0].values,['a']);
  const never=await importTabularFile(csv('time,value\n1,2'),{header:'none'});assert.deepEqual(first(never).columns[0].values,['time',1]);
});
test('blank fields stay null; identifiers and unsafe numeric text retain their information',async()=>{
  const p=await importTabularFile(csv('id,value,large,tiny\n0012,  ,9007199254740993,1e-400\n0013,1.25e2,42,1e400'));
  assert.deepEqual(first(p).columns.map(c=>c.values),[['0012','0013'],[null,125],['9007199254740993',42],['1e-400','1e400']]);
  assert.ok(p.tabularImportWarnings.some(w=>w.includes('前导零')));
  const gap=await importTabularFile(csv('1,2\n,\n3,4'));assert.deepEqual(first(gap).columns[0].values,[1,null,3]);
});
test('one XLSX workbook retains multiple sheet names, text cell types and empty sheets',async()=>{
  const p=await importTabularFile(excel([
    ['Measurements',[['time','signal'],[0,5],[1,6]]],
    ['样品编号',[['id','value'],['0012',7],['1.25',8]]],
    ['Empty',[]],
  ]));checkDataOnly(p);
  assert.deepEqual(p.workbooks[0].sheets.map(s=>s.name),['Measurements','样品编号','Empty']);
  assert.deepEqual(p.workbooks[0].sheets[1].columns[0].values,['0012','1.25']);
  assert.equal(p.workbooks[0].sheets[2].columns.length,0);
});
test('wide tables use Excel-style AA/AB identifiers without dropping columns',async()=>{
  const header=Array.from({length:28},(_,i)=>`value_${i}`),data=Array.from({length:28},(_,i)=>i);
  const p=await importTabularFile(excel([['Wide',[header,data]]]));checkDataOnly(p);
  assert.equal(first(p).columns.length,28);assert.equal(first(p).columns[25].shortName,'Z');
  assert.equal(first(p).columns[26].shortName,'AA');assert.equal(first(p).columns[27].shortName,'AB');
  assert.equal(first(p).columns[27].values[0],27);
});
test('Excel date display, booleans, errors and formula cache are not coerced into invented numbers',async()=>{
  const sheet=XLSX.utils.aoa_to_sheet([['Date','Cached','Uncached','Boolean','Error']]);
  sheet.A2={t:'d',v:new Date('2024-01-02T00:00:00.000Z'),z:'yyyy-mm-dd'};
  sheet.B2={t:'n',v:3,f:'1+2'};sheet.C2={t:'n',f:'3+4'};sheet.D2={t:'b',v:true};sheet.E2={t:'e',v:7};sheet['!ref']='A1:E2';
  const p=await importTabularFile(excel([['Cells',sheet]]));checkDataOnly(p);
  assert.deepEqual(first(p).columns.map(c=>c.values[0]),['2024-01-02',3,'=3+4','TRUE','#DIV/0!']);
  assert.ok(p.tabularImportWarnings.some(w=>w.includes('未重新计算')));assert.ok(p.tabularImportWarnings.some(w=>w.includes('无缓存')));
});
test('UTF-16 BOM tab-separated data is supported; invalid UTF-8 fails clearly',async()=>{
  const text=Buffer.concat([Buffer.from([255,254]),Buffer.from('横轴\t纵轴\r\n1\t2\r\n3\t4','utf16le')]);
  const p=await importTabularFile(new File([text],'unicode.tsv'));checkDataOnly(p);
  assert.equal(first(p).columns[0].longName,'横轴');assert.deepEqual(first(p).columns[1].values,[2,4]);
  await assert.rejects(()=>importTabularFile(new File([Uint8Array.from([255,1,2])],'bad.csv')),/编码/);
});
test('sparse large sheets preserve row positions without spread-argument overflow',async()=>{
  const sheet={A1:{t:'n',v:1},B1:{t:'n',v:2},A150000:{t:'n',v:3},B150000:{t:'n',v:4},'!ref':'A1:B150000'};
  const p=await importTabularFile(excel([['Large',sheet]]));checkDataOnly(p);
  assert.equal(first(p).columns[0].values.length,150000);assert.equal(first(p).columns[0].values[1],null);
  assert.equal(first(p).columns[0].values[149999],3);assert.equal(first(p).columns[1].values[149999],4);
});
test('legacy XLS tabular values and Unicode headers import without a sample-specific path',async()=>{
  const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['位置','响应'],[1,10],[2,20]]),'旧格式');
  const file=new File([XLSX.write(book,{bookType:'biff8',type:'array'})],'unrelated-legacy.xls');
  const p=await importTabularFile(file);checkDataOnly(p);assert.equal(first(p).name,'旧格式');
  assert.equal(first(p).columns[0].longName,'位置');assert.deepEqual(first(p).columns[1].values,[10,20]);
});
