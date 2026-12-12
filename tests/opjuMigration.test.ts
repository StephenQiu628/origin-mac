import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeOpjuCurveStyle } from '../src/core/opjuCurveStyle.ts';
import { buildRecoveredGraphPages, type RecoveredDataset, type RecoveredObjectMetadata } from '../src/core/opjuParser.ts';
import { createEditableMigrationCopy, summarizeOpjuMigration } from '../src/core/opjuMigration.ts';
import { isOpjuVerificationSheet } from '../src/core/opjuCellStatus.ts';
import { validateOriginProject } from '../src/core/projectValidation.ts';
import { readProject, serializeProject } from '../src/core/projectFile.ts';
import type { OriginProject, Workbook } from '../src/types/origin.ts';

function makeCurveHeader(opts: {
  plotTypeCode: number;
  symbolCode?: number;
  lineWidth500?: number;
  symbolSize500?: number;
  fillColorRaw?: number;
  symbolColorRaw?: number;
  lineColorRaw?: number;
  colorControl?: number;
}): Uint8Array {
  const buf = new Uint8Array(519);
  const view = new DataView(buf.buffer);
  buf[76] = opts.plotTypeCode;
  buf[23] = opts.symbolCode ?? 0;
  view.setUint16(21, opts.lineWidth500 ?? 1000, true);
  view.setUint16(25, opts.symbolSize500 ?? 3000, true);
  view.setUint32(302, opts.fillColorRaw ?? 0, true);
  view.setUint32(306, opts.symbolColorRaw ?? 0, true);
  view.setUint32(362, opts.lineColorRaw ?? 0, true);
  buf[310] = opts.colorControl ?? 255;
  return buf;
}

test('decodeOpjuCurveStyle recovers column (203) and area (204) without mistaking symbol fill for area fill', () => {
  // https://docs.originlab.com/labtalk/ref/plot-type-ids/: 205 is High-Low-Close, not Area.
  assert.equal(decodeOpjuCurveStyle(makeCurveHeader({ plotTypeCode: 205 }), 1000, 64)?.recovered.plotType, undefined);
  const colHdr = makeCurveHeader({ plotTypeCode: 203, fillColorRaw: 0x01cc6622, lineWidth500: 750 });
  const colStyle = decodeOpjuCurveStyle(colHdr, 100, 64);
  assert.ok(colStyle);
  assert.equal(colStyle.recovered.plotType, 'column');
  assert.equal(colStyle.recovered.color, undefined);
  assert.equal(colStyle.recovered.lineWidthPt, 1.5);

  const areaHdr = makeCurveHeader({ plotTypeCode: 204, fillColorRaw: 0xfffffff7, lineColorRaw: 3 });
  const areaStyle = decodeOpjuCurveStyle(areaHdr, 200, 64);
  assert.ok(areaStyle);
  assert.equal(areaStyle.recovered.plotType, 'area');
  assert.equal(areaStyle.recovered.color, undefined);
});

