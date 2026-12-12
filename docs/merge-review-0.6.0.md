# OriginMac 0.6.0 合并审查与 macOS 打包

日期：2026-12-06。目标：把 AI Studio 修改和 Scriptable 工程能力并入原 `origin-mac`，保留本地主工程最新 OPJU 工作，并排查 GitHub DMG 的“已损坏”提示。

## 来源与合并范围

- 目标：`StephenQiu628/origin-mac`，远程基础 `f8011bd958c547c99ee9a8f811ba18dadb6bcdc4`，加本地已有、尚未提交的 OPJU 解析与核对代码。
- 代码来自独立的 Scriptable 工程。
- 合入：Python SDK、版本化 `.omac`、原始值/元信息快照、附件、引导与样式库、配色预览、批量建列/序列填充、独立可编辑 OPJU 副本、受限数学表达式解析器。
- 保留：`com.originmac.scientific` 身份、原生文件 I/O、主工程数值算法、通用绘图/轴几何/完整散点、目录指针拖动和全部已有回归测试。
- 不采用云端的 Express/Gemini/环境变量模板、无关依赖、上传源码 XML、参考截图及非确定性安装流程。继续使用原 lockfile，CI 使用 `npm ci`。

## 审查发现与处理

| 问题 | 实际影响 | 合并处理 |
| --- | --- | --- |
| 云端缺少完整 App 签名 | 镜像完整但 macOS 拒绝内部应用 | 显式保留 `signingIdentity: "-"`；新增实际 DMG 内 App 校验门禁 |
| 云端数值引擎覆盖主工程修复 | 收敛/不确定度、ALS、SG、分段导数和积分可能回退 | 保留已验证主引擎，只接入安全表达式解析；非法自定义拟合返回 NaN 并拒绝拟合，不能返回伪造的 0 |
| 云端画布覆盖通用绘图修复 | 缺失点连线、抽掉散点、误差棒、窄区间/对数轴及拟合表布局回退 | 三方合并，恢复主工程几何和渲染路径；保留新增样式操作 |
| 原生鼠标拖动被旧 HTML5 拖动替换 | macOS WebView 项目目录拖动失效 | 保留指针事件实现，并增加附件条目 |
| 自制 XLSX 解析器减少支持范围 | 丢失 XLS、编码、日期、无缓存公式、空表、文本类型及精度保护 | 不采用该替换；保留主工程完整导入及其回归用例，新增 `.omac` v1 入口 |
| 面积图/X 误差棒编号写错 | 将 205 当作面积图，233 的 X 误差棒无法识别 | 改为 204/233，并加入 205 不得误认测试；参见 [Origin 官方编号](https://docs.originlab.com/labtalk/ref/plot-type-ids/) |
| 符号填充色被当作面积/柱图填充色 | 对原图颜色作出错误恢复声明 | 填充图颜色继续标为未恢复；`0x12e` 符号填色与 `0xc2` 面积填色不同，参见 [liborigin 解析源码](https://github.com/SciDAVis/liborigin/blob/master/OriginAnyParser.cpp) |
| 可编辑副本丢弃未知状态 | 未解析位置变成普通 null，混同实测缺失 | 使用显式未知/未求值标记，保留源表与迁移来源元信息 |
| 编辑与公式舍入/缺失传播 | 大整数变值、下溢归零、公式结果被截位 | 超范围数字保留文字，计算保持双精度；比较/布尔运算传播缺失 |
| CSV 导出跳过全空行、排序未同步掩码 | 后续数据行号改变、屏蔽错行 | 导出保持实际行数；排序同步移动 mask，保留原始快照 |

新增柱/面积图类型、反向/ln 轴及 X 误差棒的测试是合成结构测试与公开格式定义核查，不等于对全部真实 OPJU 图型完成 Origin 读回。轴标题由绑定列标签生成，不是从原图标题对象恢复。所有导入图继续明确“部分恢复”，没有实现 OPJU 写回。

## 原 GitHub DMG 的实证

- 原安装包取自 Scriptable 工程一次成功的 GitHub Actions 构建。
- ZIP SHA-256：`1cc78a24e5b9b305664c5e2842cf6fcd32a0084e6cffe70d388ea0bd613e0639`，与 GitHub artifact digest 一致。
- 内部 DMG SHA-256：`a5595b2628f9c212f143ad3d8e630e9bcc0ffc2581b6e4e3068c6a4ad6f825cd`。
- `hdiutil verify` 全部 CRC 正常，可只读挂载，架构为 arm64。
- `codesign --verify --deep --strict` 和系统 `spctl --assess --type execute` 均返回：`code has no resources but signature indicates they must be present`。
- 签名详情为 `adhoc,linker-signed`、`Info.plist=not bound`、`Sealed Resources=none`。这不是完整 App 包签名。
- 新校验脚本对该旧 App 实际返回非零，能够阻止同类坏签名产物上传。

GitHub 登录仅负责仓库和产物访问，不提供 Apple 签名。Tauri 的 [签名说明](https://v2.tauri.app/distribute/sign/macos/) 明确区分 ad-hoc 与 Developer ID/公证；本机没有可用 Developer ID 身份，本次不声称公证完成，也没有关闭系统 Gatekeeper。

## 验证

- JS/TS：178/178，通过真实 PEBA 与醇解动力学原始 OPJU fixture，0 跳过；包括图形 SVG 实际渲染、数值算法、导入、保存结果证据、Python 往返及新增保护。
- Python SDK：10/10。
- Rust OPJU：17/17；原生文件 I/O：4/4。
- TypeScript/Vite 生产构建通过；lint 无错误，6 条继承的 React 警告。Vite 保留主块超过 500 kB 的提示。
- 本地 arm64 App 和 DMG 构建完成，版本 0.6.0。最终 DMG 3,495,302 字节，SHA-256 `abd275dcbaf2a64e4763050f81f82332952f73aea322d3d1e3c2dc779112b02f`。
- 对最终 DMG 重新执行 CRC 校验、只读挂载、Info.plist 校验及 `codesign --verify --deep --strict`，全部通过。签名显示 `adhoc,runtime`、正确 bundle ID、Info.plist 已绑定及 Sealed Resources v2；验证后自动卸载。
- 实际启动最终 `releases/0.6.0/OriginMac.app`，打开合成 `examples/demo.omac`：表图分屏、列信息/参数、缺失值和附件条目正常；底部显示 v0.6.0。点击 Nature 样式库，实际查看点线/误差棒及分组柱图，界面和矢量渲染正常。没有覆盖安装在 /Applications 的旧 App，没有修改用户实验文件。
- Intel/Universal 构建和默认 Gatekeeper 放行不由上述 Apple Silicon 测试替代。此次没有 Apple 公证，浏览器下载仍可能要求用户确认开发者。
