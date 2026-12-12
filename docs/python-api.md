# Python 与 AI 编程接口

Python 3.10+，运行时仅使用标准库。Codex、Antigravity 或普通脚本均调用同一接口，不需要模拟点击来生成工程。运行代码的工具必须能读写目标目录。

## 建立工程、原始表和可编辑图

```python
from originmac import Project

p = Project("实验工程", description="记录实验条件与处理方法")
book = p.add_workbook("Book1", title="完整实验记录", comments="批次 A")
sheet = book.add_sheet("Raw", title="原始数据", comments="空白用 None 表示")

x = sheet.add_column("A", [0, 10, 20], title="Time", units="min", role="X")
y = sheet.add_column("B", [12.3, None, 27.8], title="Signal", units="a.u.",
                     comments="样品 A", parameters=["批次 A", "25 °C"],
                     metadata={"instrument": "填写实际仪器", "source": "填写数据来源"})
err = sheet.add_column("C", [0.2, None, 0.4], title="Uncertainty", units="a.u.", role="yEr")

g = p.add_graph("Graph1", title="信号随时间变化")
g.add_curve(sheet, x, y, y_error=err, plot_type="line_symbol", color="#2563EB")
g.set_axis("x", title="Time (min)", min=0, max=25)
g.set_axis("y", title="Signal (a.u.)", min=0, max=35)
g.add_text("样品 A", x=8, y=10, fontSize=12)

# 文件存在时才加入。原文件字节进入 .omac，之后可独立移动工程。
# p.add_image("/absolute/path/micrograph.tiff", title="显微图", comments="实际拍摄条件")
# p.add_image("/absolute/path/figure.pdf", title="外部绘制图")
# p.add_attachment("/absolute/path/instrument.csv", comments="仪器原始导出")

p.add_note("实验说明", "填写实际条件、处理步骤及证据来源")
p.save("experiment.omac")
```

打开 `.omac` 后，左侧有表、图和附件。表上方的“表格信息与原始数据”可修改工作簿/表标题和注释，查看原始快照；列头下方可直接修改列标题、单位、注释和已有参数行。图片窗口可修改标题与注释，或导出原文件。

## 读取并修改已有工程

```python
p = Project.load("experiment.omac")
c = p.workbook("Book1").sheet("Raw").column("B")
print(c.values, c.original_values)

c.values = [13.0, None, 28.1]
c.set_metadata(comments="已校正，方法见实验说明")
p.graph("Graph1").autoscale()
p.save()  # 原路径；发现文件被另一程序改动时抛出 ConcurrentModificationError
```

按名称查找时，重名会报错；可改用稳定对象 ID。对象 `.data` 公开原始字典，可以精确修改曲线样式、多个图层或保留扩展字段；保存时仍会校验。普通编辑不要改 ID，否则须同步所有引用。

新的 `save(path)` 不覆盖已存在文件；需要明确覆盖时使用 `overwrite=True`。从文件加载后，保存回同一路径始终检查外部修改，即使传入 `overwrite=True` 也不跳过该检查。先关闭或保存界面中的编辑，再让代码读取；本版不是实时多端协同编辑。

## 原始数据和元信息

- `values` 是当前表格值。`originalValues` 是创建列时的副本，`originalMetadata` 保存当时的标题、单位、注释和参数。`Column.original_values` 返回副本。
- 处理后的新列可设置 `preserve_original=False`；用 `metadata` 记录源列、算法和参数。快照是科研来源记录，不是不可篡改档案。
- `None` → JSON `null`；不自动替换成 0。字符串、空字符串、中文和前导零文本保留。
- NaN、Infinity 和布尔单元格会被拒绝；需主动处理缺失值。超过 JavaScript 精确整数范围的编号应写成字符串。
- NumPy 数组、普通列表和可迭代序列可传给 `add_column` 或 `values`。pandas 的缺失值需先明确转为 `None`。
- `formula` 保存表达式记录。SDK 不计算该表达式；先在 Python 中完成计算，再写入 `values`。界面原有的列公式功能另行工作。
- 元信息中的单位只记录文字，不自动转换数值。原始文件建议用 `add_attachment` 一并保存，保留导出文件的精度、格式与其他头信息。

## 图片、图形与更多对象

`add_image(path, title=..., comments=...)` 与 `add_attachment(path, ...)` 按字节嵌入文件。也可 `add_attachment_bytes(raw_bytes, "name.svg", media_type="image/svg+xml")`。支持保留 PNG/JPEG/TIFF/SVG/PDF/EPS/WebP 等文件，但不是格式转换器。PNG/JPEG/SVG 等可预览；TIFF/PDF/EPS 当前导出后用对应软件查看。

曲线 `plot_type` 接受 `line`、`scatter`、`line_symbol`、`column`、`area`、`stacked_offset`、`peak_fill`，实际外观遵循本版画布。`add_graph(sheet=..., x=..., y=[...])` 可快速建立多曲线；`add_curve` 可加 Y 误差列和 `right_y=True`；`set_axis("x", scale="log10", min=..., max=...)` 设置对数轴。`add_layer(name, bounds={...})` 加图层，返回的 ID 可传入 `add_curve(..., layer=id)`。图中文字位置和图层边界采用百分比。

`Graph.autoscale()` 估算数据范围，正式输出前可用 `set_axis` 明确坐标边界；自动范围目前不计入误差棒端点。外部 Matplotlib 图可先保存为 SVG/PDF/PNG，再嵌入；它保持附件形态，不会被逆向转换成原生曲线。

原有矩阵、笔记和图形对象可读回并通过 `.data` 修改；SDK 尚未为所有原有 UI 功能提供专用便捷函数。

## 命令行

```sh
python3 -m originmac validate experiment.omac
python3 -m originmac inspect experiment.omac
python3 -m originmac extract experiment.omac --asset illustration.svg --output /private/tmp/illustration.svg
```

`validate` 检查结构、引用和附件完整性；`inspect` 输出适合 AI 读取的摘要；`extract` 只向明确给出的路径写文件，默认不覆盖。文件损坏或版本不支持时返回非零退出码。

## 给 AI 的任务示例

“使用此目录的 `originmac` Python 包读取我的实际 CSV，创建一个 `.omac` 工程。保留各列标题、单位、注释和原始值，附上原始 CSV。依据我指定的 X/Y 列创建可编辑曲线，将缺失值保留为 None。保存后运行 `python -m originmac validate`，报告数据来源和未明确的单位，不推测实验条件。”

在仓库根目录运行时，可设置 `PYTHONPATH=python` 直接使用本地 SDK。完整可运行示例见 `examples/create_project.py`。
