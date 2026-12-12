# OriginMac 0.6.1

面向 macOS 的科研数据表、可编辑 SVG 绘图与数据分析工作台，使用 Tauri 2、Rust、React 19 和 TypeScript。默认启动为空白工程；科研模板在「文件」菜单内。绘图先预览，确认后才加入项目。

面向通用科研数据：可从 CSV、Excel 或手动录入开始，选择任意 X、多组 Y 与各自误差后绘图。PEBA OPJU 仅是文件兼容的真实回归样本；通用导入与绘图不依赖其名称、列数或数值范围。

内置科研模板使用合成数据演示作图。模板中的拟合参数、误差棒和相态标注仅供排版参考，不能作为实验结果引用。

## 开发与验证

需要 Node.js 24、Rust stable 和 Xcode Command Line Tools。依赖版本由 npm 与 Cargo lockfile 固定。

```bash
npm ci
npm test
npm run test:rust
npm run test:python
cargo test --manifest-path src-tauri/Cargo.toml --lib
npm run build
npm run lint
npm run tauri:dev
npm run tauri:build
```

本机 0.6.1 安装包位于 `releases/0.6.1/`。重新构建时，安装包输出到 `src-tauri/target/release/bundle/dmg/`，`.app` 输出到同级 `macos/`。本地构建为当前 Mac 的架构；GitHub Actions 工作流构建 Universal 安装包。应用包使用本地 ad-hoc 签名，未配置 Developer ID 或 Apple 公证发布身份。

## 当前能力

- 44 px macOS 原生 Overlay 工具栏，无模拟红黄绿按钮。
- 原生打开/保存面板，Finder 打开事件队列；项目内目录归类保留独立的指针拖拽。
- 多表头与 X/Y/误差列角色、预览选列、多曲线、分层/插图、对数与双 Y 轴、期刊风格预设。
- CSV/TSV/TXT/XLSX/XLS 导入仅创建数据表，Excel 多张表保留在同一工作簿；不自动建图或推断对数轴。
- LM 非线性拟合、峰分析、ALS、SG 和列公式。失败/不可辨识不会被高 R² 掩盖；缺失/屏蔽行不补零。
- SVG 矢量导出；PNG 按 96 CSS px/in 的图页尺寸栅格化为 600 DPI，并写入 PNG pHYs。图页像素尺寸决定物理宽高。
- 版本化 `.omac` 工程、Python 标准库 SDK、原始数据与列信息快照、图片及文件附件。保存与读回校验结构、引用、轴范围和附件 SHA-256。
- 样式库及配色预览、批量建列、序列填充、表格元信息编辑、安全数学表达式解析。
- OPJU 可创建独立可编辑副本，原核对表保留；未解析值和未求值引用使用明确标记，不能冒充空白或零。

## OPJU 兼容边界

0.6.1 新增对部分旧版 OPJU 内联列的读取。已用 4.3268 版 XPS 工程验证两个工作簿、35 列、两张图的数据引用与曲线可见性。可在「诊断」核对解码数量和内嵌预览。在工作簿中创建可编辑副本后可另存为 `.omac`。原图的峰填充、文字标注和排版仍可能与 Origin 不同。

这是 **部分恢复读取器**，不是完整 Origin 兼容实现。真实 PEBA 样本可恢复四个工作簿、24 张表、206 列的结构和有证据的中文元数据，及四个部分恢复图的原始坐标范围和数据绑定。未知数值保持原行空位；默认图形样式明确标注。完整文件夹树、公式/屏蔽状态、全部数据编码及原图布局仍有未支持项。

**尚不支持保存回 OPJU。** `.omac` 是 OriginMac 工程格式，不能代替 OPJU 无损往返。未实现的旧 `.opj` 格式会明确报错，不生成伪造数据。

详细量化、原始样本哈希、验证命令和限制见 [OPJU 证据报告](docs/opju-parser-evidence.md)。真实实验文件、导出验证文件和截图不进入 Git。

通用数据规则见 [通用导入范围与边界](docs/tabular-import-support.md)。已验证的原生工作流、导出结果和发布前待办见 [macOS 技术验收报告](docs/macos-validation.md)；报告明确区分源代码检查、现有导出物与最终安装包验收。

## Python 编程与本次合并

```bash
PYTHONPATH=python python3 examples/create_project.py /tmp/demo.omac
PYTHONPATH=python python3 -m originmac inspect /tmp/demo.omac
# 或安装 SDK：python3 -m pip install ./python
```

[Python 接口](docs/python-api.md) · [工程格式](docs/project-format.md) · [0.6.0 审查及打包记录](docs/merge-review-0.6.0.md)

本版合入 Scriptable 工程的 Python SDK 和项目编辑功能，保留主工程最新 OPJU 解析、数值算法及通用绘图回归修复。云端环境的无关服务依赖、上传源码 XML 和截图不进入应用。

## DMG 与首次启动

GitHub Actions 生成的磁盘镜像必须通过镜像校验和内部 App 完整签名校验后才会上传，同时提供 `SHA256SUMS.txt`。也可本机验证：

```bash
bash scripts/verify-macos-bundle.sh "path/to/OriginMac.dmg"
```

默认使用完整 App 的 ad-hoc 签名，适用于本机与自用测试；它不等于 Apple Developer ID 签名和公证。浏览器下载后仍可能需要在“系统设置 → 隐私与安全性”中允许打开。若再次提示损坏，应先检查哈希和签名，不能只凭构建成功判断安装包正常。

要让其他 Mac 下载后通过默认 Gatekeeper 验证，需要配置 Developer ID Application 证书并完成 Apple 公证；按 [Tauri 官方签名说明](https://v2.tauri.app/distribute/sign/macos/) 配置。GitHub 登录只控制下载权限，不提供 Apple 签名。
