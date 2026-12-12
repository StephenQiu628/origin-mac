import test from 'node:test';
import assert from 'node:assert/strict';
import { validateOriginProject } from '../src/core/projectValidation.ts';
import { buildEmptyOriginProject, SCIENTIFIC_TEMPLATES } from '../src/templates/scientificTemplates.ts';

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const graphProject = () => clone(SCIENTIFIC_TEMPLATES[0].build());

test('blank project and every built-in template survive their own JSON save round trip', () => {
  validateOriginProject(clone(buildEmptyOriginProject()));
  for (const template of SCIENTIFIC_TEMPLATES) {
    assert.doesNotThrow(() => validateOriginProject(clone(template.build())), template.id);
  }
});

test('ordinary JSON, missing arrays and malformed nested worksheets fail before render', () => {
  for (const value of [null, [], {}, { name: 'ordinary JSON' }]) assert.throws(() => validateOriginProject(value), /工程文件无效/);
  const missing = clone(buildEmptyOriginProject());
  Reflect.deleteProperty(missing, 'graphs');
  assert.throws(() => validateOriginProject(missing), /graphs/);
  const nested = clone(buildEmptyOriginProject());
  Reflect.set(nested.workbooks[0], 'sheets', {});
  assert.throws(() => validateOriginProject(nested), /sheets/);
  Reflect.set(nested.workbooks[0], 'sheets', [{ id: 's', name: 's', columns: null }]);
  assert.throws(() => validateOriginProject(nested), /columns/);
});

test('nonfinite numeric cells, objects and malformed masks are rejected while text/null survive', () => {
  const project = clone(buildEmptyOriginProject());
  const column = project.workbooks[0].sheets[0].columns[0];
  column.values = [null, '组A', 1.2345678901234567];
  validateOriginProject(project);
  for (const bad of [Infinity, NaN, true, {}]) {
    Reflect.set(column, 'values', [bad]);
    assert.throws(() => validateOriginProject(project), /values/);
  }
  column.values = [1]; column.maskedRows = [-1];
  assert.throws(() => validateOriginProject(project), /maskedRows/);
});

test('duplicate window, sheet and column IDs cannot silently alias data', () => {
  const project = clone(buildEmptyOriginProject());
  project.workbooks.push(clone(project.workbooks[0]));
  assert.throws(() => validateOriginProject(project), /重复/);
  project.workbooks.pop();
  const book = project.workbooks[0];
  book.sheets.push(clone(book.sheets[0]));
  assert.throws(() => validateOriginProject(project), /重复/);
  book.sheets.pop();
  book.sheets[0].columns.push(clone(book.sheets[0].columns[0]));
  assert.throws(() => validateOriginProject(project), /重复/);
});

test('folder parent cycles, missing folders and orphan tabs are rejected', () => {
  const project = clone(buildEmptyOriginProject());
  project.folders.push({ id: 'child', name: 'child', expanded: true, parentId: project.folders[0].id });
  project.folders[0].parentId = 'child';
  assert.throws(() => validateOriginProject(project), /循环/);
  project.folders[0].parentId = null;
  project.workbooks[0].folderId = 'missing';
  assert.throws(() => validateOriginProject(project), /folderId/);
  project.workbooks[0].folderId = project.folders[0].id;
  project.openTabs[0].id = 'missing';
  assert.throws(() => validateOriginProject(project), /openTabs/);
});

test('curve references must resolve to the selected workbook and sheet', () => {
  const project = graphProject();
  const curve = project.graphs[0].layers[0].curves[0];
  curve.yColId = 'missing-column';
  assert.throws(() => validateOriginProject(project), /yColId/);
  curve.sheetId = 'missing-sheet';
  assert.throws(() => validateOriginProject(project), /工作表不存在/);
});

test('critical graph dimensions and axis domains are checked without clamping scientific scales', () => {
  const project = graphProject(), graph = project.graphs[0], axis = graph.layers[0].xAxis;
  axis.scale = 'log10'; axis.min = 1e-30; axis.max = 1e-24; axis.axisBreak = undefined;
  validateOriginProject(project);
  axis.min = 0;
  assert.throws(() => validateOriginProject(project), /对数轴/);
  axis.scale = 'linear'; axis.min = 2; axis.max = 2;
  assert.throws(() => validateOriginProject(project), /min 必须小于 max/);
  axis.min = 0; axis.max = 2; graph.widthPx = 0;
  assert.throws(() => validateOriginProject(project), /widthPx/);
});

