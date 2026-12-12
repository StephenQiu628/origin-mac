import type {
  CurvePlot,
  DataColumn,
  GraphPage,
  OriginProject,
  Workbook,
} from '../types/origin';
import { validateOriginProject } from './projectValidation';
import { worksheetCellExportValue } from './opjuCellStatus';

export interface CurveMigrationSummary {
  curveId: string;
  curveName: string;
  plotType: CurvePlot['plotType'];
  color: string;
  useRightY: boolean;
  hasXErr: boolean;
  hasYErr: boolean;
  recoveredFields: string[];
  defaultFields: string[];
}

export interface GraphMigrationSummary {
  graphId: string;
  graphName: string;
  layerCount: number;
  dualY: boolean;
  reversedAxes: string[];
  logAxes: string[];
  hasAxisTitles: boolean;
  curves: CurveMigrationSummary[];
}

export interface OpjuMigrationSummary {
  workbooks: number;
  sheets: number;
  columns: number;
  numericCells: number;
  textCells: number;
  unresolvedCells: number;
  storedResults: number;
  pendingReferences: number;
  graphs: GraphMigrationSummary[];
  totalCurves: number;
  styleRecoveredCurves: number;
}

const FIELD_LABELS: Record<string, string> = {
  plotType: '图型',
  color: '颜色',
  symbolShape: '符号形状',
  lineWidthPt: '线宽',
  symbolSizePt: '符号大小',
  lineWidth: '线宽',
  symbolSize: '符号大小',
  lineStyle: '线型',
  connectMode: '连线方式',
  symbolInterior: '符号填充',
  symbolFillColor: '符号填充色',
  symbolEdgeWidth: '符号边框宽',
};

export function formatOpjuFieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field;
}

/** Summarizes how much data & graph formatting was migrated from the OPJU binary vs display defaults. */
export function summarizeOpjuMigration(project: OriginProject): OpjuMigrationSummary {
  let sheets = 0;
  let columns = 0;
  let numericCells = 0;
  let textCells = 0;
  let unresolvedCells = 0;
  let storedResults = 0;
  let pendingReferences = 0;

  for (const wb of project.workbooks) {
    sheets += wb.sheets.length;
    for (const sh of wb.sheets) {
      columns += sh.columns.length;
      for (const col of sh.columns) {
        for (const v of col.values) {
          if (typeof v === 'number') numericCells++;
          else if (typeof v === 'string') textCells++;
        }
        unresolvedCells += col.unresolvedRows?.length ?? 0;
        for (const ref of col.opjuSource?.pendingReferences ?? []) {
          if (ref.storedResult) storedResults++;
          else pendingReferences++;
        }
      }
    }
  }

  let totalCurves = 0;
  let styleRecoveredCurves = 0;
  const graphs: GraphMigrationSummary[] = project.graphs.map((g) => {
    const reversedAxes: string[] = [];
    const logAxes: string[] = [];
    let dualY = false;
    let hasAxisTitles = false;
    const curves: CurveMigrationSummary[] = [];

    g.layers.forEach((ly, idx) => {
      const prefix = g.layers.length > 1 ? `L${idx + 1} ` : '';
      if (ly.y2Axis) dualY = true;
      if (ly.xAxis.reversed) reversedAxes.push(`${prefix}X`);
      if (ly.yAxis.reversed) reversedAxes.push(`${prefix}Y`);
      if (ly.y2Axis?.reversed) reversedAxes.push(`${prefix}Y2`);
      if (ly.xAxis.scale !== 'linear') logAxes.push(`${prefix}X(${ly.xAxis.scale})`);
      if (ly.yAxis.scale !== 'linear') logAxes.push(`${prefix}Y(${ly.yAxis.scale})`);
      if (ly.y2Axis && ly.y2Axis.scale !== 'linear') logAxes.push(`${prefix}Y2(${ly.y2Axis.scale})`);
      if (ly.xAxis.title || ly.yAxis.title || ly.y2Axis?.title) hasAxisTitles = true;

      for (const cv of ly.curves) {
        totalCurves++;
        const recoveredKeys = cv.opjuSource ? Object.keys(cv.opjuSource.recovered) : [];
        if (recoveredKeys.length > 0) styleRecoveredCurves++;
        curves.push({
          curveId: cv.id,
          curveName: cv.name,
          plotType: cv.plotType,
          color: cv.color,
          useRightY: Boolean(cv.useRightY),
          hasXErr: Boolean(cv.xErrColId),
          hasYErr: Boolean(cv.yErrColId),
          recoveredFields: recoveredKeys.map(formatOpjuFieldLabel),
          defaultFields: (cv.opjuSource?.unresolvedFields ?? []).map(formatOpjuFieldLabel),
        });
      }
    });

    return {
      graphId: g.id,
      graphName: g.name,
      layerCount: g.layers.length,
      dualY,
      reversedAxes,
      logAxes,
      hasAxisTitles,
      curves,
    };
  });

  return {
    workbooks: project.workbooks.length,
    sheets,
    columns,
    numericCells,
    textCells,
    unresolvedCells,
    storedResults,
    pendingReferences,
    graphs,
    totalCurves,
    styleRecoveredCurves,
  };
}

