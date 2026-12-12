import type { OriginProject } from '../types/origin';
import { decodeOpjuCurveStyle } from './opjuCurveStyle';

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

function canonicalUlebBytes(value: number): number {
  let size = 1;
  while (value >= 128) {
    value = Math.floor(value / 128);
    size++;
  }
  return size;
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

function opjuColumnEvidence(column: ObjectValue, path: string, sourceBytes?: number): void {
  const values = column.values as unknown[];
  const unresolved = new Set<number>();
  if (column.unresolvedRows !== undefined) array(column.unresolvedRows, `${path}.unresolvedRows`).forEach((value, i) => {
    const row = integer(value, `${path}.unresolvedRows[${i}]`);
    if (row >= values.length || values[row] !== null) invalid(`${path}.unresolvedRows[${i}]`, '必须指向列中保留为 null 的未解析位置');
    if (unresolved.has(row)) invalid(`${path}.unresolvedRows[${i}]`, '行号重复');
    unresolved.add(row);
  });
  if (column.opjuSource === undefined) return;
  const sp = `${path}.opjuSource`, source = object(column.opjuSource, sp);
  text(source.rawDatasetName, `${sp}.rawDatasetName`, true);
  fields(source, ['recordOffset', 'dataOffset', 'dataEnd', 'dataTypeCode', 'firstRow', 'lastRow', 'capacity'], sp, integer);
  optional(source, ['originalColumnIndex'], sp, integer);
  optional(source, ['rawLabelText'], sp, text);
  if (source.unresolvedMetadata !== undefined) {
    const metadataFields = new Set<string>();
    array(source.unresolvedMetadata, `${sp}.unresolvedMetadata`).forEach((value, i) => {
      const key = text(value, `${sp}.unresolvedMetadata[${i}]`, true);
      if (metadataFields.has(key)) invalid(`${sp}.unresolvedMetadata[${i}]`, '字段重复');
      metadataFields.add(key);
    });
  }
  const recordOffset = source.recordOffset as number, dataOffset = source.dataOffset as number, dataEnd = source.dataEnd as number;
  if (recordOffset > dataOffset || dataOffset >= dataEnd) invalid(sp, '原始数据字节范围无效');
  if ((source.dataTypeCode as number) > 65535) invalid(`${sp}.dataTypeCode`, '超出原始类型字段范围');
  if ((source.firstRow as number) > (source.lastRow as number) || (source.lastRow as number) > (source.capacity as number) || source.lastRow !== values.length) invalid(sp, '原始行范围与保留的数据长度不一致');
  const covered = new Set<number>();
  array(source.unresolvedRanges, `${sp}.unresolvedRanges`).forEach((value, i) => {
    const rp = `${sp}.unresolvedRanges[${i}]`, r = object(value, rp);
    const start = integer(r.startRow, `${rp}.startRow`), count = integer(r.rowCount, `${rp}.rowCount`, 1);
    const offset = integer(r.sourceOffset, `${rp}.sourceOffset`), length = integer(r.sourceLength, `${rp}.sourceLength`, 1);
    if (start + count > values.length || !Number.isSafeInteger(start + count)) invalid(rp, '未解析范围越过列末尾');
    if (offset < dataOffset || offset + length > dataEnd || !Number.isSafeInteger(offset + length)) invalid(rp, '原始字节范围越过数据集边界');
    fields(r, ['encoding', 'reason'], rp, (v, p) => text(v, p, true));
    const hex = text(r.rawBytesHex, `${rp}.rawBytesHex`);
    if (!/^(?:[0-9a-fA-F]{2})+$/.test(hex)) invalid(`${rp}.rawBytesHex`, '必须是完整字节的十六进制字符串');
    optional(r, ['rawBytesTruncated'], rp, boolean);
    if (r.rawBytesTruncated ? hex.length / 2 >= length : hex.length / 2 !== length) invalid(`${rp}.rawBytesHex`, '字节数与长度或截断标记不一致');
    for (let row = start; row < start + count; row++) {
      if (!unresolved.has(row) || covered.has(row)) invalid(rp, '范围必须逐一对应未解析行，不能遗漏或重叠');
      covered.add(row);
    }
  });
  if (covered.size !== unresolved.size) invalid(`${sp}.unresolvedRanges`, '缺少未解析行的来源记录');
  const pendingRows = new Set<number>();
  array(source.pendingReferences, `${sp}.pendingReferences`).forEach((value, i) => {
    const rp = `${sp}.pendingReferences[${i}]`, ref = object(value, rp);
    const row = integer(ref.rowIndex, `${rp}.rowIndex`), stored = text(ref.reference, `${rp}.reference`, true);
    choice(ref.kind, ['cell-reference', 'embedded-object'], `${rp}.kind`);
    if (row >= values.length || values[row] !== stored || pendingRows.has(row) || unresolved.has(row)) invalid(rp, '引用必须唯一对应原始文本所在行');
    if (!(ref.kind === 'cell-reference' ? stored.startsWith('cell://') : stored.startsWith('embedding:'))) invalid(rp, '引用类型与原始文本不一致');
    if (ref.storedResult !== undefined) {
      const ep = `${rp}.storedResult`, result = object(ref.storedResult, ep);
      if (ref.kind !== 'cell-reference' || result.status !== 'stored-result') invalid(ep, '只支持单元格引用的原文件保存结果');
      choice(result.kind, ['number', 'text', 'missing'], `${ep}.kind`);
      fields(result, ['rawText', 'treePath', 'reportBook', 'reportSheet'], ep, text);
      optional(result, ['translatedText', 'displayText'], ep, text);
      fields(result, ['operationUID', 'resultUID'], ep, (v, p) => { if (integer(v, p, 1) > 0xffffffff) invalid(p, 'UID 超出范围'); });
      fields(result, ['operationOffset', 'operationEnd', 'cacheOffset', 'cacheEnd'], ep, integer);
      if ((result.operationEnd as number) <= (result.operationOffset as number) || (result.cacheEnd as number) <= (result.cacheOffset as number)) invalid(ep, '结果树来源边界无效');
      if (sourceBytes !== undefined && ((result.operationEnd as number) > sourceBytes || (result.cacheEnd as number) > sourceBytes)) invalid(ep, '结果树来源越过原文件边界');
      if (!/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(result.treePath as string) || !result.reportBook || !result.reportSheet) invalid(ep, '结果树身份无效');
      if (stored !== `cell://${result.treePath}` && stored !== `cell://[${result.reportBook}]${result.reportSheet}!${result.treePath}`) invalid(ep, '结果树路径与原引用不一致');
      if (result.kind === 'number') {
        number(result.value, `${ep}.value`);
        if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(result.rawText as string) || !Object.is(Number(result.rawText), result.value)) invalid(ep, '数值与原始完整精度文本不一致');
      } else if (result.kind === 'text') {
        text(result.value, `${ep}.value`);
        if (result.value !== (result.displayText ?? result.translatedText ?? result.rawText)) invalid(ep, '文本与保存结果不一致');
      } else if (result.value !== null || Number(result.rawText) !== -1.23456789e-300) invalid(ep, '缺失值标记不一致');
    }
    pendingRows.add(row);
  });
  values.forEach((value, row) => {
    if (typeof value === 'string' && /^(cell:\/\/|embedding:)/.test(value) && !pendingRows.has(row)) invalid(`${sp}.pendingReferences`, '原始引用缺少未求值标记');
  });
  if (source.indexedStringStorage !== undefined) {
    const ip = `${sp}.indexedStringStorage`, indexed = object(source.indexedStringStorage, ip);
    fields(indexed, ['extensionOffset', 'extensionEnd', 'poolSourceOffset', 'poolSourceLength', 'poolExpandedLength'], ip, integer);
    const start = indexed.extensionOffset as number, end = indexed.extensionEnd as number;
    const poolStart = indexed.poolSourceOffset as number, poolSize = indexed.poolSourceLength as number;
    const expanded = indexed.poolExpandedLength as number;
    const capacity = source.capacity as number;
    if (source.dataTypeCode !== 0x4121 || start !== dataEnd || end <= start || end - start > 65542
        || source.firstRow !== 0 || capacity < 1 || capacity > 65536
        || poolStart <= start || poolSize < 1 || poolStart + poolSize >= end || !Number.isSafeInteger(poolStart + poolSize)
        || expanded < 28 || expanded > 65536 || unresolved.size) invalid(ip, '字符串池来源或边界无效');
    const cells = array(indexed.cells, `${ip}.cells`);
    if (cells.length !== values.length) invalid(ip, '字符串索引记录必须覆盖全部保留行');
    let previousIndexEnd = dataOffset + 4 + 2 * canonicalUlebBytes(capacity) + canonicalUlebBytes(2 * capacity - 1);
    if (!Number.isSafeInteger(previousIndexEnd) || previousIndexEnd >= dataEnd - 2) invalid(ip, '字符串索引首位置越过数据包');
    cells.forEach((entry, row) => {
      const cp = `${ip}.cells[${row}]`, cell = object(entry, cp);
      fields(cell, ['rowIndex', 'index', 'indexSourceOffset', 'indexSourceLength', 'poolDecodedOffset', 'poolByteLength'], cp, integer);
      if (cell.referenceTargetUID !== undefined) {
        const uid = integer(cell.referenceTargetUID, `${cp}.referenceTargetUID`, 1);
        const ref = (source.pendingReferences as ObjectValue[]).find((item) => item.rowIndex === row);
        if (uid > 0xffffffff || !ref || ref.kind !== 'cell-reference' || (ref.storedResult && (ref.storedResult as ObjectValue).resultUID !== uid)) invalid(cp, '引用目标 UID 与保存结果不一致');
      }
      const offset = cell.indexSourceOffset as number, length = cell.indexSourceLength as number;
      const decoded = cell.poolDecodedOffset as number, size = cell.poolByteLength as number;
      if (cell.rowIndex !== row || typeof values[row] !== 'string' || (cell.index as number) < 1
          || decoded !== (cell.index as number) + 23 || decoded < 24 || size < 1 || decoded + size > expanded - 4
          || !Number.isSafeInteger(decoded + size) || new TextEncoder().encode(values[row] as string).length + 1 !== size
          || offset !== previousIndexEnd || length !== canonicalUlebBytes(cell.index as number)
          || offset + length > dataEnd - 2 || !Number.isSafeInteger(offset + length)) {
        invalid(cp, '字符串索引必须保持原行、原字节位置和完整文本长度');
      }
      previousIndexEnd = offset + length;
    });
    const remainingRows = capacity - cells.length, remainingBytes = dataEnd - 2 - previousIndexEnd;
    if (remainingBytes < remainingRows || remainingBytes > 5 * remainingRows) invalid(ip, '未保留的容量行与索引字节范围不一致');
  }
  if (source.resolvedLongName !== undefined) {
    const lp = `${sp}.resolvedLongName`, label = object(source.resolvedLongName, lp);
    fields(label, ['expression', 'value'], lp, text); fields(label, ['operationUID', 'sourceOffset', 'sourceEnd'], lp, integer);
    if (label.expression !== source.rawLabelText || !(label.expression as string).startsWith('?$OP:') || label.value !== column.longName || (source.unresolvedMetadata as string[] | undefined)?.includes('longName') || (label.sourceEnd as number) <= (label.sourceOffset as number) || (label.operationUID as number) < 1 || (label.operationUID as number) > 0xffffffff || (sourceBytes !== undefined && (label.sourceEnd as number) > sourceBytes)) invalid(lp, '标签解析来源不一致');
  }
  array(source.warnings, `${sp}.warnings`).forEach((value, i) => text(value, `${sp}.warnings[${i}]`));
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
  const seen = new Set<object>();
  const checkFinite = (value: unknown, path: string): void => {
    if (typeof value === 'number' && !Number.isFinite(value)) invalid(path, '不能保存 NaN 或 Infinity');
    if (typeof value === 'bigint' || typeof value === 'function' || typeof value === 'symbol') invalid(path, '必须是 JSON 数据');
    if (value && typeof value === 'object') {
      if (seen.has(value)) invalid(path, '存在循环对象');
      seen.add(value);
      for (const [key, child] of Object.entries(value)) checkFinite(child, `${path}.${key}`);
      seen.delete(value);
    }
  };
  checkFinite(p, 'project');
  const sourceBytes = p.opjuDiagnostics === undefined ? undefined : integer(object(p.opjuDiagnostics, 'opjuDiagnostics').fileSize, 'opjuDiagnostics.fileSize');
  if (p.tabularImportWarnings !== undefined) {
    array(p.tabularImportWarnings, 'tabularImportWarnings').forEach((value, index) => text(value, `tabularImportWarnings[${index}]`));
  }
  fields(p, ['id', 'name', 'activeFolderId', 'activeWindowId'], 'project', text);
  optional(p, ['sourceFileName'], 'project', text);
  if (p.format !== undefined && p.format !== 'originmac') invalid('format', '未知工程格式');
  if (p.schemaVersion !== undefined && p.schemaVersion !== 1) invalid('schemaVersion', '不支持此版本，请使用匹配版本的软件');
  if ((p.format === undefined) !== (p.schemaVersion === undefined)) invalid('schemaVersion', '必须与 format 一起提供');
  optional(p, ['description', 'author', 'createdAt', 'updatedAt'], 'project', text);
  optional(p, ['metadata'], 'project', object);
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
  for (const [collection, kind] of [['workbooks', 'workbook'], ['graphs', 'graph'], ['matrices', 'matrix'], ['notes', 'note'], ['assets', 'asset']]) {
    const items = array(collection === 'assets' ? p.assets ?? [] : p[collection], collection).map((value, i) => {
      const path = `${collection}[${i}]`, item = object(value, path);
      const key = id(item, windowIds, path); windowKinds.set(key, kind);
      fields(item, ['name', 'longName'], path, text);
      reference(item.folderId, folderIds, `${path}.folderId`);
      optional(item, ['comments'], path, text);
      optional(item, ['metadata'], path, object);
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
      optional(sheet, ['longName', 'comments'], sp, text);
      optional(sheet, ['metadata'], sp, object);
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
        optional(column, ['metadata'], cp, object);
        if (column.originalMetadata !== undefined) {
          const original = object(column.originalMetadata, `${cp}.originalMetadata`);
          fields(original, ['longName', 'units', 'comments'], `${cp}.originalMetadata`, text);
          array(original.parameters, `${cp}.originalMetadata.parameters`).forEach((v, n) => text(v, `${cp}.originalMetadata.parameters[${n}]`));
        }
        if (column.originalValues !== undefined) array(column.originalValues, `${cp}.originalValues`).forEach((v, n) => {
          if (v !== null && typeof v !== 'string') number(v, `${cp}.originalValues[${n}]`);
        });
        opjuColumnEvidence(column, cp, sourceBytes);
      });
      sheetColumns.set(sheetId, columnIds);
    });
    reference(book.activeSheetId, sheetIds, `${path}.activeSheetId`, sheets.length === 0);
    workbookColumns.set(book.id as string, sheetColumns);
  });

  const paletteIds = [
    'origin_classic',
    'nature_npg',
    'nature_materials',
    'nature_energy',
    'nature_morandi',
    'nature_nordic',
    'lancet_pub',
    'nejm_pub',
    'cell_press',
    'science_aaas',
    'acs_pub',
    'okabe_ito',
    'viridis',
    'spectral_warm',
  ];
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
        if (curve.symbolOpacity !== undefined && number(curve.symbolOpacity, `${cp}.symbolOpacity`, 0) > 1) {
          invalid(`${cp}.symbolOpacity`, '必须不大于 1');
        }
        number(curve.yOffset, `${cp}.yOffset`);
        const opacity = number(curve.fillOpacity, `${cp}.fillOpacity`, 0);
        if (opacity > 1) invalid(`${cp}.fillOpacity`, '必须不大于 1');
        optional(curve, ['fillBaselineY'], cp, number); optional(curve, ['barWidthPct'], cp, positive);
        if (curve.opjuSource !== undefined) {
          const sp = `${cp}.opjuSource`, source = object(curve.opjuSource, sp);
          fields(source, ['offset', 'length', 'plotTypeCode', 'symbolCode', 'lineWidth500', 'symbolSize500', 'fillColorRaw', 'symbolColorRaw', 'lineColorRaw', 'colorControl'], sp, integer);
          const header = new Uint8Array(519), view = new DataView(header.buffer);
          for (const [key, offset, max] of [['plotTypeCode', 76, 255], ['symbolCode', 23, 255], ['colorControl', 310, 255],
            ['lineWidth500', 21, 65535], ['symbolSize500', 25, 65535], ['fillColorRaw', 302, 0xffffffff], ['symbolColorRaw', 306, 0xffffffff], ['lineColorRaw', 362, 0xffffffff]] as const) {
            const value = source[key] as number; if (value > max) invalid(sp, '曲线来源字段超出原始字节范围');
            if (max === 255) header[offset] = value; else if (max === 65535) view.setUint16(offset, value, true); else view.setUint32(offset, value, true);
          }
          const expected = decodeOpjuCurveStyle(header, source.offset as number, source.length as number);
          const recovered = object(source.recovered, `${sp}.recovered`);
          if (!expected || Object.keys(recovered).length !== Object.keys(expected.recovered).length ||
              Object.entries(expected.recovered).some(([key, value]) => recovered[key] !== value) ||
              JSON.stringify(source.unresolvedFields) !== JSON.stringify(expected.unresolvedFields)) invalid(sp, '曲线来源记录与解码字段不一致');
        }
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

  let totalAssetBytes = 0;
  collections.get('assets')!.forEach((asset, i) => {
    const path = `assets[${i}]`;
    fields(asset, ['fileName', 'mediaType', 'comments', 'data', 'sha256'], path, text);
    choice(asset.encoding, ['base64'], `${path}.encoding`);
    const size = integer(asset.byteLength, `${path}.byteLength`);
    if (size > 64 * 1024 * 1024) invalid(path, '单附件超过 64 MiB');
    totalAssetBytes += size;
    if (totalAssetBytes > 192 * 1024 * 1024) invalid('assets', '总附件超过 192 MiB');
    if (!/^[a-f0-9]{64}$/.test(asset.sha256 as string)) invalid(`${path}.sha256`, '摘要格式错误');
    const data = asset.data as string;
    if (data.length !== 4 * Math.ceil(size / 3) || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) invalid(`${path}.data`, 'Base64 格式或长度错误');
    if (!/^[\w.+-]+\/[\w.+-]+$/.test(asset.mediaType as string)) invalid(`${path}.mediaType`, '媒体类型格式错误');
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
