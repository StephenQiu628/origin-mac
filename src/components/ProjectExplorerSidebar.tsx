import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Grid,
  Image,
  LineChart,
  Plus,
  Search,
  Table2,
  Trash2,
} from 'lucide-react';
import type { OriginProject, ProjectFolder, WindowKind } from '../types/origin';

interface Props {
  project: OriginProject;
  onSelectWindow: (id: string, kind: WindowKind, asSplitSecondary?: boolean) => void;
  onSelectFolder: (folderId: string) => void;
  onToggleFolder: (folderId: string) => void;
  onCreateFolder: (parentId: string | null) => void;
  onRenameFolder: (folderId: string, nextName: string) => void;
  onRenameWindow: (id: string, kind: WindowKind, name: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onMoveItemToFolder: (itemId: string, kind: WindowKind, targetFolderId: string) => void;
  onDeleteWindow: (itemId: string, kind: WindowKind) => void;
  onCreateNewWorkbook: (folderId: string) => void;
  onOpenPlotPreview: () => void;
}

export const ProjectExplorerSidebar: React.FC<Props> = ({
  project,
  onSelectWindow,
  onSelectFolder,
  onToggleFolder,
  onCreateFolder,
  onRenameFolder,
  onRenameWindow,
  onDeleteFolder,
  onMoveItemToFolder,
  onDeleteWindow,
  onCreateNewWorkbook,
  onOpenPlotPreview,
}) => {
  const [query, setQuery] = useState('');
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);

