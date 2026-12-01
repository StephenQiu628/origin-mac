import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  Grid,
  LineChart,
  Plus,
  Search,
  Sparkles,
  Table2,
} from 'lucide-react';
import type { OriginProject, WindowKind } from '../types/origin';
import { SCIENTIFIC_TEMPLATES } from '../templates/scientificTemplates';

interface Props {
  project: OriginProject;
  activeTemplateId: string;
  onSelectWindow: (id: string, kind: WindowKind, asSplitSecondary?: boolean) => void;
  onToggleFolder: (folderId: string) => void;
  onLoadTemplate: (templateId: string) => void;
  onCreateNewWindow: (kind: 'workbook' | 'graph' | 'note') => void;
}

export const ProjectExplorerSidebar: React.FC<Props> = ({
  project,
  activeTemplateId,
  onSelectWindow,
  onToggleFolder,
  onLoadTemplate,
  onCreateNewWindow,
}) => {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();

  const matches = (name: string, longName?: string) =>
    !q || name.toLowerCase().includes(q) || (longName ?? '').toLowerCase().includes(q);

  return (
    <aside className="left-sidebar" aria-label="Project Explorer">
      <div className="sidebar-section-header">
        <span>Project Explorer</span>
        <div style={{ display: 'flex', gap: 3 }}>
          <button
            className="tb-btn"
            style={{ height: 20, padding: '0 4px', fontSize: 10.5 }}
            title="新建数据表 (Workbook)"
            onClick={() => onCreateNewWindow('workbook')}
          >
            <Plus size={11} /> 表
          </button>
          <button
            className="tb-btn"
            style={{ height: 20, padding: '0 4px', fontSize: 10.5 }}
            title="新建科研图 (Graph)"
            onClick={() => onCreateNewWindow('graph')}
          >
            <Plus size={11} /> 图
          </button>
        </div>
      </div>

      <div className="sidebar-search">
        <Search size={12} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="筛选表 / 图 / 报告..."
        />
      </div>

      <div className="explorer-tree">
        {project.folders.map((fld) => {
          const wbs = project.workbooks.filter(
            (w) => w.folderId === fld.id && matches(w.name, w.longName)
          );
          const grs = project.graphs.filter(
            (g) => g.folderId === fld.id && matches(g.name, g.longName)
          );
          const mats = project.matrices.filter(
            (m) => m.folderId === fld.id && matches(m.name, m.longName)
          );
          const notes = project.notes.filter(
            (n) => n.folderId === fld.id && matches(n.name, n.longName)
          );

          return (
            <div key={fld.id}>
              <div className="tree-folder-row" onClick={() => onToggleFolder(fld.id)}>
                {fld.expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                {fld.expanded ? (
                  <FolderOpen size={14} color="#D97706" />
                ) : (
                  <Folder size={14} color="#D97706" />
                )}
                <span className="tree-item-label">{fld.name}</span>
              </div>

              {fld.expanded && (
                <div style={{ paddingLeft: 14 }}>
                  {grs.map((g) => {
                    const isActive = project.activeWindowId === g.id;
                    const isSplit = project.splitSecondaryWindowId === g.id;
                    return (
                      <div
                        key={g.id}
                        className={`tree-item-row ${isActive ? 'active' : isSplit ? 'split-secondary' : ''}`}
                        title={`${g.longName}\n提示：按住 ⌥Option/Alt 点击可设为右/左分屏窗口`}
                        onClick={(e) => onSelectWindow(g.id, 'graph', e.altKey)}
                      >
                        <LineChart size={13} color={isActive ? '#fff' : '#DC2626'} />
                        <span className="tree-item-label">{g.name}</span>
                        <span className="tree-item-sub">
                          {g.layers[0]?.curves.length || (g.layers[0]?.matrixSourceId ? '2D' : 0)}
                        </span>
                      </div>
                    );
                  })}

                  {wbs.map((w) => {
                    const isActive = project.activeWindowId === w.id;
                    const isSplit = project.splitSecondaryWindowId === w.id;
                    return (
                      <div
                        key={w.id}
                        className={`tree-item-row ${isActive ? 'active' : isSplit ? 'split-secondary' : ''}`}
                        title={`${w.longName}\n提示：按住 ⌥Option/Alt 点击可设为分屏联动窗口`}
                        onClick={(e) => onSelectWindow(w.id, 'workbook', e.altKey)}
                      >
                        <Table2 size={13} color={isActive ? '#fff' : '#16A34A'} />
                        <span className="tree-item-label">{w.name}</span>
                        <span className="tree-item-sub">
                          {w.sheets[0]?.columns.length ?? 0}列
                        </span>
                      </div>
                    );
                  })}

                  {mats.map((m) => {
                    const isActive = project.activeWindowId === m.id;
                    return (
                      <div
                        key={m.id}
                        className={`tree-item-row ${isActive ? 'active' : ''}`}
                        onClick={(e) => onSelectWindow(m.id, 'matrix', e.altKey)}
                      >
                        <Grid size={13} color={isActive ? '#fff' : '#0891B2'} />
                        <span className="tree-item-label">{m.name}</span>
                        <span className="tree-item-sub">
                          {m.rows}×{m.cols}
                        </span>
                      </div>
                    );
                  })}

                  {notes.map((n) => {
                    const isActive = project.activeWindowId === n.id;
                    return (
                      <div
                        key={n.id}
                        className={`tree-item-row ${isActive ? 'active' : ''}`}
                        onClick={(e) => onSelectWindow(n.id, 'note', e.altKey)}
                      >
                        <FileText size={13} color={isActive ? '#fff' : '#4B5563'} />
                        <span className="tree-item-label">{n.name}</span>
                        <span className="tree-item-sub">报告</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Built-in Scientific Templates Quick Switcher */}
      <div className="template-gallery-box">
        <div
          className="sidebar-section-header"
          style={{ padding: '2px 2px 6px', display: 'flex', alignItems: 'center', gap: 4 }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Sparkles size={11} color="#2563EB" /> 科研场景模版库
          </span>
        </div>
        <div className="template-pill-list">
          {SCIENTIFIC_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              id={`tpl-btn-${tpl.id}`}
              className={`template-pill-btn ${activeTemplateId === tpl.id ? 'current' : ''}`}
              title={tpl.description}
              onClick={() => onLoadTemplate(tpl.id)}
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {tpl.name}
              </span>
              <span className="template-tag">{tpl.badge}</span>
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
};
