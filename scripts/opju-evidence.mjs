// Run: node --import ./scripts/opju-loader.mjs scripts/opju-evidence.mjs [file.opju] [--rust]
// Does not modify the input or write extracted private cell values to disk.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { recoverOpjuDatasets, parseOpjuArrayBuffer, extractXmlMetadata, recoverOpjuObjectMetadata } from '../src/core/opjuParser.ts';
const path = process.argv.slice(2).find(x=>!x.startsWith('--')) ?? fileURLToPath(new URL('../validation/fixtures/peba-original.opju',import.meta.url));
const bytes = readFileSync(path);
const records = recoverOpjuDatasets(bytes);
const metadata=recoverOpjuObjectMetadata(bytes,records);
const {project,embeddedPngs} = parseOpjuArrayBuffer(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),path.split('/').at(-1));
let hash=0xcbf29ce484222325n;
const numericBytes=[];
for(const record of records)for(const value of record.values)if(typeof value==='number') {
  const raw=Buffer.alloc(8);raw.writeDoubleLE(value);numericBytes.push(raw);
  for(const byte of raw)hash=BigInt.asUintN(64,(hash^BigInt(byte))*0x100000001b3n);
}
const metrics={columns:records.length,numeric:numericBytes.length,text:records.reduce((n,r)=>n+r.values.filter(v=>typeof v==='string').length,0),
  unresolved:records.reduce((n,r)=>n+r.unresolvedRows.length,0),fpc_blocks:records.reduce((n,r)=>n+r.fpcBlocks,0),numeric_fnv1a64:hash.toString(16).padStart(16,'0')};
let rustParity='not requested';
if(process.argv.includes('--rust')) {
  const crate=fileURLToPath(new URL('../crates/opju-core/Cargo.toml',import.meta.url));
  const child=spawnSync('cargo',['run','--offline','--quiet','--manifest-path',crate,'--example','inspect','--',path],{encoding:'utf8'});
  if(child.status!==0)throw new Error(child.stderr||'Rust inspector failed');
  const expected=Object.entries(metrics).map(([k,v])=>`${k}=${v}`).join(' ');
  if(child.stdout.trim()!==expected)throw new Error(`TS / Rust mismatch\n${expected}\n${child.stdout}`);
  rustParity='exact counts and all numeric IEEE-754 bytes hash agree';
}
console.log(JSON.stringify({source:{path,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')},metrics,
  numeric_sha256:createHash('sha256').update(Buffer.concat(numericBytes)).digest('hex'),rustParity,
  workbooks:project.workbooks.map(w=>({name:w.name,longName:w.longName,sheets:w.sheets.map(s=>({name:s.name,columns:s.columns.length,rows:Math.max(0,...s.columns.map(c=>c.values.length))}))})),
  emptyColumns:records.filter(r=>r.lastRow===0).length,xmlBlocks:extractXmlMetadata(bytes).length,
  chineseXmlBlocks:extractXmlMetadata(bytes).filter(x=>/[\u4e00-\u9fff]/.test(x.xml)).length,embeddedPngs:embeddedPngs.length,
  partiallyRestoredGraphs:project.graphs.length,renderedLayers:project.graphs.flatMap(g=>g.layers).length,dualYAxisViews:project.graphs.flatMap(g=>g.layers).filter(l=>l.y2Axis).length,fullyRestoredGraphs:0,restoredOriginalFolders:0,
  objectMetadata:{windows:metadata.windows,columns:metadata.columns.length,graphLayers:metadata.graphLayers,curveBindings:metadata.curveBindings},
  unresolvedByColumn:records.filter(r=>r.unresolvedRows.length).map(r=>({dataset:r.rawName,count:r.unresolvedRows.length,reasons:r.warnings})),
  independentlyVerifiedInOrigin:false},null,2));
