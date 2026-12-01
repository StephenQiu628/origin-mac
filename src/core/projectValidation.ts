import type { OriginProject } from '../types/origin';

type ObjectValue = Record<string, unknown>;

function invalid(path: string, reason: string): never {
  throw new Error(`工程文件无效：${path} ${reason}`);
}

function object(value: unknown, path: string): ObjectValue {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid(path, '必须是对象');
  return value as ObjectValue;
}

function array(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) invalid(path, '必须是数组');
  return value;
}

function text(value: unknown, path: string, nonempty = false): string {
  if (typeof value !== 'string' || (nonempty && !value.trim())) invalid(path, '必须是有效字符串');
  return value;
}

function number(value: unknown, path: string, minimum = -Infinity): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum) invalid(path, '必须是范围内的有限数值');
  return value;
}

function positive(value: unknown, path: string): number {
  const result = number(value, path, 0);
  if (result === 0) invalid(path, '必须大于零');
  return result;
}

function integer(value: unknown, path: string, minimum = 0): number {
  const result = number(value, path, minimum);
  if (!Number.isSafeInteger(result)) invalid(path, '必须是整数');
  return result;
}

function boolean(value: unknown, path: string): void {
  if (typeof value !== 'boolean') invalid(path, '必须是布尔值');
}

function choice(value: unknown, choices: readonly string[], path: string): void {
  if (typeof value !== 'string' || !choices.includes(value)) invalid(path, `不属于支持的选项 (${choices.join(', ')})`);
}

function fields(value: ObjectValue, names: string[], path: string, check: (value: unknown, path: string) => unknown): void {
  for (const name of names) check(value[name], `${path}.${name}`);
}

function optional(value: ObjectValue, names: string[], path: string, check: (value: unknown, path: string) => unknown): void {
  for (const name of names) if (value[name] !== undefined) check(value[name], `${path}.${name}`);
}

function id(value: ObjectValue, seen: Set<string>, path: string): string {
  const key = text(value.id, `${path}.id`, true);
  if (seen.has(key)) invalid(`${path}.id`, `重复 (${key})`);
  seen.add(key);
  return key;
}

function reference(value: unknown, targets: ReadonlySet<string>, path: string, allowEmpty = false): string {
  const key = text(value, path);
  if (!(allowEmpty && key === '') && !targets.has(key)) invalid(path, `引用不存在的对象 (${key})`);
  return key;
}

function range(value: ObjectValue, minKey: string, maxKey: string, path: string): void {
  const min = number(value[minKey], `${path}.${minKey}`);
  const max = number(value[maxKey], `${path}.${maxKey}`);
  if (min >= max) invalid(path, `${minKey} 必须小于 ${maxKey}；反向轴请使用 reversed`);
}

function axis(value: unknown, path: string): void {
  const a = object(value, path);
  fields(a, ['title', 'color'], path, text);
  choice(a.scale, ['linear', 'log10', 'ln'], `${path}.scale`);
  range(a, 'min', 'max', path);
  if (a.scale !== 'linear' && (a.min as number) <= 0) invalid(`${path}.min`, '对数轴下界必须大于零');
  fields(a, ['autoRange', 'showLine', 'showOppositeLine', 'showLabels', 'showMajorGrid', 'showMinorGrid'], path, boolean);
  optional(a, ['reversed'], path, boolean);
  integer(a.minorTicks, `${path}.minorTicks`);
  number(a.lineWidth, `${path}.lineWidth`, 0);
  optional(a, ['majorStep'], path, positive);
  for (const key of ['tickDir', 'oppositeTickDir']) choice(a[key], ['in', 'out', 'both', 'none'], `${path}.${key}`);
  choice(a.tickFormat, ['auto', 'scientific_sup', 'fixed_1', 'fixed_2', 'eng'], `${path}.tickFormat`);
  if (a.axisBreak !== undefined) {
    const b = object(a.axisBreak, `${path}.axisBreak`);
    boolean(b.enabled, `${path}.axisBreak.enabled`);
    fields(b, ['from', 'to', 'positionPct'], `${path}.axisBreak`, number);
    if (b.enabled) {
      range(b, 'from', 'to', `${path}.axisBreak`);
      if ((b.from as number) <= (a.min as number) || (b.to as number) >= (a.max as number)) invalid(`${path}.axisBreak`, '断轴必须位于坐标范围内部');
      if ((b.positionPct as number) <= 0 || (b.positionPct as number) >= 100) invalid(`${path}.axisBreak.positionPct`, '必须位于 0 与 100 之间');
    }
  }
}

