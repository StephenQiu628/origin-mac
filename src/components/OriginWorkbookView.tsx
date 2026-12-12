import { WorkbookMetadata } from './WorkbookMetadata';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowUpWideNarrow,
  BookOpen,
  Calculator,
  ClipboardPaste,
  Columns,
  Download,
  FolderOpen,
  Plus,
  Rows,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type {
  ColumnDesignation,
  DataColumn,
  MatrixBook,
  NoteWindow,
  Workbook,
  Worksheet,
} from '../types/origin';
import { evaluateWorksheetColumnFormula } from '../core/mathEngine';
import { saveFile } from '../core/fileExport';
import {
  formatCsvCell,
  parseEditedCellValue,
  parseTabularCellValue,
} from '../core/cellEditing';
import {
  isOpjuVerificationSheet,
  opjuCellStatus,
  opjuMetadataStatus,
  opjuSheetPendingCounts,
  worksheetCellExportValue,
  worksheetColumnExportLabel,
} from '../core/opjuCellStatus';

interface WorkbookViewProps {
  workbook: Workbook;
  selectedColumnId: string | null;
  onSelectColumn: (colId: string) => void;
  onUpdateWorkbook: (updater: (prev: Workbook) => Workbook) => void;
  onOpenPlotPreview: (workbookId: string, selectedYColIds: string[]) => void;
  onOpenFilePicker: () => void;
  onOpenTemplates: () => void;
  onCloneEditableCopy?: (workbookId: string) => void;
}

const DESIGNATION_CYCLE: ColumnDesignation[] = ['X', 'Y', 'yEr', 'xEr', 'Z', 'Label', 'None'];
const ROW_HEIGHT = 25;

