import React from 'react';
import { BookOpen, Sparkles, X } from 'lucide-react';
import { SCIENTIFIC_TEMPLATES } from '../templates/scientificTemplates';

interface Props {
  onSelectTemplate: (templateId: string) => void;
  onClose: () => void;
}

export const TemplateGalleryModal: React.FC<Props> = ({ onSelectTemplate, onClose }) => {
  return (
    <div className="mac-modal-backdrop" onClick={onClose}>
      <div className="mac-modal-card" style={{ width: 'min(680px, 92vw)' }} onClick={(e) => e.stopPropagation()}>
        <div className="mac-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BookOpen size={16} color="#2563EB" />
            <span>科研示例模版库 (按需加载学习)</span>
          </div>
          <button className="tb-btn" style={{ height: 24, padding: '0 6px' }} onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="mac-modal-body">
          <p style={{ margin: '0 0 14px', fontSize: 12, color: 'var(--text-secondary)' }}>
            默认启动保持干净空白工作区。如果你想参考典型科研图排版、拟合或分峰流程，可按需加载以下示例工程：
          </p>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            {SCIENTIFIC_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                className="template-modal-card"
                onClick={() => {
                  onSelectTemplate(tpl.id);
                  onClose();
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                  <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--text-primary)' }}>
                    {tpl.name}
                  </span>
                  <span className="template-tag">{tpl.badge}</span>
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.5, textAlign: 'left' }}>
                  {tpl.description}
                </div>
                <div
                  style={{
                    marginTop: 10,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    fontSize: 11,
                    fontWeight: 600,
                    color: 'var(--accent-blue)',
                  }}
                >
                  <Sparkles size={11} /> 加载此示例工程
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
