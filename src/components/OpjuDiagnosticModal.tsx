import React from 'react';
import { Binary, CheckCircle2, X } from 'lucide-react';
import type { OpjuDiagnostics } from '../types/origin';

interface Props {
  diagnostics: OpjuDiagnostics;
  embeddedPngs: string[];
  onClose: () => void;
}

export const OpjuDiagnosticModal: React.FC<Props> = ({
  diagnostics,
  embeddedPngs,
  onClose,
}) => {
  return (
    <div className="mac-modal-backdrop" onClick={onClose}>
      <div className="mac-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="mac-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Binary size={16} color="#2563EB" />
            <span>.opju 二进制块级解析诊断报告 — {diagnostics.fileName}</span>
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
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>文件签名 (Magic)</div>
              <div style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 12.5 }}>
                {diagnostics.magicHeader}
              </div>
            </div>
            <div className="insp-group" style={{ marginBottom: 0 }}>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>文件大小</div>
              <div style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 12.5 }}>
                {(diagnostics.fileSize / 1024).toFixed(1)} KB
              </div>
            </div>
            <div className="insp-group" style={{ marginBottom: 0 }}>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>FPC 解压数据列</div>
              <div style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 12.5, color: 'var(--accent-green)' }}>
                {diagnostics.parsedColumns} 列 / {diagnostics.parsedWorkbooks} 工作簿
              </div>
            </div>
            <div className="insp-group" style={{ marginBottom: 0 }}>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>自动重建图表</div>
              <div style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 12.5 }}>
                {diagnostics.parsedGraphs} 张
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

          {embeddedPngs.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 8 }}>
                从 .opju 内提取的原版 Origin 预览图快照 ({embeddedPngs.length})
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
            已解码的二进制 FPC 数据集区块 ({diagnostics.chunks.length})
          </div>
          <table className="origin-report-table">
            <thead>
              <tr>
                <th>#</th>
                <th>字节偏移</th>
                <th>区块长度</th>
                <th>编码类型</th>
                <th>数据集与行数</th>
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
