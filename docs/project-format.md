# OriginMac `.omac` 格式 v1

UTF-8 JSON 单文件，顶层保留现有 OriginProject 字段。v1 添加 `format: "originmac"` 和整数 `schemaVersion: 1`。没有二者的旧文件按 v0 读取，校验后迁移；未知版本拒绝打开，避免悄悄丢弃数据。版本字段须一起提供。

## 对象与引用

| 字段 | 内容 |
| --- | --- |
| `id`, `name`, `description`, `author`, `createdAt`, `updatedAt`, `metadata` | 工程标识、描述、作者、时间与自定义 JSON |
| `folders` | 目录 ID、名称、父目录；不允许环 |
| `workbooks[].sheets[].columns[]` | 原始/当前数据与完整列信息 |
| `graphs[].layers[].curves[]` | 曲线通过 workbookId/sheetId/xColId/yColId 引用数据 |
| `matrices`, `notes` | 保留原有矩阵及说明笔记 |
| `assets` | 图片/原文件的 Base64 字节、MIME、文件名、长度、SHA-256、标题、注释 |
| `openTabs`, `activeWindowId`, `splitSecondaryWindowId` | 打开窗口及布局 |

稳定 ID 负责引用，名称可以修改。未知扩展字段正常读回和保存；当前版本定义的字段必须满足类型、范围和引用约束。

每列含 `shortName`、`longName`、`units`、`comments`、`parameters`、`formula`、`designation`、`values` 和 `maskedRows`。可选 `originalValues`、`originalMetadata`、`metadata`。工作簿/工作表可有标题、注释和元信息。单元格为 JSON number/string/null；原始快照与当前值分开，处理数据不覆盖快照。缺失、空字符串和数值零不同。

附件的 `encoding` 固定为 `base64`；`sha256` 是解码后原始字节的 SHA-256 小写十六进制。仅合法 Base64、长度和摘要都一致才可读取。图片不进行隐式压缩或重新编码。SVG 在图片元素中预览，其他非预览格式只提供原文件导出；附件内容不作为代码运行。

单附件最大 64 MiB，总附件最大 192 MiB，完整 JSON 最大 256 MiB；Base64 通常使二进制占用增加约三分之一。适用于中等规模工程；超大影像、海量原始数据的 ZIP/分块存储尚未实现。

标准 JSON Schema 在 `python/originmac/project.schema.json`。目录环、稳定 ID 唯一性、图/表引用、坐标范围、矩阵维度及附件摘要等需进一步执行语义校验；单独通过 JSON Schema 不等于完整工程校验通过。

## 写入行为

Python 保存先校验，写入同目录临时文件并 fsync，再原子替换。默认拒绝覆盖不同的已有文件；对已加载文件检查保存前的内容哈希。该检测不等同于跨进程锁，界面与脚本应按顺序工作。

桌面版通过系统保存对话框选择目标，并使用原子文件写入。浏览器预览版通过下载保存；不能认为浏览器已覆盖原路径。

`.omac` 是 OriginMac 自有格式，不是 OriginLab `.opju`。本版不提供 OPJU 写回或完整兼容承诺。
