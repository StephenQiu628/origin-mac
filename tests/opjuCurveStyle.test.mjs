import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {decodeOriginColor,decodeOpjuCurveStyle} from '../src/core/opjuCurveStyle.ts';
import {parseOpjuArrayBuffer} from '../src/core/opjuParser.ts';
import {validateOriginProject} from '../src/core/projectValidation.ts';
test('curve style reads only complete records, actual color encodings, shape and point units',()=>{
  assert.equal(decodeOriginColor(0),'#000000');assert.equal(decodeOriginColor(1),'#ff0000');
  assert.equal(decodeOriginColor(0x01332211),'#112233');assert.equal(decodeOriginColor(0xfffffff7),undefined);
  assert.equal(decodeOriginColor(0x81010151),undefined);assert.equal(decodeOriginColor(24),undefined);
  const b=Buffer.alloc(519);b[76]=201;b[23]=1;b.writeUInt16LE(250,21);b.writeUInt16LE(4500,25);b[310]=255;
  const r=decodeOpjuCurveStyle(b,10,50);assert.deepEqual(r.recovered,{plotType:'scatter',symbolShape:'square',color:'#000000',lineWidthPt:0.5,symbolSizePt:9});
  assert.ok(r.unresolvedFields.includes('symbolInterior'));
  b[76]=202;b.writeUInt32LE(1,362);
  assert.equal(decodeOpjuCurveStyle(b,10,50).recovered.color,undefined);
  assert.ok(decodeOpjuCurveStyle(b,10,50).unresolvedFields.includes('color'));
  for(const n of [0,100,518,520])assert.equal(decodeOpjuCurveStyle(Buffer.alloc(n),0,10),null);
  b[76]=255;b[23]=100;b.writeUInt32LE(0xfffffff7,306);b.writeUInt16LE(65535,25);
  const unknown=decodeOpjuCurveStyle(b,10,50);for(const key of ['plotType','symbolShape','color','symbolSize'])assert.ok(unknown.unresolvedFields.includes(key));
});
test('kinetics restores all five visible graphs and their actual nine bindings, with black scatter and red fit',
  {skip:!process.env.ORIGINMAC_GLYCOLYSIS_FIXTURE&&'private source absent'},()=>{
    const b=readFileSync(process.env.ORIGINMAC_GLYCOLYSIS_FIXTURE),p=parseOpjuArrayBuffer(b.buffer.slice(b.byteOffset,b.byteOffset+b.length),'kinetics.opju').project;
    assert.equal(p.graphs.length,5);assert.equal(p.graphs.flatMap(g=>g.layers.flatMap(l=>l.curves)).length,9);
    const g=p.graphs.find(g=>g.name==='Graph5'),[points,fit]=g.layers[0].curves;
    assert.equal(points.plotType,'scatter');assert.equal(points.color,'#000000');assert.equal(points.symbolShape,'square');
    assert.equal(fit.plotType,'line');assert.equal(fit.color,'#ff0000');assert.equal(points.symbolSize,6); // 9 pt = 12 px diameter
    assert.equal(points.opjuSource.recovered.symbolSizePt,9);assert.equal(fit.opjuSource.recovered.lineWidthPt,.5);
    assert.notEqual(points.sheetId,fit.sheetId); // Both pairs keep their original sheet identities.
    const roundtrip=JSON.parse(JSON.stringify(p));validateOriginProject(roundtrip);
    assert.deepEqual(roundtrip.graphs,p.graphs);
    roundtrip.graphs[0].layers[0].curves[0].opjuSource.recovered.color='#abcdef';assert.throws(()=>validateOriginProject(roundtrip));
  });