  const mouseDrag = useRef<{
    id: string; kind: WindowKind; x: number; y: number; moved: boolean;
  } | null>(null);
  const suppressClick = useRef(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const clearMouseDrag = useCallback(() => {
    const drag = mouseDrag.current;
    mouseDrag.current = null;
    if (drag?.moved) suppressClick.current = true;
    setDraggingId(null);
    setDragOverFolderId(null);
  }, []);
  useEffect(() => {
    const folderAt = (e: MouseEvent) => document.elementFromPoint(e.clientX, e.clientY)
      ?.closest<HTMLElement>('[data-folder-id]')?.dataset.folderId;
    const move = (e: MouseEvent) => {
      const drag = mouseDrag.current;
      if (!drag) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
      drag.moved = true;
      e.preventDefault();
      setDraggingId(drag.id);
      setDragOverFolderId(folderAt(e) ?? null);
    };
    const up = (e: MouseEvent) => {
      const drag = mouseDrag.current;
      if (!drag || e.button !== 0) return;
      drag.moved ||= Math.hypot(e.clientX - drag.x, e.clientY - drag.y) >= 5;
      const target = drag.moved ? folderAt(e) : undefined;
      // Clear first: the move callback can unmount this row.
      clearMouseDrag();
      if (target) onMoveItemToFolder(drag.id, drag.kind, target);
    };
    const leave = (e: MouseEvent) => { if (!e.relatedTarget) clearMouseDrag(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') clearMouseDrag(); };
    // Mouse events match the graph editor's native WKWebView drag path. Window
    // listeners keep tracking after the pointer leaves the source row.
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseup', up, true);
    window.addEventListener('mouseout', leave);
    window.addEventListener('blur', clearMouseDrag);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('mouseup', up, true);
      window.removeEventListener('mouseout', leave);
      window.removeEventListener('blur', clearMouseDrag);
      window.removeEventListener('keydown', key);
      clearMouseDrag();
    };
  }, [clearMouseDrag, onMoveItemToFolder]);
  const itemMouseHandlers = (id: string, kind: WindowKind) => ({
    draggable: false,
    onMouseDown: (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0 || (e.target as Element).closest('button')) return;
      suppressClick.current = false;
      mouseDrag.current = { id, kind, x: e.clientX, y: e.clientY, moved: false };
    },
    onClick: (e: React.MouseEvent) => {
      if (suppressClick.current) { suppressClick.current = false; return; }
      onSelectWindow(id, kind, e.altKey);
    },
  });

  const q = query.trim().toLowerCase();
  const matches = (name: string, longName?: string) =>
    !q || name.toLowerCase().includes(q) || (longName ?? '').toLowerCase().includes(q);

  const startRename = (fld: ProjectFolder) => {
    setEditingFolderId(fld.id);
    setEditingText(fld.name);
  };

  const commitRename = () => {
    if (editingFolderId && editingText.trim()) {
      onRenameFolder(editingFolderId, editingText.trim());
    }
    setEditingFolderId(null);
  };

  const renderFolderBranch = (fld: ProjectFolder, depth: number) => {
    const childFolders = project.folders.filter((f) => f.parentId === fld.id);
    const wbs = project.workbooks.filter(
      (w) => w.folderId === fld.id && matches(w.name, w.longName)
    );
    const grs = project.graphs.filter(
      (g) => g.folderId === fld.id && matches(g.name, g.longName)
    );
    const mats = project.matrices.filter(
      (m) => m.folderId === fld.id && matches(m.name, m.longName)
    );
    const assets = (project.assets ?? []).filter(a => a.folderId === fld.id && matches(a.name, a.longName));
    const notes = project.notes.filter(
      (n) => n.folderId === fld.id && matches(n.name, n.longName)
    );

    const isSelectedFolder = project.activeFolderId === fld.id;
    const isDropTarget = dragOverFolderId === fld.id;
    const canDeleteFolder = project.folders.length > 1 && fld.parentId !== null;

    return (
      <div key={fld.id}>
        <div
          data-folder-id={fld.id}
          className={`tree-folder-row ${isSelectedFolder ? 'folder-selected' : ''} ${
            isDropTarget ? 'folder-drop-target' : ''
          }`}
          style={{ paddingLeft: 8 + depth * 14 }}
          onClick={() => onSelectFolder(fld.id)}
          onDoubleClick={(e) => {
            e.stopPropagation();
            startRename(fld);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOverFolderId(fld.id);
          }}
          onDragLeave={() => setDragOverFolderId((cur) => (cur === fld.id ? null : cur))}
          onDrop={(e) => {
            e.preventDefault();
            setDragOverFolderId(null);
            const raw = e.dataTransfer.getData('application/x-originmac-item');
            if (!raw) return;
            try {
              const { id, kind } = JSON.parse(raw) as { id: string; kind: WindowKind };
              onMoveItemToFolder(id, kind, fld.id);
            } catch {
              // ignore malformed payload
            }
          }}
        >
          <span
            style={{ display: 'inline-flex', alignItems: 'center', padding: 1 }}
            onClick={(e) => {
              e.stopPropagation();
              onToggleFolder(fld.id);
            }}
          >
            {fld.expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </span>
          {fld.expanded ? (
            <FolderOpen size={14} color="#D97706" style={{ flexShrink: 0 }} />
          ) : (
            <Folder size={14} color="#D97706" style={{ flexShrink: 0 }} />
          )}

          {editingFolderId === fld.id ? (
            <input
              autoFocus
              className="tree-inline-input"
              value={editingText}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setEditingText(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename();
                if (e.key === 'Escape') setEditingFolderId(null);
              }}
            />
          ) : (
            <span className="tree-item-label" title="双击重命名，可拖入数据表或图表归档">
              {fld.name}
            </span>
          )}

          <div className="tree-row-actions">
            <button
              className="tree-mini-btn"
              title="在此目录下新建子文件夹"
              onClick={(e) => {
                e.stopPropagation();
                onCreateFolder(fld.id);
              }}
            >
              <FolderPlus size={11} />
            </button>
            {canDeleteFolder && (
              <button
                className="tree-mini-btn"
                title="删除此子文件夹"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteFolder(fld.id);
                }}
              >
                <Trash2 size={11} />
              </button>
            )}
          </div>
        </div>

        {fld.expanded && (
          <div>
            {/* Recursive Child Folders */}
            {childFolders.map((sub) => renderFolderBranch(sub, depth + 1))}

            {/* Workbooks */}
            {wbs.map((w) => {
              const isActive = project.activeWindowId === w.id;
              const isSplit = project.splitSecondaryWindowId === w.id;
              return (
                <div
                  key={w.id}
                  data-dragging={draggingId === w.id || undefined}
                  {...itemMouseHandlers(w.id, 'workbook')}
                  className={`tree-item-row ${isActive ? 'active' : isSplit ? 'split-secondary' : ''}`}
                  style={{ paddingLeft: 24 + depth * 14 }}
                  title={`${w.longName || w.name}\n可拖拽归类到其他文件夹 · 按住 ⌥Option 点击分屏对比`}
                >
                  <Table2 size={13} color={isActive ? '#fff' : '#16A34A'} style={{ flexShrink: 0 }} />
                  <span className="tree-item-label">{w.name}</span>
                  <span className="tree-item-sub">{w.sheets[0]?.columns.length ?? 0}列</span>
                  {project.workbooks.length > 1 && (
                    <button
                      className="tree-mini-btn item-del"
                      title="删除工作簿"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteWindow(w.id, 'workbook');
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>
              );
            })}

            {/* Graphs */}
            {grs.map((g) => {
              const isActive = project.activeWindowId === g.id;
              const isSplit = project.splitSecondaryWindowId === g.id;
              return (
                <div
                  key={g.id}
                  data-dragging={draggingId === g.id || undefined}
                  {...itemMouseHandlers(g.id, 'graph')}
                  className={`tree-item-row ${isActive ? 'active' : isSplit ? 'split-secondary' : ''}`}
                  style={{ paddingLeft: 24 + depth * 14 }}
                  title={`${g.longName || g.name}\n可拖拽归类到其他文件夹 · 按住 ⌥Option 点击分屏对比`}
                >
                  <LineChart size={13} color={isActive ? '#fff' : '#DC2626'} style={{ flexShrink: 0 }} />
                  <span className="tree-item-label">{g.name}</span>
                  <span className="tree-item-sub">
                    {g.layers[0]?.curves.length || (g.layers[0]?.matrixSourceId ? '2D' : 0)}
                  </span>
                  <button
                    className="tree-mini-btn item-del"
                    title="删除图表"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteWindow(g.id, 'graph');
                    }}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              );
            })}

            {/* Matrices */}
            {mats.map((m) => {
              const isActive = project.activeWindowId === m.id;
              return (
                <div
                  key={m.id}
                  data-dragging={draggingId === m.id || undefined}
                  {...itemMouseHandlers(m.id, 'matrix')}
                  className={`tree-item-row ${isActive ? 'active' : ''}`}
                  style={{ paddingLeft: 24 + depth * 14 }}
                >
                  <Grid size={13} color={isActive ? '#fff' : '#0891B2'} style={{ flexShrink: 0 }} />
                  <span className="tree-item-label">{m.name}</span>
                  <span className="tree-item-sub">
                    {m.rows}×{m.cols}
                  </span>
                </div>
              );
            })}

            {assets.map(a => (
              <div key={a.id} data-dragging={draggingId === a.id || undefined}
                {...itemMouseHandlers(a.id, 'asset')} className={`tree-item-row ${project.activeWindowId === a.id ? 'active' : ''}`}
                style={{ paddingLeft: 24 + depth * 14 }}>
                <Image size={13} />
                <span className="tree-item-label" onDoubleClick={() => {
                  const name = window.prompt('附件名称', a.name); if (name?.trim()) onRenameWindow(a.id, 'asset', name.trim());
                }}>{a.name}</span>
                <button className="tree-row-delete" title="删除附件" onClick={e => { e.stopPropagation(); onDeleteWindow(a.id, 'asset'); }}><Trash2 size={11} /></button>
              </div>
            ))}
            {/* Notes / Reports */}
            {notes.map((n) => {
              const isActive = project.activeWindowId === n.id;
              return (
                <div
                  key={n.id}
                  data-dragging={draggingId === n.id || undefined}
                  {...itemMouseHandlers(n.id, 'note')}
                  className={`tree-item-row ${isActive ? 'active' : ''}`}
                  style={{ paddingLeft: 24 + depth * 14 }}
                >
                  <FileText size={13} color={isActive ? '#fff' : '#4B5563'} style={{ flexShrink: 0 }} />
                  <span className="tree-item-label">{n.name}</span>
                  <button
                    className="tree-mini-btn item-del"
                    title="删除报告"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteWindow(n.id, 'note');
                    }}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const rootFolders = project.folders.filter((f) => f.parentId === null);

  return (
    <aside className="left-sidebar" aria-label="Project Explorer">
      <div className="sidebar-section-header">
        <span>项目目录</span>
        <div style={{ display: 'flex', gap: 2 }}>
          <button
            className="tb-icon-btn"
            style={{ width: 22, height: 22 }}
            title="在当前选中目录下新建子文件夹"
            onClick={() => onCreateFolder(project.activeFolderId || rootFolders[0]?.id || null)}
          >
            <FolderPlus size={13} />
          </button>
          <button
            className="tb-icon-btn"
            style={{ width: 22, height: 22 }}
            title="在当前目录新建数据表 (Workbook)"
            onClick={() => onCreateNewWorkbook(project.activeFolderId || rootFolders[0]?.id || 'fld_root')}
          >
            <Plus size={13} />
          </button>
          <button
            className="tb-icon-btn"
            style={{ width: 22, height: 22 }}
            title="打开绘图预览新建图表"
            onClick={onOpenPlotPreview}
          >
            <LineChart size={12} />
          </button>
        </div>
      </div>

      <div className="sidebar-search">
        <Search size={12} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索表 / 图 / 目录..."
        />
      </div>

      <div className="explorer-tree">
        {rootFolders.map((fld) => renderFolderBranch(fld, 0))}
      </div>

      <div className="sidebar-footer-tip">
        双击目录重命名 · 拖拽文件归类 · ⌥点击分屏
      </div>
    </aside>
  );
};
