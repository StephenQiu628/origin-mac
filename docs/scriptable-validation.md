# Scriptable 0.5.0 验证记录

日期：2026-12-05。范围为本次新增的 Python / `.omac` 工程接口及其桌面交互，不代表原有所有绘图和分析功能、OPJU 兼容性全部验收通过。

## 输入与构建

- 基础源码：`origin-mac-source-embedded-25b854fc`；原 ZIP SHA-256 `25b854fccae5b60f06c7cebdf9f86d3bffd1ba2718ea4d92478ae36182ff392f`。
- 验证在独立的 Scriptable 开发目录中完成，保留了原附件和原有应用。
- `npm run tauri:build -- --bundles app` 完成 TypeScript、Vite 和 Rust release 构建。交付 macOS arm64 App，版本 0.5.0，独立 bundle identifier `com.originmac.scriptable`。
- App 经本机 ad-hoc 签名，`codesign --verify --deep --strict` 通过；未做 Apple 公证。可执行文件 SHA-256 `77cf74da015f5e352d8101ab3c9857a182d6e53b7d1bbbccf9662d4fb4af3370`。
- SDK 在临时目标目录经 pip 构建并安装成功；从安装后的包读取 `examples/demo.omac` 成功，验证了 JSON Schema 被打包。

## 自动检查

- `npm test`：16/16 通过。含旧工程/所有内置模板、类型/ID/引用/坐标校验，Python→应用导入器→修改→应用序列化→Python 往返，原始值/元数据、未知扩展字段、附件字节、坏附件、新版本拒绝和非有限元数据检查。
- `npm run test:python`：10/10 通过。含原始记录保留、八种扩展名的二进制附件保存/提取、损坏检查、空值/文本、非法数值、跨表引用、旧格式迁移、外部修改检测与失败写入保护。
- `cargo test --release --lib --manifest-path src-tauri/Cargo.toml --offline`：4/4 原生 I/O 测试通过。
- `npm run lint`：无错误。本次新增模块无警告；附件既有 SpotlightTour、PlotPreviewModal、RightInspectorPanel、ScientificGraphCanvas 共 7 条 React 警告保留。Vite 提示主 bundle 超过 500 kB，构建成功。

## 实际桌面验证

使用最终 App，通过系统文件对话框打开 Python 生成的 `examples/demo.omac`：

1. 可见完整 A/B/C/D 数据列、列标题、单位、中文注释、两行参数、缺失单元格；表与 Graph1 分屏正确恢复。
2. 可编辑图显示数据曲线、误差棒、坐标标题、图例和文字注释；不是只有一张截图。
3. 实际编辑 B 列第 2 行为 `19.25`，列注释为 `GUI roundtrip verified`。
4. 打开原始数据快照，原值仍为 `18.2`，原注释仍为 `Demo sample`，原单位为 `%`，缺失值明确显示 `∅`。
5. 打开 SVG 附件，预览显示示意图；将附件注释改为 `GUI attachment roundtrip verified`。
6. 通过原生保存对话框导出 SVG，并保存编辑后的 `.omac` 到临时目录。
7. 用 Python 读取实际桌面保存文件，断言上述修改正确、原始值/原元信息保留、null 保留、图对象及列引用与输入一致、两个附件解码后字节与输入完全一致。
8. 原生导出的 SVG 与原内嵌文件逐字节一致，SHA-256 `0993f95d33b4b6514ddedb6a0a0323aa68c24bd8a06900463565adb4aa6325b5`。

桌面实际保存工程 SHA-256：`5f12f43147b4e0153688141954ad8404e275d009483112190f2752dcd7d5df7e`。临时导出物完成校验后清理，保留可重新生成的示例脚本及输入工程。示例均为合成数据，不代表实验结果。

浏览器预览曾成功载入启动界面，但浏览器自动文件选择工具超时；最终完整界面验证使用实际 macOS App 完成。

## 本次未验证或未实现

- 未扩大或重新验收原有 OPJU 导入能力；没有 OPJU 写回。
- TIFF/PDF/EPS 等验证的是原文件字节保存/提取，不是内置预览或图元级编辑。
- 没有实时 MCP 服务、应用内 Python 执行器或跨进程协作锁；当前工作流为按顺序读写文件。
- 尚未逐项验收所有图型、全部分析功能、所有文件大小边界、所有系统版本与 Intel Mac。已知 JSON/Base64 尺寸限制见格式说明。
