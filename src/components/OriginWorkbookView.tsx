import React, { useMemo, useState } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowUpWideNarrow,
  BookOpen,
  Calculator,
  ClipboardPaste,
  Columns,
  Download,
  FolderOpen,
  LineChart,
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
import { csvCell, saveBlob } from '../core/exportUtils';

interface WorkbookViewProps {
  workbook: Workbook;
  selectedColumnId: string | null;
  onSelectColumn: (colId: string) => void;
  onUpdateWorkbook: (updater: (prev: Workbook) => Workbook) => void;
  onOpenPlotPreview: (workbookId: string, selectedYColIds: string[]) => void;
  onOpenFilePicker: () => void;
  onOpenTemplates: () => void;
}

const DESIGNATION_CYCLE: ColumnDesignation[] = ['X', 'Y', 'yEr', 'xEr', 'Z', 'Label', 'None'];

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
}) => {
  const activeSheet =
    workbook.sheets.find((s) => s.id === workbook.activeSheetId) ?? workbook.sheets[0];

  const [selectedColIds, setSelectedColIds] = useState<string[]>(() => {
    const ys = activeSheet?.columns.filter((c) => c.designation === 'Y').map((c) => c.id) ?? [];
    return ys.slice(0, 3);
  });
  const [selectedRowRange, setSelectedRowRange] = useState<number[]>([]);
  const [exportMessage, setExportMessage] = useState('');

  if (!activeSheet) return null;

  const rowCount = Math.max(12, ...activeSheet.columns.map((c) => c.values.length));

  const updateSheet = (updater: (sheet: Worksheet) => Worksheet) => {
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
      updateSheet((sheet) => ({
        ...sheet,
        columns: sheet.columns.map((c) => c.id === col.id
          ? { ...c, formula: expr, values: computed } : c),
      }));
      setExportMessage(`已更新 ${col.shortName} 列公式`);
    } catch (error) {
      setExportMessage(`列公式未应用：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const addColumn = () => {
    const idx = activeSheet.columns.length;
    const shortName =
      idx < 26 ? String.fromCharCode(65 + idx) : `C${idx + 1}`;
    const newCol: DataColumn = {
      id: `col_${Date.now()}`,
      shortName,
      longName: `Column ${shortName}`,
      units: '',
      comments: '',
      parameters: [],
      formula: '',
      designation: 'Y',
      values: Array(rowCount).fill(null),
      maskedRows: [],
    };
    updateSheet((s) => ({ ...s, columns: [...s.columns, newCol] }));
    onSelectColumn(newCol.id);
  };

  const addRows = (count = 10) => {
    updateSheet((s) => ({
      ...s,
      columns: s.columns.map((c) => ({
        ...c,
        values: [...c.values, ...Array(count).fill(null)],
      })),
    }));
  };

  const addWorksheet = () => {
    const newSheet: Worksheet = {
      id: `sh_${Date.now()}`,
      name: `Sheet${workbook.sheets.length + 1}`,
      columns: [
        {
          id: `col_${Date.now()}_a`,
          shortName: 'A',
          longName: 'X',
          units: '',
          comments: '',
          parameters: [],
          formula: '',
          designation: 'X',
          values: Array(15).fill(null),
          maskedRows: [],
        },
        {
          id: `col_${Date.now()}_b`,
          shortName: 'B',
          longName: 'Y',
          units: '',
          comments: '',
          parameters: [],
          formula: '',
          designation: 'Y',
          values: Array(15).fill(null),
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

  const handlePasteTsv = async () => {
    try {
      const txt = await navigator.clipboard.readText();
      if (!txt.trim()) return;
      const lines = txt.trim().split(/\r?\n/);
      const parsedRows = lines.map((line) => line.split(/\t|,/));
      const maxCols = Math.max(...parsedRows.map((r) => r.length));

      updateSheet((s) => {
        const cols = [...s.columns];
        while (cols.length < maxCols) {
          const idx = cols.length;
          cols.push({
            id: `col_paste_${Date.now()}_${idx}`,
            shortName: String.fromCharCode(65 + (idx % 26)),
            longName: `Col ${idx + 1}`,
            units: '',
            comments: '',
            parameters: [],
            formula: '',
            designation: idx === 0 ? 'X' : 'Y',
            values: [],
            maskedRows: [],
          });
        }
        return {
          ...s,
          columns: cols.map((c, cIdx) => {
            if (cIdx >= maxCols) return c;
            const vals = parsedRows.map((row) => {
              const raw = row[cIdx]?.trim() ?? '';
              if (!raw) return null;
              const num = Number(raw);
              return !Number.isNaN(num) ? num : raw;
            });
            return { ...c, values: vals };
          }),
        };
      });
    } catch {
      // Clipboard permission may be restricted in sandboxed browser preview
    }
  };

  const exportSheetCsv = async () => {
    const headerRow = activeSheet.columns
      .map((c) => csvCell(`${c.longName || c.shortName}${c.units ? ` (${c.units})` : ''}`)).join(',');
    const lines = [headerRow];
    const length = Math.max(0, ...activeSheet.columns.map((c) => c.values.length));
    for (let r = 0; r < length; r++) {
      lines.push(activeSheet.columns.map((c) => csvCell(c.values[r])).join(','));
    }
    try {
      const blob = new Blob(['\uFEFF', lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const path = await saveBlob(blob, `${workbook.name}_${activeSheet.name}.csv`, 'csv');
      setExportMessage(path ? `已保存：${path}` : '已取消导出');
    } catch (error) {
      setExportMessage(`导出失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const isSheetEmpty = activeSheet.columns.every((c) =>
    c.values.every((v) => v === null || v === '')
  );

  const openPreview = () => {
    const xCol = activeSheet.columns.find((c) => c.designation === 'X') ?? activeSheet.columns[0];
    let yIds = selectedColIds.filter((id) => id !== xCol?.id);
    if (yIds.length === 0) {
      yIds = activeSheet.columns
        .filter((c) => c.id !== xCol?.id && c.designation === 'Y')
        .map((c) => c.id);
    }
    onOpenPlotPreview(workbook.id, yIds);
  };

  const toggleSelectColForPlot = (colId: string, multi: boolean) => {
    onSelectColumn(colId);
    setSelectedColIds((prev) => {
      if (!multi) return [colId];
      return prev.includes(colId) ? prev.filter((id) => id !== colId) : [...prev, colId];
    });
  };

  return (
    <div className="workbook-container">
      {exportMessage && <div role="status" className="export-status">{exportMessage}</div>}
      {/* Worksheet Mini Toolbar */}
      <div className="workbook-subbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
          <button
            id="wb-open-plot-preview"
            className="tb-btn primary"
            style={{ height: 25, fontSize: 11 }}
            onClick={openPreview}
            title="打开绘图设置与实时预览，确认后再加入左侧工程目录"
          >
            <LineChart size={13} /> 绘图预览...
          </button>
          <div className="toolbar-sep" />
          <button className="tb-btn" style={{ height: 25 }} onClick={addColumn} title="添加新列">
            <Columns size={13} /> +列
          </button>
          <button className="tb-btn" style={{ height: 25 }} onClick={() => addRows(10)} title="追加10行">
            <Rows size={13} /> +10行
          </button>
          <button
            className="tb-btn"
            style={{ height: 25 }}
            onClick={() => sortBySelectedColumn(true)}
            title="按选中列升序排序"
          >
            <ArrowUpWideNarrow size={13} />
          </button>
          <button
            className="tb-btn"
            style={{ height: 25 }}
            onClick={() => sortBySelectedColumn(false)}
            title="按选中列降序排序"
          >
            <ArrowDownWideNarrow size={13} />
          </button>
          <button
            className="tb-btn"
            style={{ height: 25 }}
            onClick={toggleMaskSelectedRows}
            title="屏蔽/恢复选中的异常行（拟合自动跳过）"
          >
            <ShieldAlert size={13} /> 屏蔽行
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <button className="tb-btn" style={{ height: 25 }} onClick={handlePasteTsv} title="从剪贴板粘贴 Excel/TSV 数据">
            <ClipboardPaste size={13} /> 粘贴数据
          </button>
          <button className="tb-btn subtle-outline" style={{ height: 25 }} onClick={exportSheetCsv}>
            <Download size={13} /> 导出 CSV
          </button>
        </div>
      </div>

      {/* Calm Empty-Sheet Quick Start Bar (disappears automatically once data is entered/imported) */}
      {isSheetEmpty && (
        <div className="empty-sheet-hint-bar">
          <span>当前为空白工作表：可直接输入或粘贴数据、将 <strong>.opju / .csv / .xlsx</strong> 拖入窗口，或</span>
          <div style={{ display: 'inline-flex', gap: 6, flexShrink: 0 }}>
            <button className="tb-btn subtle-outline" style={{ height: 24, fontSize: 11 }} onClick={onOpenFilePicker}>
              <FolderOpen size={12} /> 导入 .opju / 数据
            </button>
            <button className="tb-btn" style={{ height: 24, fontSize: 11 }} onClick={onOpenTemplates}>
              <BookOpen size={12} /> 加载科研示例学习...
            </button>
          </div>
        </div>
      )}

      {/* Origin 5-Row Metadata + Data Grid */}
      <div className="sheet-grid-scroll">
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
                    onClick={(e) => toggleSelectColForPlot(col.id, e.metaKey || e.ctrlKey || e.shiftKey)}
                  >
                    <div className="col-short-top">
                      <span style={{ fontWeight: 700, fontSize: 12 }}>{col.shortName}</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                        <button
                          className={`col-desig-badge role-${col.designation}`}
                          title="点击循环切换列角色 (X / Y / yEr / xEr / Z / Label)"
                          onClick={(e) => {
                            e.stopPropagation();
                            cycleDesignation(col);
                          }}
                        >
                          {col.designation === 'None' ? '—' : col.designation}
                        </button>
                        {activeSheet.columns.length > 2 && (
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
              {activeSheet.columns.map((col) => (
                <td key={`ln_${col.id}`}>
                  <input
                    className="sheet-meta-input"
                    value={col.longName}
                    placeholder="长名称"
                    onChange={(e) => updateCol(col.id, (c) => ({ ...c, longName: e.target.value }))}
                  />
                </td>
              ))}
            </tr>

            {/* Row 3: Units */}
            <tr className="meta-row">
              <th className="row-gutter">Units</th>
              {activeSheet.columns.map((col) => (
                <td key={`un_${col.id}`}>
                  <input
                    className="sheet-meta-input"
                    value={col.units}
                    placeholder="单位"
                    onChange={(e) => updateCol(col.id, (c) => ({ ...c, units: e.target.value }))}
                  />
                </td>
              ))}
            </tr>

            {/* Row 4: Comments */}
            <tr className="meta-row">
              <th className="row-gutter">Comments</th>
              {activeSheet.columns.map((col) => (
                <td key={`cm_${col.id}`}>
                  <input
                    className="sheet-meta-input"
                    value={col.comments}
                    placeholder="图例说明"
                    onChange={(e) => updateCol(col.id, (c) => ({ ...c, comments: e.target.value }))}
                  />
                </td>
              ))}
            </tr>

            {/* Row 5: F(x) Column Formula */}
            <tr className="meta-row fx-row">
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
                    placeholder="例: col(B)/max(col(B))"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        applyColumnFormula(col, (e.target as HTMLInputElement).value);
                      }
                    }}
                    onBlur={(e) => {
                      if (e.target.value !== col.formula) {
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
            {Array.from({ length: rowCount }, (_, rIdx) => {
              const rowSelected = selectedRowRange.includes(rIdx);
              return (
                <tr key={rIdx}>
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
                  {activeSheet.columns.map((col) => {
                    const val = col.values[rIdx];
                    const isMasked = col.maskedRows.includes(rIdx);
                    const isText = typeof val === 'string';
                    return (
                      <td key={`${col.id}_${rIdx}`} className={isMasked ? 'masked-cell' : undefined}>
                        <input
                          className={`sheet-cell-input ${isText ? 'is-text' : ''}`}
                          key={String(val ?? '')}
                          defaultValue={val === null || val === undefined ? '' : String(val)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') { e.currentTarget.value = String(val ?? ''); e.currentTarget.blur(); }
                            if (e.key === 'Enter') e.currentTarget.blur();
                          }}
                          onBlur={(e) => {
                            const raw = e.target.value;
                            updateCol(col.id, (c) => {
                              const nextVals = [...c.values];
                              while (nextVals.length <= rIdx) nextVals.push(null);
                              if (raw.trim() === '') {
                                nextVals[rIdx] = null;
                              } else {
                                const num = Number(raw);
                                nextVals[rIdx] = Number.isFinite(num) ? num : raw;
                              }
                              return { ...c, values: nextVals };
                            });
                          }}
                        />
                      </td>
                    );
                  })}
                </tr>
              );
            })}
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
