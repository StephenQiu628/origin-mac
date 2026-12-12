import test from 'node:test';
import assert from 'node:assert/strict';
import { isOpjuVerificationSheet, opjuCellStatus, opjuMetadataStatus, opjuSheetPendingCounts, requireEditableWorksheet, worksheetCellExportValue, worksheetColumnExportLabel } from '../src/core/opjuCellStatus.ts';
import type { DataColumn, Worksheet } from '../src/types/origin.ts';
import { createEditableMigrationCopy } from '../src/core/opjuMigration.ts';
import { buildEmptyOriginProject } from '../src/templates/scientificTemplates.ts';

const column = (): DataColumn => ({
  id: 'a', shortName: 'A', longName: '', units: '', comments: '', parameters: [], formula: '', designation: 'Y',
  values: [1.2345678901234567, null, null, 'cell://Results.Value', 'embedding:Table'], maskedRows: [], unresolvedRows: [2],
  opjuSource: {
    rawDatasetName: 'Book1_A', recordOffset: 10, dataOffset: 30, dataEnd: 100, dataTypeCode: 0,
    firstRow: 0, lastRow: 5, capacity: 10,
    unresolvedRanges: [{ startRow: 2, rowCount: 1, sourceOffset: 40, sourceLength: 1, rawBytesHex: '64', encoding: 'scalar-0x64', reason: '未确认常量' }],
    pendingReferences: [{ rowIndex: 3, reference: 'cell://Results.Value', kind: 'cell-reference' }, { rowIndex: 4, reference: 'embedding:Table', kind: 'embedded-object' }], warnings: [],
  },
});

test('unknown and unevaluated references remain visibly distinct from actual blank and numeric cells', () => {
  const c = column();
  assert.equal(opjuCellStatus(c, 0), null);
  assert.equal(opjuCellStatus(c, 1), null);
  assert.equal(opjuCellStatus(c, 2)?.label, '未解析');
  assert.match(opjuCellStatus(c, 2)?.detail ?? '', /未确认常量.*0x28/);
  assert.equal(opjuCellStatus(c, 3)?.label, '未求值引用');
  assert.equal(opjuCellStatus(c, 4)?.label, '嵌入对象未恢复');
  assert.equal(opjuCellStatus(c, 99), null);
});

test('CSV values preserve full numbers and mark unknowns/references instead of exporting misleading blanks', () => {
  const c = column();
  assert.equal(worksheetCellExportValue(c, 0), 1.2345678901234567);
  assert.equal(worksheetCellExportValue(c, 1), null);
  assert.equal(worksheetCellExportValue(c, 2), '[OPJU_UNRESOLVED]');
  assert.equal(worksheetCellExportValue(c, 3), '[OPJU_UNEVALUATED] cell://Results.Value');
  assert.equal(worksheetCellExportValue(c, 4), '[OPJU_UNEVALUATED] embedding:Table');
});

test('source-backed worksheets retain the read-only verification boundary even when all values decode', () => {
  const c = column();
  const sheet: Worksheet = { id: 'sheet', name: 'Sheet1', columns: [c] };
  assert.deepEqual(opjuSheetPendingCounts(sheet), { unresolved: 1, references: 2 });
  assert.equal(isOpjuVerificationSheet(sheet), true);
  assert.throws(() => requireEditableWorksheet(sheet), /Windows Origin 对照/);
  c.values = [1, 2]; c.unresolvedRows = [];
  c.opjuSource!.pendingReferences = []; c.opjuSource!.unresolvedRanges = [];
  assert.equal(isOpjuVerificationSheet(sheet), true);
  delete c.opjuSource;
  assert.equal(isOpjuVerificationSheet(sheet), false);
  assert.doesNotThrow(() => requireEditableWorksheet(sheet));
  c.unresolvedRows = [1]; c.values[1] = null;
  assert.equal(isOpjuVerificationSheet(sheet), true);
});

test('unknown units remain explicit in both UI metadata and CSV headers, rather than confirmed unitless data', () => {
  const c = column();
  assert.equal(opjuMetadataStatus(c, 'units'), null);
  assert.equal(worksheetColumnExportLabel(c), 'A');
  c.opjuSource!.unresolvedMetadata = ['units']; c.opjuSource!.rawLabelText = 'label\r\n\0\n';
  assert.equal(opjuMetadataStatus(c, 'units')?.label, '未解析单位');
  assert.match(opjuMetadataStatus(c, 'units')?.detail ?? '', /\\u0000/);
  assert.equal(worksheetColumnExportLabel(c), 'A [OPJU_METADATA_UNRESOLVED:units]');
});

test('editable migration keeps unknowns and pending references distinct from genuine missing values', () => {
  const project = buildEmptyOriginProject();
  const source = column();
  project.workbooks = [{ id: 'source', name: 'Source', longName: '', folderId: project.activeFolderId,
    activeSheetId: 'sheet', sheets: [{ id: 'sheet', name: 'Sheet1', columns: [source] }] }];
  project.graphs = []; project.openTabs = [{ id: 'source', kind: 'workbook' }]; project.activeWindowId = 'source';
  project.splitSecondaryWindowId = null;
  const before = structuredClone(project);
  const migrated = createEditableMigrationCopy(project, 'source', 42);
  assert.deepEqual(project, before);
  const sheet = migrated.project.workbooks[1].sheets[0];
  assert.equal(isOpjuVerificationSheet(sheet), false);
  assert.deepEqual(sheet.columns[0].values, [1.2345678901234567, null, '[OPJU_UNRESOLVED]',
    '[OPJU_UNEVALUATED] cell://Results.Value', '[OPJU_UNEVALUATED] embedding:Table']);
  assert.deepEqual(sheet.columns[0].originalValues, sheet.columns[0].values);
  assert.deepEqual(sheet.columns[0].metadata?.originmacMigration, {
    sourceWorkbookId: 'source', sourceSheetId: 'sheet', sourceColumnId: 'a',
    unresolvedRows: [2], unresolvedMetadata: [], storedResultRows: [],
  });
});