/**
 * Creates a clean, editable working copy of an OPJU read-only workbook (and clones any
 * graphs bound to it, re-pointing curve references to the new editable sheets/columns).
 * Original OPJU verification workbooks remain untouched for provenance inspection.
 */
export function createEditableMigrationCopy(
  project: OriginProject,
  workbookId: string,
  stamp = Date.now()
): { project: OriginProject; newWorkbookId: string; newGraphIds: string[] } {
  const sourceWb = project.workbooks.find((w) => w.id === workbookId);
  if (!sourceWb) {
    throw new Error(`找不到工作簿 (${workbookId})`);
  }

  const existingIds = new Set<string>([
    ...project.workbooks.map((w) => w.id),
    ...project.graphs.map((g) => g.id),
    ...project.matrices.map((m) => m.id),
    ...project.notes.map((n) => n.id),
    ...(project.assets ?? []).map((a) => a.id),
  ]);

  const uniqueId = (base: string): string => {
    let candidate = base;
    let seq = 1;
    while (existingIds.has(candidate)) {
      candidate = `${base}_${seq++}`;
    }
    existingIds.add(candidate);
    return candidate;
  };

  const newWorkbookId = uniqueId(`${sourceWb.id}_edit_${stamp}`);
  const sheetIdMap = new Map<string, string>();
  const colIdMap = new Map<string, string>();

  const clonedSheets = sourceWb.sheets.map((sheet, sIdx) => {
    const newSheetId = `${newWorkbookId}_sh_${sIdx + 1}`;
    sheetIdMap.set(sheet.id, newSheetId);
    const clonedCols: DataColumn[] = sheet.columns.map((col, cIdx) => {
      const newColId = `${newSheetId}_col_${cIdx + 1}`;
      colIdMap.set(col.id, newColId);
      const storedByRow = new Map<number, number | string | null>();
      for (const ref of col.opjuSource?.pendingReferences ?? []) {
        if (ref.storedResult) {
          storedByRow.set(ref.rowIndex, ref.storedResult.value);
        }
      }
      const migratedValues = col.values.map((_, rIdx) => worksheetCellExportValue(col, rIdx));
      return {
        id: newColId,
        shortName: col.shortName,
        longName: col.longName,
        units: col.units,
        comments: col.comments,
        parameters: [...col.parameters],
        formula: col.formula,
        designation: col.designation,
        ...(col.groupIndex !== undefined ? { groupIndex: col.groupIndex } : {}),
        values: migratedValues,
        maskedRows: [...col.maskedRows],
        originalValues: [...migratedValues],
        originalMetadata: {
          longName: col.longName,
          units: col.units,
          comments: col.comments,
          parameters: [...col.parameters],
        },
        metadata: {
          ...structuredClone(col.metadata ?? {}),
          originmacMigration: {
            sourceWorkbookId: sourceWb.id, sourceSheetId: sheet.id, sourceColumnId: col.id,
            unresolvedRows: [...(col.unresolvedRows ?? [])],
            unresolvedMetadata: [...(col.opjuSource?.unresolvedMetadata ?? [])],
            storedResultRows: [...storedByRow.keys()],
          },
        },
      };
    });
    return {
      id: newSheetId,
      name: sheet.name,
      columns: clonedCols,
      ...(sheet.longName !== undefined ? { longName: sheet.longName } : {}),
      ...(sheet.comments !== undefined ? { comments: sheet.comments } : {}),
      ...(sheet.metadata ? { metadata: structuredClone(sheet.metadata) } : {}),
    };
  });

  const editableWorkbook: Workbook = {
    id: newWorkbookId,
    name: `${sourceWb.name}_Editable`,
    longName: sourceWb.longName ? `${sourceWb.longName}（可编辑工作副本）` : `${sourceWb.name}（可编辑工作副本）`,
    folderId: sourceWb.folderId,
    activeSheetId: sheetIdMap.get(sourceWb.activeSheetId) ?? clonedSheets[0]?.id ?? '',
    sheets: clonedSheets,
    ...(sourceWb.comments !== undefined ? { comments: sourceWb.comments } : {}),
    ...(sourceWb.metadata ? { metadata: structuredClone(sourceWb.metadata) } : {}),
  };

  // Clone graphs that reference this workbook and rebind matching curves to the editable copy
  const clonedGraphs: GraphPage[] = [];
  for (const graph of project.graphs) {
    const usesWorkbook = graph.layers.some((ly) =>
      ly.curves.some((cv) => cv.workbookId === workbookId)
    );
    if (!usesWorkbook) continue;

    const newGraphId = uniqueId(`${graph.id}_edit_${stamp}`);
    const layerIdMap = new Map<string, string>();
    const clonedLayers = graph.layers.map((ly, lIdx) => {
      const newLayerId = `${newGraphId}_ly_${lIdx + 1}`;
      layerIdMap.set(ly.id, newLayerId);
      return {
        ...structuredClone(ly),
        id: newLayerId,
        name: ly.name.replace(/（部分恢复）/, '（可编辑）').replace(/，部分恢复）/, '，可编辑）'),
        curves: ly.curves.map((cv, cIdx) => {
          const isBoundToWb = cv.workbookId === workbookId;
          const nextCurve: CurvePlot = {
            ...structuredClone(cv),
            id: `${newLayerId}_cv_${cIdx + 1}`,
            workbookId: isBoundToWb ? newWorkbookId : cv.workbookId,
            sheetId: isBoundToWb ? sheetIdMap.get(cv.sheetId) ?? cv.sheetId : cv.sheetId,
            xColId: isBoundToWb ? colIdMap.get(cv.xColId) ?? cv.xColId : cv.xColId,
            yColId: isBoundToWb ? colIdMap.get(cv.yColId) ?? cv.yColId : cv.yColId,
            ...(cv.xErrColId
              ? { xErrColId: isBoundToWb ? colIdMap.get(cv.xErrColId) ?? cv.xErrColId : cv.xErrColId }
              : {}),
            ...(cv.yErrColId
              ? { yErrColId: isBoundToWb ? colIdMap.get(cv.yErrColId) ?? cv.yErrColId : cv.yErrColId }
              : {}),
          };
          delete nextCurve.opjuSource;
          return nextCurve;
        }),
      };
    });

    clonedGraphs.push({
      ...structuredClone(graph),
      id: newGraphId,
      name: `${graph.name}_Editable`,
      longName: `${graph.name}（已迁移可编辑副本）`,
      activeLayerId: layerIdMap.get(graph.activeLayerId) ?? clonedLayers[0].id,
      layers: clonedLayers,
    });
  }

  const newGraphIds = clonedGraphs.map((g) => g.id);
  const newTabs = [
    ...clonedGraphs.map((g) => ({ id: g.id, kind: 'graph' as const })),
    { id: newWorkbookId, kind: 'workbook' as const },
  ];

  const nextProject: OriginProject = {
    ...project,
    workbooks: [...project.workbooks, editableWorkbook],
    graphs: [...project.graphs, ...clonedGraphs],
    openTabs: [...project.openTabs, ...newTabs],
    activeWindowId: newGraphIds[0] ?? newWorkbookId,
    splitSecondaryWindowId: newGraphIds[0] ? newWorkbookId : project.splitSecondaryWindowId,
  };

  validateOriginProject(nextProject);
  return { project: nextProject, newWorkbookId, newGraphIds };
}
