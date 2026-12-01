import React, { useState } from 'react';
import {
  Activity,
  BarChart3,
  Binary,
  Columns2,
  FolderOpen,
  LineChart,
  PanelLeft,
  PanelRight,
  Save,
  ScatterChart,
  Sparkles,
  Upload,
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
  onOpenFilePicker: () => void;
  onSaveOmacProject: () => void;
  onShowDiagnostics: () => void;
  onQuickPlotType: (plotType: 'line' | 'scatter' | 'line_symbol' | 'column' | 'stacked_offset') => void;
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
  onOpenFilePicker,
  onSaveOmacProject,
  onShowDiagnostics,
  onQuickPlotType,
  onNewWorkbook,
}) => {
  const [openMenu, setOpenMenu] = useState<string | null>(null);

  const toggleMenu = (name: string) => setOpenMenu((m) => (m === name ? null : name));

  return (
    <header className="mac-topbar" onMouseLeave={() => setOpenMenu(null)}>
      {/* Row 1: macOS Window Titlebar & Menubar */}
      <div className="mac-window-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div className="mac-traffic-lights" aria-hidden="true">
            <span className="traffic-dot close" />
            <span className="traffic-dot minimize" />
            <span className="traffic-dot zoom" />
          </div>

          <nav className="mac-menubar" aria-label="Application Menu">
            <div className="mac-menu-trigger">
              <button
                className={`mac-menu-btn brand ${openMenu === 'app' ? 'open' : ''}`}
                onClick={() => toggleMenu('app')}
              >
                OriginMac
              </button>
              {openMenu === 'app' && (
                <div className="mac-dropdown-menu">
                  <button className="mac-dropdown-item" onClick={() => { setOpenMenu(null); onShowDiagnostics(); }}>
                    <span>关于 OriginMac & .opju 解析引擎</span>
                  </button>
                </div>
              )}
            </div>

            <div className="mac-menu-trigger">
              <button
                className={`mac-menu-btn ${openMenu === 'file' ? 'open' : ''}`}
                onClick={() => toggleMenu('file')}
              >
                文件 (File)
              </button>
              {openMenu === 'file' && (
                <div className="mac-dropdown-menu">
                  <button className="mac-dropdown-item" onClick={() => { setOpenMenu(null); onOpenFilePicker(); }}>
                    <span>打开 .opju / CSV / Excel...</span>
                    <span className="mac-shortcut">⌘O</span>
                  </button>
                  <button className="mac-dropdown-item" onClick={() => { setOpenMenu(null); onNewWorkbook(); }}>
                    <span>新建科研数据表 (Workbook)</span>
                    <span className="mac-shortcut">⌘N</span>
                  </button>
                  <div className="mac-dropdown-divider" />
                  <button className="mac-dropdown-item" onClick={() => { setOpenMenu(null); onSaveOmacProject(); }}>
                    <span>保存为 .omac 原生工程</span>
                    <span className="mac-shortcut">⌘S</span>
                  </button>
                </div>
              )}
            </div>

            <div className="mac-menu-trigger">
              <button
                className={`mac-menu-btn ${openMenu === 'plot' ? 'open' : ''}`}
                onClick={() => toggleMenu('plot')}
              >
                绘图 (Plot)
              </button>
              {openMenu === 'plot' && (
                <div className="mac-dropdown-menu">
                  <button className="mac-dropdown-item" onClick={() => { setOpenMenu(null); onQuickPlotType('line'); }}>
                    <span>Line (折线图)</span>
                  </button>
                  <button className="mac-dropdown-item" onClick={() => { setOpenMenu(null); onQuickPlotType('scatter'); }}>
                    <span>Scatter (散点图)</span>
                  </button>
                  <button className="mac-dropdown-item" onClick={() => { setOpenMenu(null); onQuickPlotType('line_symbol'); }}>
                    <span>Line + Symbol (点线图)</span>
                  </button>
                  <button className="mac-dropdown-item" onClick={() => { setOpenMenu(null); onQuickPlotType('stacked_offset'); }}>
                    <span>Stacked Lines by Y Offset (偏移堆叠谱)</span>
                  </button>
                  <button className="mac-dropdown-item" onClick={() => { setOpenMenu(null); onQuickPlotType('column'); }}>
                    <span>Column / Bar (分组柱状图)</span>
                  </button>
                </div>
              )}
            </div>

            <div className="mac-menu-trigger">
              <button
                className={`mac-menu-btn ${openMenu === 'view' ? 'open' : ''}`}
                onClick={() => toggleMenu('view')}
              >
                视图 (View)
              </button>
              {openMenu === 'view' && (
                <div className="mac-dropdown-menu">
                  <button className="mac-dropdown-item" onClick={() => { setOpenMenu(null); onToggleLeft(); }}>
                    <span>切换左侧 Project Explorer</span>
                  </button>
                  <button className="mac-dropdown-item" onClick={() => { setOpenMenu(null); onToggleRight(); }}>
                    <span>切换右侧属性与拟合检查器</span>
                  </button>
                  <button className="mac-dropdown-item" onClick={() => { setOpenMenu(null); onToggleSplit(); }}>
                    <span>切换表图并排分屏联动 (Split View)</span>
                  </button>
                </div>
              )}
            </div>
          </nav>
        </div>

        <div className="mac-project-pill" title={project.name}>
          <Sparkles size={12} color="#2563EB" />
          <span>{project.name}</span>
          {project.opjuDiagnostics && (
            <span style={{ color: 'var(--accent-teal)', fontWeight: 700 }}>
              [{project.opjuDiagnostics.magicHeader.split(/\s+/)[0]}]
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            className={`tb-btn ${leftOpen ? 'active' : ''}`}
            style={{ height: 24, padding: '0 6px' }}
            title="显示/隐藏 Project Explorer"
            onClick={onToggleLeft}
          >
            <PanelLeft size={14} />
          </button>
          <button
            className={`tb-btn ${splitActive ? 'active' : ''}`}
            style={{ height: 24, padding: '0 6px' }}
            title="表图左右分屏联动"
            onClick={onToggleSplit}
          >
            <Columns2 size={14} />
          </button>
          <button
            className={`tb-btn ${rightOpen ? 'active' : ''}`}
            style={{ height: 24, padding: '0 6px' }}
            title="显示/隐藏右侧检查器"
            onClick={onToggleRight}
          >
            <PanelRight size={14} />
          </button>
        </div>
      </div>

      {/* Row 2: Scientific Quick Action Ribbon */}
      <div className="mac-action-toolbar">
        <div className="toolbar-cluster">
          <button
            id="open-opju-btn"
            className="tb-btn primary"
            onClick={onOpenFilePicker}
            title="打开 Origin .opju 工程、CSV 或 Excel 文件 (支持直接拖入窗口)"
          >
            <FolderOpen size={14} /> 打开 .opju / 数据
          </button>
          <button
            className="tb-btn subtle-outline"
            onClick={onSaveOmacProject}
            title="导出保存完整工程 (.omac)"
          >
            <Save size={14} /> 保存工程
          </button>
          {project.opjuDiagnostics && (
            <button
              id="opju-diag-btn"
              className="tb-btn subtle-outline"
              onClick={onShowDiagnostics}
              title="查看 .opju 二进制块解析诊断与内嵌原图对照"
            >
              <Binary size={14} color="#0891B2" /> .opju 解析诊断
            </button>
          )}
          <a
            href="/OriginMac_Trial.html"
            download="OriginMac_Trial.html"
            className="tb-btn subtle-outline"
            style={{ textDecoration: 'none' }}
            title="将单文件离线试用版下载到 Mac 本地 Downloads 目录"
          >
            ⬇ 下载离线版到 Mac
          </a>
          <a
            href="/origin-mac-source.zip"
            download="origin-mac-source.zip"
            className="tb-btn subtle-outline"
            style={{ textDecoration: 'none' }}
            title="下载完整 Tauri v2 + Rust 源码包 (含 macOS .dmg 自动构建配置)"
          >
            📦 下载源码包 (.zip)
          </a>
          <button
            className="tb-btn subtle-outline"
            title="在内置浏览器中一键复制源码包 Base64，贴入 Mac 终端即可一键还原并推送 GitHub 打包 .dmg"
            onClick={async () => {
              try {
                const res = await fetch('/origin-mac-source.zip');
                const buf = await res.arrayBuffer();
                const bytes = new Uint8Array(buf);
                let bin = '';
                for (let i = 0; i < bytes.length; i += 0x8000) {
                  bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
                }
                await navigator.clipboard.writeText(btoa(bin));
                alert(
                  '已复制完整源码包 (Base64) 到剪贴板！\n请在 Mac 终端粘贴运行：\npbpaste | base64 -d > ~/Downloads/origin-mac-source.zip && unzip -o ~/Downloads/origin-mac-source.zip -d ~/origin-mac && cd ~/origin-mac'
                );
              } catch {
                alert('复制失败，请点击预览窗右上角「在外部浏览器中打开」后再点击下载按钮。');
              }
            }}
          >
            📋 复制源码包
          </button>
        </div>

        <div className="toolbar-sep" />

        <div className="toolbar-cluster">
          <span style={{ fontSize: 11, color: 'var(--text-muted)', marginRight: 2 }}>快速作图:</span>
          <button className="tb-btn" onClick={() => onQuickPlotType('line')} title="折线图">
            <Activity size={13} /> 折线
          </button>
          <button className="tb-btn" onClick={() => onQuickPlotType('scatter')} title="散点图">
            <ScatterChart size={13} /> 散点
          </button>
          <button className="tb-btn" onClick={() => onQuickPlotType('line_symbol')} title="点线图">
            <LineChart size={13} /> 点线
          </button>
          <button className="tb-btn" onClick={() => onQuickPlotType('column')} title="柱状图">
            <BarChart3 size={13} /> 柱状
          </button>
          <button className="tb-btn" onClick={() => onQuickPlotType('stacked_offset')} title="堆叠偏移谱图">
            堆叠谱
          </button>
        </div>

        <div className="toolbar-cluster" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          <Upload size={12} /> 支持拖拽 `.opju` / `.csv` / `.xlsx` 到任意区域
        </div>
      </div>
    </header>
  );
};
