import type { OriginProject, Workbook } from '../types/origin';

/** An explicit table/column deletion also removes curves bound to deleted data. */
export function withWorkbooks(project: OriginProject, workbooks: Workbook[]): OriginProject {
  const columns = new Map(workbooks.map((book) => [book.id,
    new Map(book.sheets.map((sheet) => [sheet.id, new Set(sheet.columns.map((col) => col.id))]))]));
  return {
    ...project, workbooks,
    graphs: project.graphs.map((graph) => ({ ...graph, layers: graph.layers.map((layer) => ({
      ...layer,
      curves: layer.curves.filter((curve) => {
        const ids = columns.get(curve.workbookId)?.get(curve.sheetId);
        return ids?.has(curve.xColId) && ids.has(curve.yColId);
      }).map((curve) => {
        const ids = columns.get(curve.workbookId)!.get(curve.sheetId)!;
        return { ...curve,
          xErrColId: curve.xErrColId && ids.has(curve.xErrColId) ? curve.xErrColId : undefined,
          yErrColId: curve.yErrColId && ids.has(curve.yErrColId) ? curve.yErrColId : undefined,
        };
      }),
    })) })),
  };
}