/** Converts 0-based column index to Excel/Origin short names: A..Z, AA..AZ, BA... */
function indexToShortName(idx: number): string {
  let n = idx;
  let out = '';
  while (n >= 0) {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

const SparklineSvg: React.FC<{ col: DataColumn }> = ({ col }) => {
  const pts = useMemo(() => {
    const nums = col.values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (nums.length < 2) return '';
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const span = max - min || 1;
    const step = Math.max(1, Math.floor(nums.length / 48));
    const sampled: number[] = [];
    for (let i = 0; i < nums.length; i += step) sampled.push(nums[i]);
    const w = 108;
    const h = 20;
    return sampled
      .map((v, idx) => {
        const x = (idx / Math.max(1, sampled.length - 1)) * w;
        const y = h - ((v - min) / span) * (h - 4) - 2;
        return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  }, [col.values]);

  if ((col.unresolvedRows?.length ?? 0) || col.opjuSource?.pendingReferences.some((ref) => !ref.storedResult)) {
    return <span style={{ fontSize: 10, color: '#92400e' }}>待核对</span>;
  }

  if (!pts) {
    return <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>—</span>;
  }

  return (
    <svg width={108} height={22} style={{ display: 'block', margin: '0 auto' }}>
      <path
        d={pts}
        fill="none"
        stroke={col.designation === 'X' ? '#2563EB' : '#111827'}
        strokeWidth={1.25}
      />
    </svg>
  );
};

export const OriginWorkbookView: React.FC<WorkbookViewProps> = ({
  workbook,
  selectedColumnId,
  onSelectColumn,
  onUpdateWorkbook,
  onOpenPlotPreview,
  onOpenFilePicker,
  onOpenTemplates,
  onCloneEditableCopy,
}) => {
  const activeSheet =
    workbook.sheets.find((s) => s.id === workbook.activeSheetId) ?? workbook.sheets[0];

  const [selectedColIds, setSelectedColIds] = useState<string[]>(() => {
    const ys = activeSheet?.columns.filter((c) => c.designation === 'Y').map((c) => c.id) ?? [];
    return ys.slice(0, 3);
  });
  const [selectedRowRange, setSelectedRowRange] = useState<number[]>([]);
  const [editingCell, setEditingCell] = useState<{ key: string; draft: string } | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(560);

  // Batch Add Columns Popover state
  const [showMultiColPopover, setShowMultiColPopover] = useState(false);
  const [multiColCount, setMultiColCount] = useState<number>(5);
  const [multiColPattern, setMultiColPattern] = useState<'all_y' | 'xy_pairs' | 'y_err_pairs' | 'all_x'>('all_y');

  // Quick Sequence Fill Popover state (Linear or Log10 X sequence)
  const [showSeqPopover, setShowSeqPopover] = useState(false);
  const [seqMode, setSeqMode] = useState<'linear' | 'log10'>('linear');
  const [seqStart, setSeqStart] = useState<number>(0);
  const [seqEnd, setSeqEnd] = useState<number>(100);
  const [seqCount, setSeqCount] = useState<number>(50);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const autoExpandCooldownRef = useRef<number>(0);

  useEffect(() => {
    setEditingCell(null);
    setExportMessage(null);
  }, [workbook.id, activeSheet?.id]);

  if (!activeSheet) return null;

  const verificationOnly = isOpjuVerificationSheet(activeSheet);
  const pendingCounts = opjuSheetPendingCounts(activeSheet);
  const storedResultCount = activeSheet.columns.reduce(
    (count, col) => count + (col.opjuSource?.pendingReferences.filter((ref) => ref.storedResult).length ?? 0),
    0
  );
  const unresolvedMetadataCount = activeSheet.columns.reduce(
    (count, col) => count + (col.opjuSource?.unresolvedMetadata?.length ?? 0),
    0
  );
  const readOnlyMessage = 'OPJU 原始数据核对表为只读；请保留原行列和数值，在新工作表中处理数据。';
  const rowCount = verificationOnly
    ? Math.max(1, ...activeSheet.columns.map((c) => c.values.length))
    : Math.max(50, ...activeSheet.columns.map((c) => c.values.length));

  const updateSheet = (updater: (sheet: Worksheet) => Worksheet) => {
    if (verificationOnly) {
      setExportMessage(readOnlyMessage);
      return;
    }
    onUpdateWorkbook((prev) => ({
      ...prev,
      sheets: prev.sheets.map((s) => (s.id === activeSheet.id ? updater(s) : s)),
    }));
  };

  const updateCol = (colId: string, updater: (c: DataColumn) => DataColumn) => {
    updateSheet((s) => ({
      ...s,
      columns: s.columns.map((c) => (c.id === colId ? updater(c) : c)),
    }));
  };

  const cycleDesignation = (col: DataColumn) => {
    const idx = DESIGNATION_CYCLE.indexOf(col.designation);
    const next = DESIGNATION_CYCLE[(idx + 1) % DESIGNATION_CYCLE.length];
    updateCol(col.id, (c) => ({ ...c, designation: next }));
  };

  const applyColumnFormula = (col: DataColumn, expr: string) => {
    try {
      const computed = expr.trim() ? evaluateWorksheetColumnFormula(activeSheet, expr) : col.values;
      if (expr.trim() && computed.length === 0) throw new Error('公式无效，数据未修改。');
      updateSheet(s => ({ ...s, columns: s.columns.map(c => c.id === col.id ? { ...c, formula: expr, values: computed } : c) }));
    } catch (error) { setExportMessage(error instanceof Error ? error.message : String(error)); }
  };

  const addColumnsBatch = (
    count: number,
    pattern: 'all_y' | 'xy_pairs' | 'y_err_pairs' | 'all_x' = 'all_y'
  ) => {
    const safeCount = Math.max(1, Math.min(100, Math.floor(count)));
    const stamp = Date.now();
    updateSheet((s) => {
      const startIdx = s.columns.length;
      const newCols: DataColumn[] = [];
      for (let i = 0; i < safeCount; i++) {
        const shortName = indexToShortName(startIdx + i);
        let designation: ColumnDesignation = 'Y';
        if (pattern === 'all_x') designation = 'X';
        else if (pattern === 'xy_pairs') designation = i % 2 === 0 ? 'X' : 'Y';
        else if (pattern === 'y_err_pairs') designation = i % 2 === 0 ? 'Y' : 'yEr';

        newCols.push({
          id: `col_${stamp}_${i}`,
          shortName,
          longName: '',
          units: '',
          comments: '',
          parameters: [],
          formula: '',
          designation,
          values: Array(rowCount).fill(null),
          maskedRows: [],
        });
      }
      return { ...s, columns: [...s.columns, ...newCols] };
    });
    setShowMultiColPopover(false);
  };

  const addRows = (count = 50) => {
    updateSheet((s) => ({
      ...s,
      columns: s.columns.map((c) => {
        const padded =
          c.values.length < rowCount
            ? [...c.values, ...Array(rowCount - c.values.length).fill(null)]
            : c.values;
        return {
          ...c,
          values: [...padded, ...Array(count).fill(null)],
        };
      }),
    }));
  };

  const addWorksheet = () => {
    const emptyRows = Array(50).fill(null);
    const newSheet: Worksheet = {
      id: `sh_${Date.now()}`,
      name: `Sheet${workbook.sheets.length + 1}`,
      columns: [
        {
          id: `col_${Date.now()}_a`,
          shortName: 'A',
          longName: '',
          units: '',
          comments: '',
          parameters: [],
          formula: '',
          designation: 'X',
          values: [...emptyRows],
          maskedRows: [],
        },
        {
          id: `col_${Date.now()}_b`,
          shortName: 'B',
          longName: '',
          units: '',
          comments: '',
          parameters: [],
          formula: '',
          designation: 'Y',
          values: [...emptyRows],
          maskedRows: [],
        },
      ],
    };
    onUpdateWorkbook((prev) => ({
      ...prev,
      activeSheetId: newSheet.id,
      sheets: [...prev.sheets, newSheet],
    }));
  };

  const sortBySelectedColumn = (asc: boolean) => {
    const targetCol =
      activeSheet.columns.find((c) => c.id === selectedColumnId) ?? activeSheet.columns[0];
    if (!targetCol) return;
    const indices = Array.from({ length: rowCount }, (_, i) => i);
    indices.sort((a, b) => {
      const va = targetCol.values[a];
      const vb = targetCol.values[b];
      if ((va === null || va === undefined) && (vb === null || vb === undefined)) return 0;
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      const na = Number(va);
      const nb = Number(vb);
      if (!Number.isNaN(na) && !Number.isNaN(nb)) return asc ? na - nb : nb - na;
      return asc ? String(va).localeCompare(String(vb)) : String(vb).localeCompare(String(va));
    });
    updateSheet((s) => ({
      ...s,
      columns: s.columns.map((c) => ({
        ...c,
        values: indices.map((i) => c.values[i] ?? null),
        maskedRows: indices.flatMap((oldRow, newRow) => c.maskedRows.includes(oldRow) ? [newRow] : []),
      })),
    }));
  };

  const toggleMaskSelectedRows = () => {
    if (selectedRowRange.length === 0) return;
    updateSheet((s) => ({
      ...s,
      columns: s.columns.map((c) => {
        const set = new Set(c.maskedRows);
        for (const r of selectedRowRange) {
          if (set.has(r)) set.delete(r);
          else set.add(r);
        }
        return { ...c, maskedRows: Array.from(set).sort((a, b) => a - b) };
      }),
    }));
  };

  /** Paste multi-row / multi-column TSV or CSV block starting at (startRow, startColIdx), auto-expanding rows & columns */
  const pasteBlockAt = (txt: string, startRow = 0, startColIdx = 0) => {
    if (!txt.trim()) return;
    const lines = txt.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    // Drop single trailing newline empty line
    if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
    const delimiter = lines[0].includes('\t') ? '\t' : ',';
    const parsedRows = lines.map((line) => line.split(delimiter));
    const maxPastedCols = Math.max(...parsedRows.map((r) => r.length));
    const requiredCols = startColIdx + maxPastedCols;
    const requiredRows = Math.max(rowCount, startRow + parsedRows.length);

    updateSheet((s) => {
      const cols = s.columns.map((c) => ({ ...c, values: [...c.values] }));
      const stamp = Date.now();
      while (cols.length < requiredCols) {
        const idx = cols.length;
        cols.push({
          id: `col_paste_${stamp}_${idx}`,
          shortName: indexToShortName(idx),
          longName: '',
          units: '',
          comments: '',
          parameters: [],
          formula: '',
          designation: idx === 0 ? 'X' : 'Y',
          values: Array(requiredRows).fill(null),
          maskedRows: [],
        });
      }
      for (const col of cols) {
        while (col.values.length < requiredRows) col.values.push(null);
      }
      for (let r = 0; r < parsedRows.length; r++) {
        for (let c = 0; c < parsedRows[r].length; c++) {
          const targetCol = cols[startColIdx + c];
          targetCol.values[startRow + r] = parseTabularCellValue(
            parsedRows[r][c],
            targetCol.designation
          );
        }
      }
      return { ...s, columns: cols };
    });
  };

  const handlePasteTsvButton = async () => {
    try {
      const txt = await navigator.clipboard.readText();
      pasteBlockAt(txt, 0, 0);
    } catch {
      // Clipboard permission may be restricted; user can press Cmd+V directly inside any cell
    }
  };

  const exportSheetCsv = async () => {
    const headerRow = activeSheet.columns
      .map((c) => formatCsvCell(worksheetColumnExportLabel(c)))
      .join(',');
    const lines = [headerRow];
    const length = Math.max(0, ...activeSheet.columns.map(c => c.values.length));
    for (let r = 0; r < length; r++) {
      const row = activeSheet.columns.map((c) => formatCsvCell(worksheetCellExportValue(c, r)));
      lines.push(row.join(','));
    }
    const blob = new Blob(['\uFEFF', lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    try {
      const path = await saveFile(blob, `${workbook.name}_${activeSheet.name}.csv`, {
        title: '导出 CSV 数据表',
        filters: [{ name: 'CSV Spreadsheet', extensions: ['csv'] }],
      });
      const marked = pendingCounts.unresolved + pendingCounts.references;
      if (path) {
        setExportMessage(
          `已导出 CSV：${path}${
            marked || unresolvedMetadataCount
              ? `；${marked} 个未解析/未求值位置和 ${unresolvedMetadataCount} 项未解析列属性已写入明确标记。`
              : ''
          }${storedResultCount ? ` ${storedResultCount} 个引用导出为原文件保存结果。` : ''}${
            verificationOnly ? ' 完整来源记录请保存 .omac。' : ''
          }`
        );
      }
    } catch (error) {
      console.error('导出 CSV 失败:', error);
    }
  };

  const isSheetEmpty =
    !verificationOnly &&
    activeSheet.columns.every((c) => c.values.every((v) => v === null || v === ''));
  void onOpenPlotPreview;

  const toggleSelectColForPlot = (colId: string, multi: boolean) => {
    onSelectColumn(colId);
    setSelectedColIds((prev) => {
      if (!multi) return [colId];
      return prev.includes(colId) ? prev.filter((id) => id !== colId) : [...prev, colId];
    });
  };

  // Virtualized scroll + Origin-style infinite row auto-expansion near bottom
  const handleGridScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    setScrollTop(el.scrollTop);
    setViewportH(el.clientHeight || 560);

    const nearBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 80;
    const now = Date.now();
    if (!verificationOnly && nearBottom && rowCount < 50000 && now - autoExpandCooldownRef.current > 300) {
      autoExpandCooldownRef.current = now;
      addRows(30);
    }
  };

  // Windowed row slice for 60fps smooth scrolling even with 50,000+ rows
  const headerOffsetPx = 155;
  const visibleStart = Math.max(0, Math.floor((scrollTop - headerOffsetPx) / ROW_HEIGHT) - 10);
  const visibleCount = Math.ceil(viewportH / ROW_HEIGHT) + 24;
  const visibleEnd = Math.min(rowCount, visibleStart + visibleCount);
  const topSpacerH = visibleStart * ROW_HEIGHT;
  const bottomSpacerH = Math.max(0, (rowCount - visibleEnd) * ROW_HEIGHT);

  const applySequenceFill = () => {
    const targetCol =
      activeSheet.columns.find((c) => c.id === selectedColumnId) ?? activeSheet.columns[0];
    if (!targetCol) return;
    const n = Math.max(2, Math.min(20000, Math.floor(seqCount || 50)));
    const vals: number[] = [];
    if (seqMode === 'log10') {
      const a = Math.log10(Math.max(seqStart, 1e-6));
      const b = Math.log10(Math.max(seqEnd, Math.max(seqStart, 1e-6) * 1.1));
      for (let i = 0; i < n; i++) {
        vals.push(Number(Math.pow(10, a + (i / (n - 1)) * (b - a)).toPrecision(5)));
      }
    } else {
      for (let i = 0; i < n; i++) {
        vals.push(Number((seqStart + (i / (n - 1)) * (seqEnd - seqStart)).toPrecision(6)));
      }
    }
    updateCol(targetCol.id, (c) => ({ ...c, values: vals }));
    setShowSeqPopover(false);
  };

  return (
    <div className="workbook-container" data-tour-id="workbook-area">
      <WorkbookMetadata key={activeSheet.id} workbook={workbook} sheet={activeSheet} onUpdate={onUpdateWorkbook} />
      {verificationOnly && (
        <div
          style={{
            padding: '7px 12px',
            background: '#fff8e6',
            borderBottom: '1px solid #f0d58c',
            fontSize: 11.5,
            color: '#7c4a03',
            lineHeight: 1.5,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <strong>OPJU 原始数据核对视图（只读）</strong>：未解析 {pendingCounts.unresolved} 格，未求值引用/对象{' '}
            {pendingCounts.references} 格。
            {unresolvedMetadataCount > 0 && ` 另有 ${unresolvedMetadataCount} 项列属性未解析。`}
            {storedResultCount > 0 &&
              ` 已读取 ${storedResultCount} 个引用的原文件保存结果（未重算）；CSV 导出这些结果，.omac 同时保留原始引用。`}
            {pendingCounts.unresolved + pendingCounts.references > 0 &&
              ' CSV 将写入 [OPJU_UNRESOLVED] / [OPJU_UNEVALUATED] 标记，完整字节来源保存在 .omac。'}
          </div>
          {onCloneEditableCopy && (
            <button
              className="tb-btn primary"
              style={{ height: 25, fontSize: 11, flexShrink: 0 }}
              onClick={() => onCloneEditableCopy(workbook.id)}
              title="基于当前 OPJU 数据和关联图表生成可编辑工作副本（保留原核对表不变）"
            >
              生成可编辑副本（含图表）
            </button>
          )}
        </div>
      )}
      {exportMessage && (
        <div
          style={{
            padding: '5px 12px',
            background: '#f3f7ff',
            borderBottom: '1px solid #d4e3fc',
            fontSize: 11,
            color: '#1e3a8a',
          }}
        >
          {exportMessage}
        </div>
      )}
      {/* Worksheet Mini Toolbar (Data-focused controls; top bar holds sole primary Plot Preview CTA) */}
      <div className="workbook-subbar" data-tour-id="workbook-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
          <button
            className="tb-btn"
            style={{ height: 27 }}
            onClick={() => addColumnsBatch(1, 'all_y')}
            title={verificationOnly ? readOnlyMessage : '快速添加 1 列 (Y)'}
            disabled={verificationOnly}
          >
            <Columns size={13} /> +1列
          </button>

          {/* Batch Add Multiple Columns Popover */}
          <div style={{ position: 'relative' }}>
            <button
              id="wb-add-multi-cols-btn"
              data-tour-id="add-multi-cols-btn"
              className={`tb-btn subtle-outline ${showMultiColPopover ? 'active' : ''}`}
              style={{ height: 27 }}
              disabled={verificationOnly}
              onClick={() => {
                setShowSeqPopover(false);
                setShowMultiColPopover((v) => !v);
              }}
              title={verificationOnly ? readOnlyMessage : '自定义一次性新增多列（可输入任意列数与 X/Y 角色）'}
            >
              <Plus size={12} /> 新增多列...
            </button>
            {showMultiColPopover && (
              <div className="batch-add-popover">
                <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 8 }}>
                  批量新增数据列
                </div>
                <div className="insp-row" style={{ gridTemplateColumns: '68px 1fr' }}>
                  <span className="insp-label">新增列数</span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    className="insp-input"
                    value={multiColCount}
                    onChange={(e) => setMultiColCount(Number(e.target.value))}
                  />
                </div>
                <div className="insp-row" style={{ gridTemplateColumns: '68px 1fr', marginTop: 6 }}>
                  <span className="insp-label">默认角色</span>
                  <select
                    className="insp-select"
                    value={multiColPattern}
                    onChange={(e) =>
                      setMultiColPattern(
                        e.target.value as 'all_y' | 'xy_pairs' | 'y_err_pairs' | 'all_x'
                      )
                    }
                  >
                    <option value="all_y">全部设为 Y</option>
                    <option value="xy_pairs">X / Y 交替成对</option>
                    <option value="y_err_pairs">Y / yEr 误差棒成对</option>
                    <option value="all_x">全部设为 X</option>
                  </select>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 10 }}>
                  <button
                    className="tb-btn"
                    style={{ height: 26, fontSize: 11.5 }}
                    onClick={() => setShowMultiColPopover(false)}
                  >
                    取消
                  </button>
                  <button
                    className="tb-btn primary"
                    style={{ height: 26, fontSize: 11.5 }}
                    onClick={() => addColumnsBatch(multiColCount, multiColPattern)}
                  >
                    添加 {Math.max(1, Math.min(100, Math.floor(multiColCount || 1)))} 列
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Quick Sequence Fill Popover (Linear / Log10) */}
          <div style={{ position: 'relative' }}>
            <button
              className={`tb-btn ${showSeqPopover ? 'active' : ''}`}
              style={{ height: 27 }}
              onClick={() => {
                setShowMultiColPopover(false);
                setShowSeqPopover((v) => !v);
              }}
              title="一键为选中列生成线性或对数 (Log10) 序列"
            >
              序列填充
            </button>
            {showSeqPopover && (
              <div className="batch-add-popover">
                <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 8 }}>
                  快速序列填充（选中列）
                </div>
                <div className="insp-row" style={{ gridTemplateColumns: '68px 1fr' }}>
                  <span className="insp-label">序列模式</span>
                  <select
                    className="insp-select"
                    value={seqMode}
                    onChange={(e) => setSeqMode(e.target.value as 'linear' | 'log10')}
                  >
                    <option value="linear">线性等差 (Linear)</option>
                    <option value="log10">对数等比 (Log10)</option>
                  </select>
                </div>
                <div className="insp-row" style={{ gridTemplateColumns: '68px 1fr', marginTop: 6 }}>
                  <span className="insp-label">起 / 止值</span>
                  <div className="insp-grid-2">
                    <input
                      type="number"
                      className="insp-input"
                      value={seqStart}
                      onChange={(e) => setSeqStart(Number(e.target.value))}
                    />
                    <input
                      type="number"
                      className="insp-input"
                      value={seqEnd}
                      onChange={(e) => setSeqEnd(Number(e.target.value))}
                    />
                  </div>
                </div>
                <div className="insp-row" style={{ gridTemplateColumns: '68px 1fr', marginTop: 6 }}>
                  <span className="insp-label">生成点数</span>
                  <input
                    type="number"
                    min={2}
                    max={20000}
                    className="insp-input"
                    value={seqCount}
                    onChange={(e) => setSeqCount(Number(e.target.value))}
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 10 }}>
                  <button
                    className="tb-btn"
                    style={{ height: 26, fontSize: 11.5 }}
                    onClick={() => setShowSeqPopover(false)}
                  >
                    取消
                  </button>
                  <button
                    className="tb-btn primary"
                    style={{ height: 26, fontSize: 11.5 }}
                    onClick={applySequenceFill}
                  >
                    生成填充
                  </button>
                </div>
              </div>
            )}
          </div>

          <button
            className="tb-btn"
            style={{ height: 27 }}
            disabled={verificationOnly}
            onClick={() => addRows(50)}
            title={verificationOnly ? readOnlyMessage : '向下追加 50 行（下滑至底部也会自动扩展）'}
          >
            <Rows size={13} /> +50行
          </button>
          <button
            className="tb-btn"
            style={{ height: 26 }}
            disabled={verificationOnly}
            onClick={() => sortBySelectedColumn(true)}
            title={verificationOnly ? readOnlyMessage : '按选中列升序排序'}
          >
            <ArrowUpWideNarrow size={13} />
          </button>
          <button
            className="tb-btn"
            style={{ height: 26 }}
            disabled={verificationOnly}
            onClick={() => sortBySelectedColumn(false)}
            title={verificationOnly ? readOnlyMessage : '按选中列降序排序'}
          >
            <ArrowDownWideNarrow size={13} />
          </button>
          <button
            data-tour-id="mask-rows-btn"
            className="tb-btn"
            style={{ height: 26 }}
            disabled={verificationOnly}
            onClick={toggleMaskSelectedRows}
            title={verificationOnly ? readOnlyMessage : '屏蔽/恢复选中的异常行（拟合自动跳过）'}
          >
            <ShieldAlert size={13} /> 屏蔽行
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', marginRight: 4 }}>
            {activeSheet.columns.length}列 × {rowCount}行
          </span>
          <button
            className="tb-btn"
            style={{ height: 26 }}
            disabled={verificationOnly}
            onClick={handlePasteTsvButton}
            title={verificationOnly ? readOnlyMessage : '从剪贴板粘贴多行多列 Excel/TSV 数据（自动扩展行列）'}
          >
            <ClipboardPaste size={13} /> 粘贴多列
          </button>
          <button className="tb-btn subtle-outline" style={{ height: 26 }} onClick={exportSheetCsv}>
            <Download size={13} /> 导出 CSV
          </button>
        </div>
      </div>

      {/* Clear Visual-Hierarchy Empty-Sheet Action Banner */}
      {isSheetEmpty && (
        <div className="empty-sheet-hint-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="step-pill-tag">第一步</span>
            <span>
              将数据放入表格：直接 <strong>⌘V 粘贴 Excel 多行多列</strong>（自动扩展行列）、拖入{' '}
              <strong>.opju / .csv / .xlsx</strong>，或手工录入后点「绘图预览」。
            </span>
          </div>
          <div style={{ display: 'inline-flex', gap: 6, flexShrink: 0 }}>
            <button className="tb-btn subtle-outline" style={{ height: 24, fontSize: 11 }} onClick={onOpenFilePicker}>
              <FolderOpen size={12} /> 导入文件
            </button>
            <button className="tb-btn" style={{ height: 24, fontSize: 11 }} onClick={onOpenTemplates}>
              <BookOpen size={12} /> 示例模版...
            </button>
          </div>
        </div>
      )}

      {/* Virtualized Origin 5-Row Metadata + Auto-Expanding Data Grid */}
      <div
        ref={scrollContainerRef}
        className="sheet-grid-scroll"
        data-tour-id="workbook-grid"
        onScroll={handleGridScroll}
      >
        <table className="origin-sheet-table">
          <thead>
            {/* Row 1: Short Name + Plot Designation Badge */}
            <tr>
              <th className="row-gutter" title="点击列头选中，⌘/Ctrl+点击多选作图">
                {workbook.name}
              </th>
              {activeSheet.columns.map((col) => {
                const isSel = selectedColumnId === col.id || selectedColIds.includes(col.id);
                return (
                  <th
                    key={col.id}
                    className={`col-th-short ${isSel ? 'selected' : ''}`}
                    title={
                      col.opjuSource?.unresolvedMetadata?.length
                        ? `未解析列属性：${col.opjuSource.unresolvedMetadata.join(', ')}`
                        : undefined
                    }
                    onClick={(e) => toggleSelectColForPlot(col.id, e.metaKey || e.ctrlKey || e.shiftKey)}
                  >
                    <div className="col-short-top">
                      <span style={{ fontWeight: 700, fontSize: 12 }}>{col.shortName}</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                        <button
                          className={`col-desig-badge role-${col.designation}`}
                          title={
                            verificationOnly
                              ? readOnlyMessage
                              : '点击循环切换列角色 (X / Y / yEr / xEr / Z / Label)'
                          }
                          disabled={verificationOnly}
                          onClick={(e) => {
                            e.stopPropagation();
                            cycleDesignation(col);
                          }}
                        >
                          {col.designation === 'None' ? '—' : col.designation}
                        </button>
                        {!verificationOnly && activeSheet.columns.length > 2 && (
                          <button
                            title="删除此列"
                            style={{
                              border: 'none',
                              background: 'transparent',
                              cursor: 'pointer',
                              color: 'var(--text-muted)',
                              padding: 1,
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              updateSheet((s) => ({
                                ...s,
                                columns: s.columns.filter((c) => c.id !== col.id),
                              }));
                            }}
                          >
                            <Trash2 size={11} />
                          </button>
                        )}
                      </div>
                    </div>
                  </th>
                );
              })}
            </tr>

            {/* Row 2: Long Name */}
            <tr className="meta-row">
              <th className="row-gutter">Long Name</th>
              {activeSheet.columns.map((col) => {
                const status = opjuMetadataStatus(col, 'longName');
                return (
                  <td key={`ln_${col.id}`} style={status ? { background: '#fff4d6' } : undefined}>
                    <input
                      className="sheet-meta-input"
                      value={status ? status.label : col.longName}
                      placeholder="长名称"
                      readOnly={verificationOnly}
                      title={status ? status.detail : verificationOnly ? readOnlyMessage : undefined}
                      style={status ? { color: '#92400e', fontWeight: 600 } : undefined}
                      onChange={(e) => updateCol(col.id, (c) => ({ ...c, longName: e.target.value }))}
                    />
                  </td>
                );
              })}
            </tr>

            {/* Row 3: Units */}
            <tr className="meta-row">
              <th className="row-gutter">Units</th>
              {activeSheet.columns.map((col) => {
                const status = opjuMetadataStatus(col, 'units');
                return (
                  <td key={`un_${col.id}`} style={status ? { background: '#fff4d6' } : undefined}>
                    <input
                      className="sheet-meta-input"
                      value={status ? status.label : col.units}
                      placeholder="单位"
                      readOnly={verificationOnly}
                      title={status ? status.detail : verificationOnly ? readOnlyMessage : undefined}
                      style={status ? { color: '#92400e', fontWeight: 600 } : undefined}
                      onChange={(e) => updateCol(col.id, (c) => ({ ...c, units: e.target.value }))}
                    />
                  </td>
                );
              })}
            </tr>

            {/* Row 4: Comments */}
            <tr className="meta-row">
              <th className="row-gutter">Comments</th>
              {activeSheet.columns.map((col) => {
                const status = opjuMetadataStatus(col, 'comments');
                return (
                  <td key={`cm_${col.id}`} style={status ? { background: '#fff4d6' } : undefined}>
                    <input
                      className="sheet-meta-input"
                      value={status ? status.label : col.comments}
                      placeholder="图例说明"
                      readOnly={verificationOnly}
                      title={status ? status.detail : verificationOnly ? readOnlyMessage : undefined}
                      style={status ? { color: '#92400e', fontWeight: 600 } : undefined}
                      onChange={(e) => updateCol(col.id, (c) => ({ ...c, comments: e.target.value }))}
                    />
                  </td>
                );
              })}
            </tr>

            {Array.from({ length: Math.max(0, ...activeSheet.columns.map((c) => c.parameters.length)) }, (_, index) => (
              <tr className="meta-row" key={`parameter_${index}`}><th className="row-gutter">参数 {index + 1}</th>{activeSheet.columns.map((col) => <td key={col.id}><input className="sheet-meta-input" aria-label={`${col.shortName} 参数 ${index + 1}`} value={col.parameters[index] ?? ''} onChange={(event) => updateCol(col.id, (c) => { const parameters = [...c.parameters]; while (parameters.length <= index) parameters.push(''); parameters[index] = event.target.value; return { ...c, parameters }; })} /></td>)}</tr>
            ))}
            {/* Row 5: F(x) Column Formula */}
            <tr className="meta-row fx-row" data-tour-id="workbook-fx-row">
              <th className="row-gutter" title="支持 col(B)/max(col(B))、log10(col(A)) 等 Origin 列公式">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: '#15803D' }}>
                  <Calculator size={10} /> F(x)=
                </span>
              </th>
              {activeSheet.columns.map((col) => (
                <td key={`fx_${col.id}`}>
                  <input
                    className="sheet-meta-input fx"
                    defaultValue={col.formula}
                    readOnly={verificationOnly}
                    placeholder="例: col(B)/max(col(B))"
                    title={verificationOnly ? readOnlyMessage : undefined}
                    onKeyDown={(e) => {
                      if (!verificationOnly && e.key === 'Enter') {
                        applyColumnFormula(col, (e.target as HTMLInputElement).value);
                      }
                    }}
                    onBlur={(e) => {
                      if (!verificationOnly && e.target.value !== col.formula) {
                        applyColumnFormula(col, e.target.value);
                      }
                    }}
                  />
                </td>
              ))}
            </tr>

            {/* Row 6: Embedded Sparklines */}
            <tr className="meta-row spark-row">
              <th className="row-gutter">Sparklines</th>
              {activeSheet.columns.map((col) => (
                <td key={`sp_${col.id}`}>
                  <SparklineSvg col={col} />
                </td>
              ))}
            </tr>
          </thead>

          <tbody>
            {topSpacerH > 0 && (
              <tr style={{ height: topSpacerH }}>
                <td colSpan={activeSheet.columns.length + 1} style={{ border: 'none', padding: 0 }} />
              </tr>
            )}

            {Array.from({ length: visibleEnd - visibleStart }, (_, offset) => {
              const rIdx = visibleStart + offset;
              const rowSelected = selectedRowRange.includes(rIdx);
              return (
                <tr key={rIdx} style={{ height: ROW_HEIGHT }}>
                  <td
                    className="row-gutter"
                    style={{
                      cursor: 'pointer',
                      background: rowSelected ? 'hsl(211, 100%, 90%)' : undefined,
                      color: rowSelected ? 'var(--accent-blue)' : undefined,
                    }}
                    onClick={(e) => {
                      setSelectedRowRange((prev) =>
                        e.metaKey || e.ctrlKey || e.shiftKey
                          ? prev.includes(rIdx)
                            ? prev.filter((x) => x !== rIdx)
                            : [...prev, rIdx]
                          : prev.includes(rIdx) && prev.length === 1
                          ? []
                          : [rIdx]
                      );
                    }}
                  >
                    {rIdx + 1}
                  </td>
                  {activeSheet.columns.map((col, cIdx) => {
                    const val = col.values[rIdx];
                    const cellKey = `${col.id}_${rIdx}`;
                    const isMasked = col.maskedRows.includes(rIdx);
                    const isText = typeof val === 'string';
                    const status = opjuCellStatus(col, rIdx);
                    const isEditing = !verificationOnly && editingCell?.key === cellKey;
                    const displayValue = val === null || val === undefined ? '' : String(val);

                    const commitCellEdit = (draftValue: string) => {
                      if (verificationOnly) return;
                      const parsed = parseEditedCellValue(draftValue, val, col.designation);
                      setEditingCell((prev) => (prev?.key === cellKey ? null : prev));
                      if (Object.is(parsed, val ?? null)) return;
                      updateCol(col.id, (c) => {
                        const nextVals = [...c.values];
                        while (nextVals.length <= rIdx) nextVals.push(null);
                        nextVals[rIdx] = parsed;
                        return { ...c, values: nextVals };
                      });
                    };

                    return (
                      <td
                        key={cellKey}
                        className={isMasked ? 'masked-cell' : undefined}
                        style={
                          status
                            ? status.kind === 'stored-result'
                              ? { background: '#edf6ff', color: '#17375e' }
                              : { background: '#fff4d6', color: '#92400e' }
                            : undefined
                        }
                      >
                        {status ? (
                          <div
                            title={status.detail}
                            style={{
                              padding: '2px 6px',
                              fontSize: 11,
                              lineHeight: 1.2,
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            <span style={{ fontWeight: 600 }}>{status.label}</span>
                            {status.kind === 'stored-result' && (
                              <span style={{ marginLeft: 4, fontSize: 9.5, opacity: 0.8 }}>保存结果</span>
                            )}
                          </div>
                        ) : (
                          <input
                            className={`sheet-cell-input ${isText ? 'is-text' : ''}`}
                            value={isEditing ? editingCell.draft : displayValue}
                            readOnly={verificationOnly}
                            title={verificationOnly ? readOnlyMessage : undefined}
                            onFocus={() => {
                              if (!verificationOnly) setEditingCell({ key: cellKey, draft: displayValue });
                            }}
                            onPaste={(e) => {
                              if (verificationOnly) return;
                              const txt = e.clipboardData.getData('text');
                              if (txt.includes('\t') || txt.includes('\n')) {
                                e.preventDefault();
                                setEditingCell(null);
                                pasteBlockAt(txt, rIdx, cIdx);
                              }
                            }}
                            onChange={(e) => {
                              if (verificationOnly) return;
                              setEditingCell({ key: cellKey, draft: e.target.value });
                            }}
                            onKeyDown={(e) => {
                              if (verificationOnly) return;
                              if (e.key === 'Enter') {
                                commitCellEdit(isEditing ? editingCell.draft : displayValue);
                                (e.currentTarget as HTMLInputElement).blur();
                              } else if (e.key === 'Escape') {
                                setEditingCell(null);
                                (e.currentTarget as HTMLInputElement).blur();
                              }
                            }}
                            onBlur={() => {
                              if (isEditing) {
                                commitCellEdit(editingCell.draft);
                              }
                            }}
                          />
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}

            {bottomSpacerH > 0 && (
              <tr style={{ height: bottomSpacerH }}>
                <td colSpan={activeSheet.columns.length + 1} style={{ border: 'none', padding: 0 }} />
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Bottom Worksheet Tabs */}
      <div className="workbook-sheet-tabs">
        {workbook.sheets.map((sh) => (
          <button
            key={sh.id}
            className={`sheet-tab-btn ${sh.id === activeSheet.id ? 'active' : ''}`}
            onClick={() => onUpdateWorkbook((p) => ({ ...p, activeSheetId: sh.id }))}
          >
            {sh.name}
          </button>
        ))}
        <button
          className="sheet-tab-btn"
          onClick={addWorksheet}
          title="新增工作表"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}
        >
          <Plus size={11} />
        </button>
      </div>
    </div>
  );
};

/* ==================== MatrixBook & Note Report Views ==================== */

export const MatrixBookView: React.FC<{ matrix: MatrixBook }> = ({ matrix }) => (
  <div className="workbook-container">
    <div className="workbook-subbar">
      <span style={{ fontWeight: 700, fontSize: 12 }}>
        {matrix.longName} ({matrix.rows} × {matrix.cols} Grid)
      </span>
      <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
        X: [{matrix.xMin}, {matrix.xMax}] ({matrix.xScale}) · Y: [{matrix.yMin}, {matrix.yMax}] ({matrix.yScale})
      </span>
    </div>
    <div className="sheet-grid-scroll">
      <table className="origin-sheet-table">
        <thead>
          <tr>
            <th className="row-gutter">R \ C</th>
            {Array.from({ length: matrix.cols }, (_, c) => (
              <th key={c} className="col-th-short" style={{ minWidth: 74, textAlign: 'center' }}>
                C{c + 1}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.values.map((row, rIdx) => (
            <tr key={rIdx}>
              <td className="row-gutter">{rIdx + 1}</td>
              {row.map((val, cIdx) => (
                <td key={cIdx} style={{ padding: '2px 6px', fontFamily: 'var(--font-mono)', textAlign: 'right', fontSize: 11 }}>
                  {val.toFixed(2)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </div>
);

export const NoteReportView: React.FC<{ note: NoteWindow }> = ({ note }) => (
  <div className="note-report-view">
    <div className="note-report-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', borderBottom: '2px solid #111827', paddingBottom: 8, marginBottom: 14 }}>
        <h2 style={{ margin: 0, fontSize: 17 }}>{note.longName || note.name}</h2>
        <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
          {note.createdAt}
        </span>
      </div>
      <pre
        style={{
          whiteSpace: 'pre-wrap',
          fontFamily: 'var(--font-ui)',
          fontSize: 13,
          lineHeight: 1.65,
          color: 'var(--text-primary)',
          margin: 0,
        }}
      >
        {note.content}
      </pre>
    </div>
  </div>
);