test('buildRecoveredGraphPages migrates reversed axes (FTIR), ln scale, column/area, X/Y error bars, and verified axis titles', async () => {
  const wbId = 'wb_opju_1';
  const shId = `${wbId}_sheet_1`;
  const records: RecoveredDataset[] = [
    { offset: 100, dataOffset: 150, dataEnd: 200, rawName: 'Book1_A', book: 'Book1', colName: 'A', sheetIndex: 1, dataType: 0, firstRow: 0, lastRow: 3, capacity: 3, values: [4000, 2000, 400], unresolvedRows: [], unresolvedRanges: [], fpcBlocks: 1, warnings: [] },
    { offset: 300, dataOffset: 350, dataEnd: 400, rawName: 'Book1_B', book: 'Book1', colName: 'B', sheetIndex: 1, dataType: 0, firstRow: 0, lastRow: 3, capacity: 3, values: [0.2, 0.8, 0.4], unresolvedRows: [], unresolvedRanges: [], fpcBlocks: 1, warnings: [] },
    { offset: 500, dataOffset: 550, dataEnd: 600, rawName: 'Book1_C', book: 'Book1', colName: 'C', sheetIndex: 1, dataType: 0, firstRow: 0, lastRow: 3, capacity: 3, values: [15, 10, 12], unresolvedRows: [], unresolvedRanges: [], fpcBlocks: 1, warnings: [] },
    { offset: 700, dataOffset: 750, dataEnd: 800, rawName: 'Book1_D', book: 'Book1', colName: 'D', sheetIndex: 1, dataType: 0, firstRow: 0, lastRow: 3, capacity: 3, values: [0.02, 0.03, 0.02], unresolvedRows: [], unresolvedRanges: [], fpcBlocks: 1, warnings: [] },
  ];

  const workbooks: Workbook[] = [{
    id: wbId,
    name: 'Book1',
    longName: 'FTIR Spectra',
    folderId: 'fld_1',
    activeSheetId: shId,
    sheets: [{
      id: shId,
      name: 'FTIR',
      columns: [
        {
          id: 'col_opju_100', shortName: 'A', longName: 'Wavenumber', units: 'cm\\+(-1)', comments: '', parameters: [], formula: '', designation: 'X',
          values: [4000, 2000, 400], maskedRows: [], unresolvedRows: [],
          opjuSource: { rawDatasetName: 'Book1_A', recordOffset: 100, dataOffset: 150, dataEnd: 200, dataTypeCode: 0, firstRow: 0, lastRow: 3, capacity: 3, unresolvedRanges: [], pendingReferences: [], warnings: [] },
        },
        {
          id: 'col_opju_300', shortName: 'B', longName: 'Absorbance', units: 'a.u.', comments: 'PEBA Film', parameters: [], formula: '', designation: 'Y',
          values: [0.2, 0.8, 0.4], maskedRows: [], unresolvedRows: [],
          opjuSource: { rawDatasetName: 'Book1_B', recordOffset: 300, dataOffset: 350, dataEnd: 400, dataTypeCode: 0, firstRow: 0, lastRow: 3, capacity: 3, unresolvedRanges: [], pendingReferences: [], warnings: [] },
        },
        {
          id: 'col_opju_500', shortName: 'C', longName: 'X Err', units: '', comments: '', parameters: [], formula: '', designation: 'xEr',
          values: [15, 10, 12], maskedRows: [], unresolvedRows: [],
          opjuSource: { rawDatasetName: 'Book1_C', recordOffset: 500, dataOffset: 550, dataEnd: 600, dataTypeCode: 0, firstRow: 0, lastRow: 3, capacity: 3, unresolvedRanges: [], pendingReferences: [], warnings: [] },
        },
        {
          id: 'col_opju_700', shortName: 'D', longName: 'Y Err', units: '', comments: '', parameters: [], formula: '', designation: 'yEr',
          values: [0.02, 0.03, 0.02], maskedRows: [], unresolvedRows: [],
          opjuSource: { rawDatasetName: 'Book1_D', recordOffset: 700, dataOffset: 750, dataEnd: 800, dataTypeCode: 0, firstRow: 0, lastRow: 3, capacity: 3, unresolvedRanges: [], pendingReferences: [], warnings: [] },
        },
      ],
    }],
  }];

  const areaStyle = decodeOpjuCurveStyle(makeCurveHeader({ plotTypeCode: 204, fillColorRaw: 1, lineWidth500: 1000 }), 1000, 64)!;
  const metadata: RecoveredObjectMetadata = {
    windows: [{ offset: 900, length: 64, name: 'GraphFTIR', template: 'AREA', longName: 'FTIR Band', sheetNames: [], isWorkbook: false }],
    columns: [],
    graphLayers: [{
      offset: 950, length: 64, windowName: 'GraphFTIR', index: 1,
      x: [4000, 400, -500], // Reversed FTIR wavenumber axis!
      y: [0.1, 2.0, 0.5],
      xScaleCode: 0,
      yScaleCode: 7, // Natural log (ln)
    }],
    curveBindings: [
      { offset: 1000, length: 64, windowName: 'GraphFTIR', layerIndex: 1, xDataset: 'Book1_A', yDataset: 'Book1_B', kindCode: 204, style: areaStyle },
      { offset: 1100, length: 64, windowName: 'GraphFTIR', layerIndex: 1, xDataset: 'Book1_B', yDataset: 'Book1_C', kindCode: 233 },
      { offset: 1200, length: 64, windowName: 'GraphFTIR', layerIndex: 1, xDataset: 'Book1_B', yDataset: 'Book1_D', kindCode: 231 },
    ],
    warnings: [],
  };

  const warnings: string[] = [];
  const graphs = buildRecoveredGraphPages(workbooks, records, metadata, 'fld_1', warnings);
  assert.equal(graphs.length, 1);
  const g = graphs[0];
  assert.equal(g.dpi, 600);
  const ly = g.layers[0];
  assert.equal(ly.xAxis.min, 400);
  assert.equal(ly.xAxis.max, 4000);
  assert.equal(ly.xAxis.reversed, true);
  assert.equal(ly.xAxis.majorStep, 500);
  assert.equal(ly.xAxis.title, 'Wavenumber (cm\\+(-1))');
  assert.equal(ly.yAxis.scale, 'ln');
  assert.equal(ly.yAxis.title, 'Absorbance (a.u.)');
  assert.equal(ly.curves.length, 1);
  assert.equal(ly.curves[0].plotType, 'area');
  assert.equal(ly.curves[0].fillArea, true);
  assert.equal(ly.curves[0].opjuSource?.recovered.color, undefined);
  assert.ok(ly.curves[0].opjuSource?.unresolvedFields.includes('color'));
  assert.equal(ly.curves[0].xErrColId, 'col_opju_500');
  assert.equal(ly.curves[0].yErrColId, 'col_opju_700');

  const project: OriginProject = {
    id: 'proj_ftir',
    name: 'FTIR_Migration',
    folders: [{ id: 'fld_1', name: 'Root', parentId: null, expanded: true }],
    activeFolderId: 'fld_1',
    workbooks,
    graphs,
    matrices: [],
    notes: [],
    openTabs: [{ id: g.id, kind: 'graph' }, { id: wbId, kind: 'workbook' }],
    activeWindowId: g.id,
    splitSecondaryWindowId: wbId,
  };
  validateOriginProject(project);

  // Migration summary & one-click editable working copy
  const summary = summarizeOpjuMigration(project);
  assert.equal(summary.totalCurves, 1);
  assert.equal(summary.styleRecoveredCurves, 1);
  assert.deepEqual(summary.graphs[0].reversedAxes, ['X']);
  assert.deepEqual(summary.graphs[0].logAxes, ['Y(ln)']);
  assert.equal(summary.graphs[0].hasAxisTitles, true);

  const { project: cloned, newWorkbookId, newGraphIds } = createEditableMigrationCopy(project, wbId, 12345);
  assert.equal(cloned.workbooks.length, 2);
  assert.equal(cloned.graphs.length, 2);
  assert.equal(newGraphIds.length, 1);
  // Original remains read-only verification sheet
  assert.equal(isOpjuVerificationSheet(cloned.workbooks[0].sheets[0]), true);
  // Cloned copy is fully editable with originalValues snapshot and re-pointed graph curves
  const editableWb = cloned.workbooks.find((w) => w.id === newWorkbookId)!;
  assert.equal(isOpjuVerificationSheet(editableWb.sheets[0]), false);
  assert.deepEqual(editableWb.sheets[0].columns[0].originalValues, [4000, 2000, 400]);

  const editableGraph = cloned.graphs.find((gr) => gr.id === newGraphIds[0])!;
  const clonedCurve = editableGraph.layers[0].curves[0];
  assert.equal(clonedCurve.workbookId, newWorkbookId);
  assert.equal(clonedCurve.sheetId, editableWb.sheets[0].id);
  assert.equal(clonedCurve.xColId, editableWb.sheets[0].columns[0].id);
  assert.equal(clonedCurve.yColId, editableWb.sheets[0].columns[1].id);
  assert.equal(clonedCurve.xErrColId, editableWb.sheets[0].columns[2].id);
  assert.equal(clonedCurve.yErrColId, editableWb.sheets[0].columns[3].id);
  assert.equal(clonedCurve.opjuSource, undefined);
  assert.equal(editableGraph.layers[0].xAxis.reversed, true);
  assert.equal(editableGraph.layers[0].xAxis.title, 'Wavenumber (cm\\+(-1))');

  // Round-trip through .omac v1 serializer and reader
  const json = await serializeProject(cloned);
  const reloaded = await readProject(json);
  assert.equal(reloaded.graphs.length, 2);
  assert.equal(reloaded.workbooks.length, 2);
});
