import React, { useMemo } from 'react';
import { Binary, CheckCircle2, LineChart, X } from 'lucide-react';
import type { OpjuDiagnostics, OriginProject } from '../types/origin';
import { summarizeOpjuMigration } from '../core/opjuMigration';

interface Props {
  diagnostics: OpjuDiagnostics;
  embeddedPngs: string[];
  project?: OriginProject;
  onSelectGraph?: (graphId: string) => void;
  onClose: () => void;
}

export const OpjuDiagnosticModal: React.FC<Props> = ({
  diagnostics,
  embeddedPngs,
  project,
  onSelectGraph,
  onClose,
}) => {
  const migration = useMemo(
    () => (project ? summarizeOpjuMigration(project) : null),
    [project]
  );

  return (
    <div className="mac-modal-backdrop" onClick={onClose}>
      <div className="mac-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="mac-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Binary size={16} color="#2563EB" />
            <span>.opju 图表数据与格式迁移报告 — {diagnostics.fileName}</span>
          </div>
          <button
            className="tb-btn"
            style={{ height: 24, padding: '0 6px' }}
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>

        <div className="mac-modal-body">
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, 1fr)',
              gap: 10,
              marginBottom: 16,
            }}
          >
            <div className="insp-group" style={{ marginBottom: 0 }}>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>文件签名 / 大小</div>
              <div style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 12 }}>
                {diagnostics.magicHeader} · {(diagnostics.fileSize / 1024).toFixed(1)} KB
              </div>
            </div>
            <div className="insp-group" style={{ marginBottom: 0 }}>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>已解码数据</div>
              <div style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 12, color: 'var(--accent-green)' }}>
                {diagnostics.parsedColumns} 列 / {diagnostics.parsedWorkbooks} 工作簿
              </div>
            </div>
            <div className="insp-group" style={{ marginBottom: 0 }}>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>迁移图表与曲线</div>
              <div style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 12 }}>
                {diagnostics.parsedGraphs} 张图
                {migration ? ` · ${migration.totalCurves} 条曲线` : ''}
              </div>
            </div>
            <div className="insp-group" style={{ marginBottom: 0 }}>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>样式还原 / 待核对</div>
              <div style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 12 }}>
                {migration
                  ? `${migration.styleRecoveredCurves}/${migration.totalCurves} 含原样式 · ${migration.unresolvedCells} 未解析`
                  : `${embeddedPngs.length} 张内嵌快照`}
              </div>
            </div>
          </div>

          {diagnostics.warnings.length > 0 && (
            <div
              style={{
                padding: '8px 12px',
                borderRadius: 6,
                background: 'hsl(34, 95%, 94%)',
                border: '1px solid hsl(34, 90%, 75%)',
                fontSize: 12,
                marginBottom: 14,
              }}
            >
              {diagnostics.warnings.map((w, i) => (
                <div key={i}>• {w}</div>
              ))}
            </div>
          )}

          {migration && migration.graphs.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 8 }}>
                图表格式迁移核对明细 ({migration.graphs.length} 张图)
              </div>
              <table className="origin-report-table">
                <thead>
                  <tr>
                    <th>图表</th>
                    <th>坐标轴特征</th>
                    <th>曲线与原样式迁移</th>
                    <th>使用默认项</th>
                    {onSelectGraph && <th>操作</th>}
                  </tr>
                </thead>
                <tbody>
                  {migration.graphs.map((g) => {
                    const axisFeatures = [
                      g.dualY ? '双 Y 轴' : `${g.layerCount} 图层`,
                      ...g.logAxes,
                      ...g.reversedAxes.map((ax) => `${ax} 反向`),
                      ...(g.hasAxisTitles ? ['含轴标题'] : []),
                    ].join(' · ');
                    const recoveredSet = Array.from(
                      new Set(g.curves.flatMap((c) => c.recoveredFields))
                    );
                    const defaultSet = Array.from(
                      new Set(g.curves.flatMap((c) => c.defaultFields))
                    );
                    const errCount = g.curves.filter((c) => c.hasYErr || c.hasXErr).length;
                    return (
                      <tr key={g.graphId}>
                        <td style={{ fontWeight: 600 }}>{g.graphName}</td>
                        <td>{axisFeatures}</td>
                        <td style={{ fontFamily: 'var(--font-ui)' }}>
                          {g.curves.length} 条曲线{errCount ? `（含 ${errCount} 组误差棒）` : ''}
                          {recoveredSet.length > 0 && (
                            <div style={{ fontSize: 11, color: '#15803D', marginTop: 2 }}>
                              已还原：{recoveredSet.join('、')}
                            </div>
                          )}
                        </td>
                        <td style={{ fontFamily: 'var(--font-ui)', fontSize: 11, color: 'var(--text-secondary)' }}>
                          {defaultSet.length > 0 ? defaultSet.join('、') : '—'}
                        </td>
                        {onSelectGraph && (
                          <td>
                            <button
                              className="tb-btn subtle-outline"
                              style={{ height: 22, fontSize: 11 }}
                              onClick={() => onSelectGraph(g.graphId)}
                            >
                              <LineChart size={11} /> 查看
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {embeddedPngs.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 8 }}>
                原版 Origin 内嵌预览图快照 ({embeddedPngs.length}) — 可用于对照迁移效果
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {embeddedPngs.map((url, idx) => (
                  <img
                    key={idx}
                    src={url}
                    alt={`Embedded OPJU Snapshot ${idx + 1}`}
                    style={{
                      maxHeight: 200,
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 6,
                      background: '#fff',
                    }}
                  />
                ))}
              </div>
            </div>
          )}

          <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 6 }}>
            已解码的二进制区块 ({diagnostics.chunks.length})
          </div>
          <table className="origin-report-table">
            <thead>
              <tr>
                <th>#</th>
                <th>字节偏移</th>
                <th>区块长度</th>
                <th>编码类型</th>
                <th>数据集与元信息</th>
              </tr>
            </thead>
            <tbody>
              {diagnostics.chunks.map((ch) => (
                <tr key={ch.index}>
                  <td>{ch.index + 1}</td>
                  <td>{ch.offsetHex}</td>
                  <td>{ch.length} B</td>
                  <td>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#15803D' }}>
                      <CheckCircle2 size={11} /> {ch.tag}
                    </span>
                  </td>
                  <td style={{ fontFamily: 'var(--font-ui)' }}>{ch.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