test('honest partial OPJU recovery may contain None columns and no graphs or open windows', () => {
  const project = clone(buildEmptyOriginProject());
  for (const column of project.workbooks[0].sheets[0].columns) column.designation = 'None';
  project.graphs = []; project.openTabs = []; project.activeWindowId = '';
  project.opjuDiagnostics = {
    fileName: 'partial.opju', fileSize: 12, magicHeader: 'CPYU', formatVersion: 'unknown',
    parsedWorkbooks: 1, parsedColumns: 2, parsedGraphs: 0, parsedMatrices: 0, parsedNotes: 0,
    chunks: [], warnings: ['Original plot metadata has not been recovered.'],
  };
  validateOriginProject(project);
  project.workbooks = [];
  validateOriginProject(project);
});

test('validation neither mutates valid project data nor drops unfamiliar metadata', () => {
  const project = clone(buildEmptyOriginProject());
  Reflect.set(project, 'futureMetadata', { untouched: [1, 2, 3] });
  const before = JSON.stringify(project);
  validateOriginProject(project);
  assert.equal(JSON.stringify(project), before);
});

function evidenceProject() {
  const project = clone(buildEmptyOriginProject());
  const column = project.workbooks[0].sheets[0].columns[0];
  column.values = [1.2345678901234567, null, null, 'cell://Results.Value'];
  column.unresolvedRows = [2];
  column.opjuSource = {
    rawDatasetName: 'Book1_A', recordOffset: 10, dataOffset: 30, dataEnd: 100, dataTypeCode: 0,
    firstRow: 0, lastRow: 4, capacity: 10, originalColumnIndex: 0,
    unresolvedRanges: [{ startRow: 2, rowCount: 1, sourceOffset: 40, sourceLength: 1, rawBytesHex: '64', encoding: 'scalar-0x64', reason: '未确认常量' }],
    pendingReferences: [{ rowIndex: 3, reference: 'cell://Results.Value', kind: 'cell-reference' }], warnings: ['未知不是空白'],
    unresolvedMetadata: ['units'], rawLabelText: 'label\r\n\0\n',
  };
  return project;
}

test('OMAC JSON round trip keeps unknown locations, raw byte evidence and pending references intact', () => {
  const project = evidenceProject(), saved = JSON.stringify(project), restored = JSON.parse(saved);
  validateOriginProject(restored);
  assert.deepEqual(restored.workbooks[0].sheets[0].columns[0], project.workbooks[0].sheets[0].columns[0]);
  assert.equal(JSON.stringify(restored), saved);
});

test('unknown row metadata cannot hide a value, point beyond the column or omit its evidence', () => {
  for (const mutate of [
    (c: ReturnType<typeof evidenceProject>['workbooks'][number]['sheets'][number]['columns'][number]) => { c.unresolvedRows = [0]; },
    (c: ReturnType<typeof evidenceProject>['workbooks'][number]['sheets'][number]['columns'][number]) => { c.unresolvedRows = [10]; },
    (c: ReturnType<typeof evidenceProject>['workbooks'][number]['sheets'][number]['columns'][number]) => { c.unresolvedRows = [2, 2]; },
    (c: ReturnType<typeof evidenceProject>['workbooks'][number]['sheets'][number]['columns'][number]) => { c.opjuSource!.unresolvedRanges = []; },
  ]) {
    const p = evidenceProject(); mutate(p.workbooks[0].sheets[0].columns[0]);
    assert.throws(() => validateOriginProject(p), /unresolved/);
  }
});

test('corrupt source boundaries, hex evidence and stale references fail before rendering', () => {
  const cases = [
    (p: ReturnType<typeof evidenceProject>) => { p.workbooks[0].sheets[0].columns[0].opjuSource!.dataEnd = 20; },
    (p: ReturnType<typeof evidenceProject>) => { p.workbooks[0].sheets[0].columns[0].opjuSource!.lastRow = 3; },
    (p: ReturnType<typeof evidenceProject>) => { p.workbooks[0].sheets[0].columns[0].opjuSource!.unresolvedRanges[0].rawBytesHex = 'G0'; },
    (p: ReturnType<typeof evidenceProject>) => { p.workbooks[0].sheets[0].columns[0].opjuSource!.unresolvedRanges[0].sourceOffset = 101; },
    (p: ReturnType<typeof evidenceProject>) => { p.workbooks[0].sheets[0].columns[0].values[3] = 'replaced'; },
    (p: ReturnType<typeof evidenceProject>) => { p.workbooks[0].sheets[0].columns[0].opjuSource!.pendingReferences = []; },
    (p: ReturnType<typeof evidenceProject>) => { Reflect.set(p.workbooks[0].sheets[0].columns[0].opjuSource!, 'rawLabelText', 1); },
    (p: ReturnType<typeof evidenceProject>) => { p.workbooks[0].sheets[0].columns[0].opjuSource!.unresolvedMetadata = ['units', 'units']; },
  ];
  for (const mutate of cases) {
    const p = evidenceProject(); mutate(p);
    assert.throws(() => validateOriginProject(p), /opjuSource/);
  }
});
