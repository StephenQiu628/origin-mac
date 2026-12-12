import { useState } from 'react';
import type { Workbook, Worksheet } from '../types/origin';

interface Props {
  workbook: Workbook;
  sheet: Worksheet;
  onUpdate: (updater: (book: Workbook) => Workbook) => void;
}

export function WorkbookMetadata({ workbook, sheet, onUpdate }: Props) {
  const [showOriginal, setShowOriginal] = useState(false);
  const [page, setPage] = useState(0);
  const count = Math.max(0, ...sheet.columns.map((c) => c.originalValues?.length ?? 0));
  const currentPage = Math.min(page, Math.max(0, Math.ceil(count / 100) - 1));
  const start = currentPage * 100;
  const setSheet = (field: 'longName' | 'comments', value: string) => onUpdate((book) => ({
    ...book, sheets: book.sheets.map((s) => s.id === sheet.id ? { ...s, [field]: value } : s),
  }));
  return (
    <>
      <details className="workbook-metadata">
        <summary>{workbook.longName || workbook.name} / {sheet.longName || sheet.name} · 表格信息与原始数据</summary>
        <div className="metadata-fields">
          <label>工作簿标题<input aria-label="工作簿标题" value={workbook.longName} onChange={(e) => onUpdate((b) => ({ ...b, longName: e.target.value }))} /></label>
          <label>工作簿注释<input aria-label="工作簿注释" value={workbook.comments ?? ''} onChange={(e) => onUpdate((b) => ({ ...b, comments: e.target.value }))} /></label>
          <label>工作表标题<input aria-label="工作表标题" value={sheet.longName ?? ''} onChange={(e) => setSheet('longName', e.target.value)} /></label>
          <label>工作表注释<input aria-label="工作表注释" value={sheet.comments ?? ''} onChange={(e) => setSheet('comments', e.target.value)} /></label>
        </div>
        <button className="tb-btn subtle-outline" disabled={!count} onClick={() => setShowOriginal(true)}>查看原始快照（{count} 行）</button>
        {!count && <span> 此表没有保存原始快照</span>}
        <details><summary>来源与自定义信息</summary><pre>{JSON.stringify({ workbook: workbook.metadata ?? {}, sheet: sheet.metadata ?? {}, columns: sheet.columns.map((c) => ({ name: c.shortName, metadata: c.metadata ?? {} })) }, null, 2)}</pre></details>
      </details>
      {showOriginal && (
        <div className="original-data-overlay">
          <section className="original-data-dialog" role="dialog" aria-modal="true" aria-label="原始数据快照">
            <div className="asset-heading"><h2>原始数据快照 · {sheet.name}</h2><button autoFocus className="tb-btn subtle-outline" onClick={() => setShowOriginal(false)}>关闭</button></div>
            <p>此处为只读的输入快照。主表编辑和列计算不会改写这些值；完整源文件可另存为工程附件。</p>
            <div className="original-data-table"><table className="origin-sheet-table"><thead><tr><th>行</th>{sheet.columns.map((c) => <th key={c.id}>{c.shortName} · {c.originalMetadata?.longName ?? c.longName}{(c.originalMetadata?.units ?? c.units) ? ` (${c.originalMetadata?.units ?? c.units})` : ''}</th>)}</tr><tr><th>原始注释</th>{sheet.columns.map((c) => <th key={c.id}>{c.originalMetadata?.comments ?? '未记录原注释'}</th>)}</tr></thead>
              <tbody>{Array.from({ length: Math.min(100, count - start) }, (_, i) => <tr key={start + i}><th>{start + i + 1}</th>{sheet.columns.map((c) => <td key={c.id}>{c.originalValues === undefined ? '无快照' : c.originalValues[start + i] === null ? '∅' : String(c.originalValues[start + i] ?? '')}</td>)}</tr>)}</tbody>
            </table></div>
            <div className="asset-heading"><button disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>上一页</button><span>{start + 1}–{Math.min(count, start + 100)} / {count} 行 · ∅ = 缺失值</span><button disabled={start + 100 >= count} onClick={() => setPage(currentPage + 1)}>下一页</button></div>
          </section>
        </div>
      )}
    </>
  );
}
