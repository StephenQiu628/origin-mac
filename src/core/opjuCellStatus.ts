import type { DataColumn, Worksheet } from '../types/origin';

export interface OpjuCellStatus {
  kind: 'unresolved' | 'pending-reference' | 'stored-result';
  label: string;
  detail: string;
}

export function opjuMetadataStatus(column: DataColumn, field: 'longName' | 'units' | 'comments'): { label: string; detail: string } | null {
  if (!column.opjuSource?.unresolvedMetadata?.includes(field)) return null;
  const names = { longName: '长名称', units: '单位', comments: '注释' };
  return {
    label: `未解析${names[field]}`,
    detail: `该${names[field]}尚未解析，空字符串不代表已确认无${names[field]}。${column.opjuSource.rawLabelText === undefined ? '' : `原始标签文本：${JSON.stringify(column.opjuSource.rawLabelText)}`}`,
  };
}

/** Unknowns and unevaluated references are not blank cells or recovered results. */
export function opjuCellStatus(column: DataColumn, row: number): OpjuCellStatus | null {
  if (column.unresolvedRows?.includes(row)) {
    const range = column.opjuSource?.unresolvedRanges.find((item) => row >= item.startRow && row < item.startRow + item.rowCount);
    return {
      kind: 'unresolved', label: '未解析',
      detail: range ? `${range.reason}；原文件偏移 0x${range.sourceOffset.toString(16)}；编码 ${range.encoding}` : '该位置尚未解析，不是已确认的空白或零。',
    };
  }
  const reference = column.opjuSource?.pendingReferences.find((item) => item.rowIndex === row);
  if (reference?.storedResult) return {
    kind: 'stored-result', label: reference.storedResult.value === null ? '缺失值' : reference.storedResult.value === '' ? '空文本' : String(reference.storedResult.value),
    detail: `从原文件读取的保存结果（未重新计算）。原引用：${reference.reference}；操作 ID ${reference.storedResult.operationUID}；结果树 ${reference.storedResult.treePath}`,
  };
  if (reference) return {
    kind: 'pending-reference',
    label: reference.kind === 'embedded-object' ? '嵌入对象未恢复' : '未求值引用',
    detail: reference.reference,
  };
  return null;
}

/** Keep imported source rows and values stable during the Origin comparison. */
export function isOpjuVerificationSheet(sheet: Worksheet): boolean {
  return sheet.columns.some((column) => column.opjuSource !== undefined || (column.unresolvedRows?.length ?? 0) > 0);
}

export function requireEditableWorksheet(sheet: Worksheet): void {
  if (isOpjuVerificationSheet(sheet)) throw new Error('OPJU 原始数据正在核对，不能在原表中计算、拟合或改写数据。请先完成 Windows Origin 对照，并在新工作表中处理数据。');
}

export function opjuSheetPendingCounts(sheet: Worksheet): { unresolved: number; references: number } {
  return sheet.columns.reduce((count, column) => ({
    unresolved: count.unresolved + (column.unresolvedRows?.length ?? 0),
    references: count.references + (column.opjuSource?.pendingReferences.filter((ref) => !ref.storedResult).length ?? 0),
  }), { unresolved: 0, references: 0 });
}

/** Export markers explicitly; a CSV cannot retain the full OPJU provenance. */
export function worksheetCellExportValue(column: DataColumn, row: number): number | string | null {
  const status = opjuCellStatus(column, row);
  if (status?.kind === 'unresolved') return '[OPJU_UNRESOLVED]';
  if (status?.kind === 'pending-reference') return `[OPJU_UNEVALUATED] ${status.detail}`;
  if (status?.kind === 'stored-result') return column.opjuSource!.pendingReferences.find((ref) => ref.rowIndex === row)!.storedResult!.value;
  return column.values[row] ?? null;
}

export function worksheetColumnExportLabel(column: DataColumn): string {
  const unresolved = column.opjuSource?.unresolvedMetadata ?? [];
  const name = unresolved.includes('longName') ? column.shortName : column.longName || column.shortName;
  const units = unresolved.includes('units') ? '' : column.units;
  return `${name}${units ? ` (${units})` : ''}${unresolved.length ? ` [OPJU_METADATA_UNRESOLVED:${unresolved.join(',')}]` : ''}`;
}