/** Validate without mutating, repairing, or discarding unrecognized project metadata. */
export function validateOriginProject(input: unknown): asserts input is OriginProject {
  const p = object(input, 'project');
  if (p.tabularImportWarnings !== undefined) {
    array(p.tabularImportWarnings, 'tabularImportWarnings').forEach((value, index) => text(value, `tabularImportWarnings[${index}]`));
  }
  fields(p, ['id', 'name', 'activeFolderId', 'activeWindowId'], 'project', text);
  optional(p, ['sourceFileName'], 'project', text);
  const folders = array(p.folders, 'folders');
  const folderIds = new Set<string>();
  const parents = new Map<string, string | null>();
  folders.forEach((value, i) => {
    const path = `folders[${i}]`, folder = object(value, path);
    const key = id(folder, folderIds, path);
    text(folder.name, `${path}.name`); boolean(folder.expanded, `${path}.expanded`);
    const parent = folder.parentId === null ? null : text(folder.parentId, `${path}.parentId`, true);
    parents.set(key, parent);
  });
  for (const [key, parent] of parents) if (parent !== null && !folderIds.has(parent)) invalid(`folder(${key}).parentId`, '父目录不存在');
  const checked = new Set<string>();
  for (const start of folderIds) {
    const chain = new Set<string>();
    let current: string | null = start;
    while (current !== null && !checked.has(current)) {
      if (chain.has(current)) invalid(`folder(${current})`, '目录存在循环引用');
      chain.add(current); current = parents.get(current) ?? null;
    }
    for (const key of chain) checked.add(key);
  }
  reference(p.activeFolderId, folderIds, 'activeFolderId', folders.length === 0);

  const windowIds = new Set<string>();
  const windowKinds = new Map<string, string>();
  const collections = new Map<string, ObjectValue[]>();
  for (const [collection, kind] of [['workbooks', 'workbook'], ['graphs', 'graph'], ['matrices', 'matrix'], ['notes', 'note']]) {
    const items = array(p[collection], collection).map((value, i) => {
      const path = `${collection}[${i}]`, item = object(value, path);
      const key = id(item, windowIds, path); windowKinds.set(key, kind);
      fields(item, ['name', 'longName'], path, text);
      reference(item.folderId, folderIds, `${path}.folderId`);
      return item;
    });
    collections.set(collection, items);
  }
  const workbookColumns = new Map<string, Map<string, Set<string>>>();
  collections.get('workbooks')!.forEach((book, i) => {
    const path = `workbooks[${i}]`, sheets = array(book.sheets, `${path}.sheets`);
    const sheetIds = new Set<string>(), sheetColumns = new Map<string, Set<string>>();
    sheets.forEach((value, j) => {
      const sp = `${path}.sheets[${j}]`, sheet = object(value, sp);
      const sheetId = id(sheet, sheetIds, sp); text(sheet.name, `${sp}.name`);
      const columnIds = new Set<string>();
      array(sheet.columns, `${sp}.columns`).forEach((value, k) => {
        const cp = `${sp}.columns[${k}]`, column = object(value, cp);
        id(column, columnIds, cp);
        fields(column, ['shortName', 'longName', 'units', 'comments', 'formula'], cp, text);
        choice(column.designation, ['X', 'Y', 'yEr', 'xEr', 'Z', 'Label', 'None'], `${cp}.designation`);
        array(column.parameters, `${cp}.parameters`).forEach((v, n) => text(v, `${cp}.parameters[${n}]`));
        array(column.values, `${cp}.values`).forEach((v, n) => {
          if (v !== null && typeof v !== 'string') number(v, `${cp}.values[${n}]`);
        });
        array(column.maskedRows, `${cp}.maskedRows`).forEach((v, n) => integer(v, `${cp}.maskedRows[${n}]`));
        optional(column, ['groupIndex'], cp, integer);
      });
      sheetColumns.set(sheetId, columnIds);
    });
    reference(book.activeSheetId, sheetIds, `${path}.activeSheetId`, sheets.length === 0);
    workbookColumns.set(book.id as string, sheetColumns);
  });

  const paletteIds = ['origin_classic', 'nature_npg', 'science_aaas', 'acs_pub', 'okabe_ito', 'viridis', 'spectral_warm'];
  const matrixIds = new Set(collections.get('matrices')!.map((matrix) => matrix.id as string));
  collections.get('matrices')!.forEach((m, i) => {
    const path = `matrices[${i}]`;
    fields(m, ['xTitle', 'yTitle', 'zTitle'], path, text);
    for (const coordinate of ['x', 'y']) {
      range(m, `${coordinate}Min`, `${coordinate}Max`, path);
      choice(m[`${coordinate}Scale`], ['linear', 'log10'], `${path}.${coordinate}Scale`);
      if (m[`${coordinate}Scale`] === 'log10' && (m[`${coordinate}Min`] as number) <= 0) invalid(path, '对数矩阵范围必须为正');
    }
    const rows = integer(m.rows, `${path}.rows`), cols = integer(m.cols, `${path}.cols`);
    const values = array(m.values, `${path}.values`);
    if (values.length !== rows) invalid(`${path}.values`, '行数与 rows 不一致');
    values.forEach((row, r) => {
      const cells = array(row, `${path}.values[${r}]`);
      if (cells.length !== cols) invalid(`${path}.values[${r}]`, '列数与 cols 不一致');
      cells.forEach((value, c) => number(value, `${path}.values[${r}][${c}]`));
    });
    choice(m.palette, paletteIds, `${path}.palette`);
  });
  collections.get('notes')!.forEach((note, i) => fields(note, ['content', 'createdAt'], `notes[${i}]`, text));

  collections.get('graphs')!.forEach((g, i) => {
    const path = `graphs[${i}]`;
    choice(g.journalPreset, ['origin_classic', 'nature', 'acs', 'science', 'elsevier_serif'], `${path}.journalPreset`);
    choice(g.fontFamily, ['sans', 'serif'], `${path}.fontFamily`);
    fields(g, ['widthPx', 'heightPx', 'dpi', 'baseFontSize'], path, positive);
    text(g.backgroundColor, `${path}.backgroundColor`);
    const layers = array(g.layers, `${path}.layers`), layerIds = new Set<string>();
    if (layers.length === 0) invalid(`${path}.layers`, '图页至少需要一个图层');
    layers.forEach((value, j) => {
      const lp = `${path}.layers[${j}]`, layer = object(value, lp);
      id(layer, layerIds, lp); text(layer.name, `${lp}.name`);
      const bounds = object(layer.bounds, `${lp}.bounds`);
      fields(bounds, ['left', 'top'], `${lp}.bounds`, number);
      fields(bounds, ['width', 'height'], `${lp}.bounds`, positive);
      axis(layer.xAxis, `${lp}.xAxis`); axis(layer.yAxis, `${lp}.yAxis`);
      if (layer.y2Axis !== undefined) axis(layer.y2Axis, `${lp}.y2Axis`);
      optional(layer, ['isInset', 'showContourLines'], lp, boolean);
      optional(layer, ['contourLevels'], lp, positive);
      optional(layer, ['backgroundColor'], lp, text);
      if (layer.matrixSourceId !== undefined) reference(layer.matrixSourceId, matrixIds, `${lp}.matrixSourceId`, true);
      if (layer.zoomSourceRect !== undefined) {
        const zoom = object(layer.zoomSourceRect, `${lp}.zoomSourceRect`);
        boolean(zoom.enabled, `${lp}.zoomSourceRect.enabled`);
        fields(zoom, ['xMin', 'xMax', 'yMin', 'yMax'], `${lp}.zoomSourceRect`, number);
        if (zoom.enabled) { range(zoom, 'xMin', 'xMax', `${lp}.zoomSourceRect`); range(zoom, 'yMin', 'yMax', `${lp}.zoomSourceRect`); }
      }
      const legend = object(layer.legend, `${lp}.legend`);
      fields(legend, ['visible', 'framed', 'shadow'], `${lp}.legend`, boolean);
      fields(legend, ['xPct', 'yPct'], `${lp}.legend`, number);
      positive(legend.fontSize, `${lp}.legend.fontSize`); integer(legend.columns, `${lp}.legend.columns`, 1);
      text(legend.backgroundColor, `${lp}.legend.backgroundColor`);
      const curveIds = new Set<string>();
      array(layer.curves, `${lp}.curves`).forEach((value, k) => {
        const cp = `${lp}.curves[${k}]`, curve = object(value, cp);
        id(curve, curveIds, cp); fields(curve, ['name', 'color', 'workbookId', 'sheetId', 'xColId', 'yColId'], cp, text);
        const columns = workbookColumns.get(curve.workbookId as string)?.get(curve.sheetId as string);
        if (!columns) invalid(cp, '曲线引用的工作簿或工作表不存在');
        reference(curve.xColId, columns, `${cp}.xColId`); reference(curve.yColId, columns, `${cp}.yColId`);
        for (const key of ['xErrColId', 'yErrColId']) if (curve[key] !== undefined) reference(curve[key], columns, `${cp}.${key}`, true);
        choice(curve.plotType, ['line', 'scatter', 'line_symbol', 'column', 'area', 'stacked_offset', 'peak_fill'], `${cp}.plotType`);
        choice(curve.lineStyle, ['solid', 'dash', 'dot', 'dashdot'], `${cp}.lineStyle`);
        choice(curve.connectMode, ['straight', 'smooth', 'step'], `${cp}.connectMode`);
        choice(curve.symbolShape, ['none', 'square', 'circle', 'triangle_up', 'triangle_down', 'diamond', 'star', 'cross'], `${cp}.symbolShape`);
        fields(curve, ['visible', 'symbolHollow', 'fillArea'], cp, boolean);
        optional(curve, ['useRightY', 'isFittedCurve'], cp, boolean);
        fields(curve, ['lineWidth', 'symbolSize', 'errorBarCapWidth', 'errorBarLineWidth'], cp, (v, p) => number(v, p, 0));
        integer(curve.symbolSkip, `${cp}.symbolSkip`, 1);
        number(curve.yOffset, `${cp}.yOffset`);
        const opacity = number(curve.fillOpacity, `${cp}.fillOpacity`, 0);
        if (opacity > 1) invalid(`${cp}.fillOpacity`, '必须不大于 1');
        optional(curve, ['fillBaselineY'], cp, number); optional(curve, ['barWidthPct'], cp, positive);
      });
      const annotationIds = new Set<string>();
      array(layer.annotations, `${lp}.annotations`).forEach((value, k) => {
        const ap = `${lp}.annotations[${k}]`, annotation = object(value, ap);
        id(annotation, annotationIds, ap);
        choice(annotation.type, ['text', 'arrow', 'refline', 'fit_table', 'significance'], `${ap}.type`);
        fields(annotation, ['xPct', 'yPct'], ap, number);
        optional(annotation, ['x2Pct', 'y2Pct', 'dataX', 'dataY', 'dataX2'], ap, number);
        optional(annotation, ['fontSize'], ap, positive); optional(annotation, ['bold'], ap, boolean);
        optional(annotation, ['text', 'color', 'fitTableTitle'], ap, text);
        if (annotation.refAxis !== undefined) choice(annotation.refAxis, ['vertical', 'horizontal'], `${ap}.refAxis`);
        if (annotation.lineStyle !== undefined) choice(annotation.lineStyle, ['solid', 'dash', 'dot', 'dashdot'], `${ap}.lineStyle`);
        if (annotation.fitTableRows !== undefined) array(annotation.fitTableRows, `${ap}.fitTableRows`).forEach((row, r) => {
          fields(object(row, `${ap}.fitTableRows[${r}]`), ['label', 'value'], `${ap}.fitTableRows[${r}]`, text);
        });
      });
    });
    reference(g.activeLayerId, layerIds, `${path}.activeLayerId`);
  });

  const tabIds = new Set<string>();
  array(p.openTabs, 'openTabs').forEach((value, i) => {
    const path = `openTabs[${i}]`, tab = object(value, path);
    const key = id(tab, tabIds, path); reference(key, windowIds, `${path}.id`);
    if (tab.kind !== windowKinds.get(key)) invalid(`${path}.kind`, '标签类型与窗口不一致');
  });
  reference(p.activeWindowId, windowIds, 'activeWindowId', true);
  if (p.splitSecondaryWindowId !== null) reference(p.splitSecondaryWindowId, windowIds, 'splitSecondaryWindowId');
  if (p.opjuDiagnostics !== undefined) {
    const d = object(p.opjuDiagnostics, 'opjuDiagnostics');
    fields(d, ['fileName', 'magicHeader', 'formatVersion'], 'opjuDiagnostics', text);
    fields(d, ['fileSize', 'parsedWorkbooks', 'parsedColumns', 'parsedGraphs', 'parsedMatrices', 'parsedNotes'], 'opjuDiagnostics', integer);
    array(d.warnings, 'opjuDiagnostics.warnings').forEach((value, i) => text(value, `opjuDiagnostics.warnings[${i}]`));
    array(d.chunks, 'opjuDiagnostics.chunks').forEach((value, i) => {
      const path = `opjuDiagnostics.chunks[${i}]`, chunk = object(value, path);
      fields(chunk, ['index', 'length'], path, integer); fields(chunk, ['offsetHex', 'tag', 'summary'], path, text);
    });
  }
}
