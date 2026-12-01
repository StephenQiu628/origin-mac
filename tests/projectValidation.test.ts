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
