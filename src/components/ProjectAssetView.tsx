import { useState } from 'react';
import type { ProjectAsset } from '../types/origin';
import { assetBytes, assetFromFile } from '../core/projectFile';
import { saveFile } from '../core/fileExport';

interface Props {
  asset: ProjectAsset;
  onUpdate: (asset: ProjectAsset) => void;
  onStatus: (message: string) => void;
}

const PREVIEW_TYPES = new Set(['image/png', 'image/jpeg', 'image/svg+xml', 'image/gif', 'image/webp', 'image/bmp', 'image/avif']);

export function ProjectAssetView({ asset, onUpdate, onStatus }: Props) {
  const [failedHash, setFailedHash] = useState<string | null>(null);
  const exportOriginal = async () => {
    try {
      const path = await saveFile(new Blob([assetBytes(asset)], { type: asset.mediaType }), asset.fileName);
      onStatus(path ? `已导出原文件：${path}` : '已取消导出');
    } catch (error) { onStatus(`导出失败：${String(error)}`); }
  };
  return (
    <section className="asset-view" aria-label="工程附件">
      <div className="asset-heading">
        <h2>{asset.name}</h2>
        <button className="tb-btn subtle-outline" onClick={exportOriginal}>导出原文件</button>
        <label className="tb-btn subtle-outline">替换文件
          <input type="file" hidden onChange={async (event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (!file) return;
            try {
              const replacement = await assetFromFile(file, asset.folderId);
              onUpdate({ ...asset, ...replacement, id: asset.id, name: asset.name,
                longName: asset.longName, comments: asset.comments, metadata: asset.metadata });
              onStatus(`已替换附件：${file.name}`);
            } catch (error) { onStatus(`替换失败：${String(error)}`); }
          }} />
        </label>
      </div>
      <label>标题<input aria-label="附件标题" value={asset.longName} onChange={(e) => onUpdate({ ...asset, longName: e.target.value })} /></label>
      <label>注释<textarea aria-label="附件注释" value={asset.comments} onChange={(e) => onUpdate({ ...asset, comments: e.target.value })} /></label>
      <p className="asset-facts">{asset.fileName} · {asset.mediaType} · {asset.byteLength.toLocaleString()} bytes</p>
      <div className="asset-preview">
        {PREVIEW_TYPES.has(asset.mediaType) && failedHash !== asset.sha256
          ? <img src={`data:${asset.mediaType};base64,${asset.data}`} alt={asset.longName} onError={() => setFailedHash(asset.sha256)} />
          : <p>原文件已完整内嵌。此格式当前不提供预览，可导出后用对应软件查看。</p>}
      </div>
      <details><summary>附件信息</summary><p className="asset-hash">SHA-256: {asset.sha256}</p><pre>{JSON.stringify(asset.metadata ?? {}, null, 2)}</pre></details>
    </section>
  );
}
