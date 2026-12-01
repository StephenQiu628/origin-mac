# OriginMac 0.2.1

面向 macOS 的科研数据表、可编辑 SVG 绘图与数据分析工作台，使用 Tauri 2、Rust、React 19 和 TypeScript。默认启动为空白工程；科研模板在「文件」菜单内。绘图先预览，确认后才加入项目。

面向通用科研数据：可从 CSV、Excel 或手动录入开始，选择任意 X、多组 Y 与各自误差后绘图。PEBA OPJU 仅是文件兼容的真实回归样本；通用导入与绘图不依赖其名称、列数或数值范围。

## 开发与验证

需要 Node.js 24、Rust stable 和 Xcode Command Line Tools。依赖版本由 npm 与 Cargo lockfile 固定。

```bash
npm ci
npm test
npm run test:rust
cargo test --manifest-path src-tauri/Cargo.toml --lib
npm run build
npm run lint
npm run tauri:dev
npm run tauri:build
```

本次保留的 0.2.1 安装包位于 `releases/0.2.1/`。重新构建时，安装包输出到 `src-tauri/target/release/bundle/dmg/`，`.app` 输出到同级 `macos/`。本地构建为当前 Mac 的架构；GitHub Actions 工作流构建 Universal 安装包。应用包使用本地 ad-hoc 签名，未配置 Developer ID 或 Apple 公证发布身份。

## 当前能力

- 44 px macOS 原生 Overlay 工具栏，无模拟红黄绿按钮。
- 原生打开/保存面板，Finder 打开事件队列；项目内目录归类保留独立的指针拖拽。
- 多表头与 X/Y/误差列角色、预览选列、多曲线、分层/插图、对数与双 Y 轴、期刊风格预设。
- CSV/TSV/TXT/XLSX/XLS 导入仅创建数据表，Excel 多张表保留在同一工作簿；不自动建图或推断对数轴。
- LM 非线性拟合、峰分析、ALS、SG 和列公式。失败/不可辨识不会被高 R² 掩盖；缺失/屏蔽行不补零。
- SVG 矢量导出；PNG 按 96 CSS px/in 的图页尺寸栅格化为 600 DPI，并写入 PNG pHYs。图页像素尺寸决定物理宽高。
- `.omac` 保存当前应用模型，并在重新导入时验证结构、引用和轴范围。

## OPJU 兼容边界

这是 **部分恢复读取器**，不是完整 Origin 兼容实现。真实 PEBA 样本可恢复四个工作簿、24 张表、206 列的结构和有证据的中文元数据，及四个部分恢复图的原始坐标范围和数据绑定。未知数值保持原行空位；默认图形样式明确标注。完整文件夹树、公式/屏蔽状态、全部数据编码及原图布局仍有未支持项。

**尚不支持保存回 OPJU。** `.omac` 是 OriginMac 工程格式，不能代替 OPJU 无损往返。未实现的旧 `.opj` 格式会明确报错，不生成伪造数据。

详细量化、原始样本哈希、验证命令和限制见 [OPJU 证据报告](docs/opju-parser-evidence.md)。真实实验文件、导出验证文件和截图不进入 Git。

通用数据规则见 [通用导入范围与边界](docs/tabular-import-support.md)。已验证的原生工作流、导出结果和发布前待办见 [macOS 技术验收报告](docs/macos-validation.md)；报告明确区分源代码检查、现有导出物与最终安装包验收。
