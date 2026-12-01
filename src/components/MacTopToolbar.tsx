import React, { useState } from 'react';
import {
  Binary,
  BookOpen,
  ChevronDown,
  Columns2,
  FilePlus2,
  FolderOpen,
  LineChart,
  PanelLeft,
  PanelRight,
  Save,
  Table2,
} from 'lucide-react';
import type { OriginProject } from '../types/origin';

interface Props {
  project: OriginProject;
  leftOpen: boolean;
  rightOpen: boolean;
  splitActive: boolean;
  onToggleLeft: () => void;
  onToggleRight: () => void;
  onToggleSplit: () => void;
  onNewEmptyProject: () => void;
  onOpenFilePicker: () => void;
  onSaveOmacProject: () => void;
  onOpenTemplatesModal: () => void;
  onShowDiagnostics: () => void;
  onOpenPlotPreview: () => void;
  onNewWorkbook: () => void;
}

export const MacTopToolbar: React.FC<Props> = ({
  project,
  leftOpen,
  rightOpen,
  splitActive,
  onToggleLeft,
  onToggleRight,
  onToggleSplit,
  onNewEmptyProject,
  onOpenFilePicker,
  onSaveOmacProject,
  onOpenTemplatesModal,
  onShowDiagnostics,
  onOpenPlotPreview,
  onNewWorkbook,
}) => {
  const [fileMenuOpen, setFileMenuOpen] = useState(false);

  // Detect native Tauri macOS desktop window (Overlay titleBarStyle reserves 78px on left for real traffic lights)
  const isTauriDesktop =
    typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

  return (
    <header
      className={`mac-unified-toolbar ${isTauriDesktop ? 'is-tauri-mac' : ''}`}
      data-tauri-drag-region
      onMouseLeave={() => setFileMenuOpen(false)}
    >
      {/* Left Cluster: Sidebar Toggle + File Menu + Project Name */}
      <div className="unified-tb-left">
        <button
          className={`tb-icon-btn ${leftOpen ? 'active' : ''}`}
          title="显示/隐藏左侧项目目录"
          onClick={onToggleLeft}
        >
          <PanelLeft size={15} />
        </button>

        <div className="mac-menu-trigger">
          <button
            className={`tb-btn ${fileMenuOpen ? 'active' : ''}`}
            onClick={() => setFileMenuOpen((v) => !v)}
          >
            <span>文件</span>
            <ChevronDown size={12} />
          </button>

          {fileMenuOpen && (
            <div className="mac-dropdown-menu">
              <button
                className="mac-dropdown-item"
                onClick={() => {
                  setFileMenuOpen(false);
                  onNewEmptyProject();
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <FilePlus2 size={13} /> 新建空白工程
                </span>
                <span className="mac-shortcut">⇧⌘N</span>
              </button>
              <button
                className="mac-dropdown-item"
                onClick={() => {
                  setFileMenuOpen(false);
                  onOpenFilePicker();
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <FolderOpen size={13} /> 打开 .opju / CSV / Excel...
                </span>
                <span className="mac-shortcut">⌘O</span>
              </button>
              <button
                className="mac-dropdown-item"
                onClick={() => {
                  setFileMenuOpen(false);
                  onNewWorkbook();
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <Table2 size={13} /> 新建数据表 (Workbook)
                </span>
              </button>
              <div className="mac-dropdown-divider" />
              <button
                className="mac-dropdown-item"
                onClick={() => {
                  setFileMenuOpen(false);
                  onSaveOmacProject();
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <Save size={13} /> 保存工程 (.omac)
                </span>
                <span className="mac-shortcut">⌘S</span>
              </button>
              <div className="mac-dropdown-divider" />
              <button
                className="mac-dropdown-item"
                onClick={() => {
                  setFileMenuOpen(false);
                  onOpenTemplatesModal();
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <BookOpen size={13} /> 科研示例模版库...
                </span>
              </button>
            </div>
          )}
        </div>

        <div className="toolbar-sep" />

        <div className="unified-project-title" data-tauri-drag-region title={project.name}>
          <span className="project-name-text" data-tauri-drag-region>{project.name}</span>
          {project.opjuDiagnostics && (
            <span className="project-format-tag" data-tauri-drag-region>
              {project.opjuDiagnostics.magicHeader.split(/\s+/)[0]}
            </span>
          )}
        </div>
      </div>

      {/* Center Cluster: Primary Focused Actions (No Accidental Auto-Creation!) */}
      <div className="unified-tb-center">
        <button
          id="open-opju-btn"
          className="tb-btn subtle-outline"
          onClick={onOpenFilePicker}
          title="导入 Origin .opju 工程或 CSV / Excel 数据 (支持直接拖入窗口)"
        >
          <FolderOpen size={13} /> 打开 .opju / 数据
        </button>

        <button
          id="open-plot-preview-btn"
          className="tb-btn primary"
          onClick={onOpenPlotPreview}
          title="打开交互式绘图预览：自由切换折线/散点/柱状/堆叠并实时预览，确认后再加入项目"
        >
          <LineChart size={13} /> 绘图预览...
        </button>

        {project.opjuDiagnostics && (
          <button
            id="opju-diag-btn"
            className="tb-btn subtle-outline"
            onClick={onShowDiagnostics}
            title="查看 .opju 二进制块级解析报告与原图对照"
          >
            <Binary size={13} color="#0891B2" /> .opju 诊断
          </button>
        )}
      </div>

      {/* Right Cluster: Layout Controls */}
      <div className="unified-tb-right">
        <button
          className={`tb-icon-btn ${splitActive ? 'active' : ''}`}
          title="切换表图并排分屏联动"
          onClick={onToggleSplit}
        >
          <Columns2 size={15} />
        </button>
        <button
          className={`tb-icon-btn ${rightOpen ? 'active' : ''}`}
          title="显示/隐藏右侧属性与拟合检查器"
          onClick={onToggleRight}
        >
          <PanelRight size={15} />
        </button>
      </div>
    </header>
  );
};
