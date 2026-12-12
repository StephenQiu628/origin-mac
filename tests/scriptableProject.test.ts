import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readProject, serializeProject, assetFromFile, assetBytes } from '../src/core/projectFile.ts';
import { importTabularFile } from '../src/core/opjuParser.ts';
import { SCIENTIFIC_TEMPLATES, buildEmptyOriginProject } from '../src/templates/scientificTemplates.ts';

const python = (code: string, input?: string) => execFileSync('python3', ['-c', code], {
  cwd: process.cwd(), env: { ...process.env, PYTHONPATH: 'python' }, input, encoding: 'utf8',
});
const fixture = () => python('import json; from examples.create_project import make_project; print(json.dumps(make_project().data, ensure_ascii=False))');

test('Python -> app importer -> editable state -> app save -> Python preserves data, metadata, bindings and assets', async () => {
  const original = JSON.parse(fixture());
  const project = await importTabularFile(new File([JSON.stringify(original)], 'python.omac'));
  const column = project.workbooks[0].sheets[0].columns[1];
  column.values[1] = 19.25;
  column.units = 'new unit';
  project.assets![0].comments = '界面修改后的图片注释';
  Reflect.set(project, 'extension', { nested: ['未知字段', true, null] });
  const saved = await serializeProject(project);
  const returned = JSON.parse(python('import sys,json; from originmac import Project; print(json.dumps(Project.from_dict(json.load(sys.stdin)).data,ensure_ascii=False))', saved));
  assert.equal(returned.workbooks[0].sheets[0].columns[1].values[1], 19.25);
  assert.equal(returned.workbooks[0].sheets[0].columns[1].originalValues[1], 18.2);
  assert.equal(returned.workbooks[0].sheets[0].columns[1].units, 'new unit');
  assert.equal(returned.workbooks[0].sheets[0].columns[1].originalMetadata.units, '%');
  assert.deepEqual(returned.graphs, original.graphs);
  assert.equal(returned.assets[0].data, original.assets[0].data);
  assert.equal(returned.assets[0].comments, '界面修改后的图片注释');
  assert.deepEqual(returned.extension, { nested: ['未知字段', true, null] });
  assert.equal(returned.workbooks[0].sheets[0].columns[1].values[3], null);
});

test('legacy desktop projects and all templates are readable by Python', async () => {
  for (const project of [buildEmptyOriginProject(), ...SCIENTIFIC_TEMPLATES.map((t) => t.build())]) {
    const saved = await serializeProject(project);
    assert.equal(python('import sys,json; from originmac import Project; p=Project.from_dict(json.load(sys.stdin)); print(p.data["name"])', saved).trim(), project.name);
  }
});

test('legacy .omac loads as v1 without losing unfamiliar fields', async () => {
  const project = buildEmptyOriginProject();
  Reflect.set(project, 'vendorData', { untouched: [1, 'α', null] });
  const migrated = await readProject(JSON.stringify(project));
  assert.equal(migrated.schemaVersion, 1);
  assert.deepEqual(Reflect.get(migrated, 'vendorData'), { untouched: [1, 'α', null] });
});

test('future versions, malformed files and corrupt asset bytes fail before rendering', async () => {
  const original = JSON.parse(fixture());
  for (const value of [null, {}, { ...original, schemaVersion: 2 }, { ...original, format: 'other' }]) {
    await assert.rejects(readProject(JSON.stringify(value)));
  }
  original.assets[0].sha256 = '0'.repeat(64);
  await assert.rejects(readProject(JSON.stringify(original)), /SHA-256/);
});

test('browser image importer retains exact PNG/TIFF/PDF/SVG and other bytes', async () => {
  const bytes = new Uint8Array(Array.from({ length: 100_001 }, (_, i) => i % 256));
  for (const extension of ['png','tiff','pdf','svg','eps','webp','jpg']) {
    const asset = await assetFromFile(new File([bytes], `sample.${extension}`), 'fld_root');
    assert.deepEqual(assetBytes(asset), bytes);
    const project = buildEmptyOriginProject();
    project.assets = [asset];
    const reopened = await readProject(await serializeProject(project));
    assert.deepEqual(assetBytes(reopened.assets![0]), bytes);
  }
});

test('duplicate attachment IDs and invalid data types are rejected', async () => {
  const p = JSON.parse(fixture());
  p.assets.push(p.assets[0]);
  await assert.rejects(readProject(JSON.stringify(p)), /重复/);
  p.assets.pop(); p.workbooks[0].sheets[0].columns[0].originalValues = [true];
  await assert.rejects(readProject(JSON.stringify(p)), /originalValues/);
});


test('metadata nonfinite values cannot silently serialize as null', async () => {
  const p = buildEmptyOriginProject();
  p.metadata = { calibration: Infinity };
  await assert.rejects(serializeProject(p), /Infinity/);
});
