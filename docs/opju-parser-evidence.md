# Native OPJU recovery: PEBA evidence, 2026-12-01

This is a bounded, partial reader. It is **not** a complete OPJU reader/writer or an Origin save compatibility claim. No vendor binary was decompiled and no Orglab code/library was used. Algorithms are independently implemented from published algorithm descriptions and observable file bytes. The TypeScript reader is the application import path; Rust exposes the numeric/text dataset core. Rust does not yet expose the additional TypeScript object metadata or embedded previews.

## Input and provenance

The originally supplied Downloads path was absent during this run. The private fixture at `validation/fixtures/peba-original.opju` was reconstructed from the previous controlled experiment `OriginMac/validation/native_patch/peba_native_last_x_21000.opju`: byte 1816 reverted from `AA` to `A0`, byte 1817 from `06` to `01`. This is **not** inferred data: the resulting entire file matches the SHA-256 recorded before that experiment.

- File size: 470,030 bytes.
- Original/reconstructed SHA-256: `0b74bbf99a8cde0f8356ceb8c41423bd6b536839a6488b06bc9428ffd568ccf8`.
- Modified experimental source SHA-256: `0a14a3117ec211a318880fd59f5e4b5b3efe0b7bf1ce70ec3503ab24a0d85f7c`.
- Magic: `CPYUA 4.3683 132`.
- Private fixtures are excluded by `.gitignore`. Tests do not modify the fixture.
- There is still **no successful independent Origin inventory/readback oracle** for this fixture. These are file structure and codec results, not claims of a completed GUI comparison against Origin.

## Quantified recovery

| Workbook | Original long name | Sheets | Columns | Numeric cells | Literal text cells | Unresolved cells |
|---|---|---:|---:|---:|---:|---:|
| Book1 | 原始数据 | 9 | 78 | 11,670 | 0 | 3,130 |
| Book2 | 不同硬度PEBA对比 | 2 | 12 | 660 | 0 | 360 |
| Book3 | 弛豫时间取平均 | 11 | 104 | 198 | 160 | 70 |
| Book4 | PEBA泡沫退火对比 | 2 | 12 | 799 | 0 | 426 |
| Total | | 24 | 206 | **13,327** | **160** | **3,986** |

There are 17 genuinely empty declared columns (zero active rows). Capacity is not mistaken for populated row count. There are 17,473 declared active cell positions in total. Unknown values occupy their original rows as `null`; they are **not silently set to zero or described as known missing values**. Unsupported compact integer/index packets account for six columns / 52 positions. Nonzero `firstRow` alignment has not been verified; such columns fail closed with an explicit diagnostic (all PEBA firstRow fields are zero). Other unknown positions are the observed constant/short-scalar tags `64`, `1A`, `2C`, whose widths are established but numeric semantics still need an independent oracle. Some genuine zeros are recovered from FPC, so zero itself is supported.

The 160 strings are literal `cell://...` references from 50 columns. They are retained as text and never evaluated. This does not restore the displayed results of linked/report cells or establish support for all mixed-cell encodings.

Recovered actual sheet names:

- Book1: `35D`, `1014`, `55D`, `63D`, `PEBA-RT`, `PEBA-50`, `PEBA-70`, `PEBA-90`, `PEBA-110`.
- Book2 and Book4: `弛豫谱`, `峰面积`.
- Book3: `Sheet1`, then alternating `DescStatsOnCols1` / `DescStatsQuantities1` through suffix `5`.

All 206 column object records independently match their dataset ID, workbook, worksheet index and short name. Recovered designations: 47 X, 120 Y, 14 yEr, 25 None. Strictly framed column label strings yield 82 nonempty long names, 37 units and 38 comments. Example: `Book2_A` has raw Origin label `\i(T)\-(2)`, units `ms`, designation X; `Book2_B` has long name `Amplitude`, comment `35D`, designation Y. Origin rich text escapes are retained literally; this is not complete rich text rendering. Formulas, masks and user parameter rows remain unsupported.

## Graph and metadata fidelity

Eight bounded 195-byte window headers identify four workbooks and four graphs:

| Graph | Stored long name | Template | Layers | Nonzero data bindings |
|---|---|---|---:|---:|
| Graph2 | 不同硬度PEBA弛豫谱 | LineSymb | 1 | 4 |
| Graph1 | 不同硬度PEBA峰变化 | DOUBLEY | 2 | 4 |
| Graph3 | PEBA泡沫退火对比 | DOUBLEY | 2 | 4 |
| Graph4 | PEBA泡沫退火的弛豫谱 | LineSymb | 1 | 5 |

The 17 bindings include four error-bar records (kind code 231); those target a Y dataset rather than an X coordinate dataset. Example Graph2 binds X=`Book2_A` to `Book2_B`, `Book2_C`, `Book2_D`, `Book2_E`. Its layer records X range 0.01–1000 with logarithmic code 1 and Y range 0–3500. Graph4 binds X=`Book4_A` to B–F. The other graph layers retain their actual axis bounds in diagnostic chunks.

These independently verified headers, layer ranges and dataset bindings now generate **four explicitly labeled partially recovered editable graphs**, retaining six source layers as evidence, represented by four rendered layers (two with dual Y axes), 13 main curves and four attached Y-error datasets. `project.graphs` and `parsedGraphs` are four; this count means partial graphs, not four fidelity-complete graph restorations. Unknown scale codes and ambiguous/cross-sheet bindings are rejected. Axis ranges/scales and the 13 main + four error bindings come from original records. Axis titles and annotations remain empty. Colors, line/symbol style, fonts, page dimensions and legend display are declared application defaults, not recovered original styling. Legend labels use stored column labels. For Graph1 and Graph3, the DOUBLEY template, identical X ranges/scales, common X dataset and complete bindings agree; independent visual inspection of embedded PNGs 2 and 6 also confirms the overlay. Each pair is represented by one rendered layer with a right Y axis and `useRightY` on the second source layer curves; both original Y ranges and all error bindings are preserved. The six original layer headers remain in diagnostics. If the template, shared X transform/data or complete bindings disagree, the reader keeps separate panels. Margins and styling still use declared display defaults. Graph long names and global diagnostics explicitly state the partial fidelity. No graph is synthesized merely by guessing X/Y columns. Eight embedded PNGs are extracted using PNG chunk boundaries; these are snapshots, not editable graphs. The parent agent independently checked all PNG chunk CRCs using Python struct/zlib: all eight passed. The application extractor itself does not yet verify CRCs. Visual inspection identified the two DOUBLEY previews; unrelated snapshots are not mapped to objects merely by order.

There are 99 strictly bounded and fully decompressed XML blocks, including 85 with Chinese text (e.g. 数据, 范围, 总数N, 均值). Their object association is not established, so the XML remains in diagnostic chunks and is not turned into fabricated notes, formulas or column labels. The folder tree, matrix objects, note windows and additional unsupported object classes remain unparsed. The single “恢复的数据” folder is explicitly an application recovery container.

## Encoding observations and guards

- Dataset headers: `80 <short compressed length> <RLE>` expands to exactly 147 bytes. Name is at 0x58, capacity/first/last row at 0x19, data type at 0x16.
- Dataset envelope: `18`, uint64LE(24), uint64LE(packet bytes), eight opaque bytes, LF, then a packet ending `CE FA`. The opaque field is retained in the original bytes; it is not assumed to be a checksum.
- Type 05 packets contain singleton or grouped typed segments. A group has `FF FF`, row count and numeric/text flag, then odd literal/FPC descriptors or even repeated-value descriptors. Capacity tails are explicitly parsed and then excluded from active rows.
- Each FPC segment resets its predictors. Nibbles are interleaved with residuals; the first value uses the low nibble. Residual widths are 0,1,2,3,5,6,7,8. Caller limits stop a malformed segment at its own packet boundary.
- Object RLE: literal tokens 01–7F; zero runs 80–BF with `(token & 63)+3` bytes; C0–FF repeat the following byte that many times. Window, layer and column sizes and their independent references provide cross-checks. This extends the earlier short-only Python observation; it is not a vendor specification.
- For object records, the size after `80` is ULEB128. Treating it as a single byte misses windows whose compressed length is 128 or more.
- Names and label suffixes are length-bounded and decoded with strict UTF-8. Invalid encodings do not silently replace characters.
- Graph data IDs are file ordinals. All dataset identities must pass a complete independent column-object cross-check before any curve binding is exposed. Removing a dataset record disables graph bindings, preventing a silent ID shift. Duplicate metadata identities are all rejected, never resolved by last-wins assignment.
- Raw LZ4 blocks require an independent input boundary and expected output size. Invalid offsets, truncated extended lengths and overflows fail closed; partial bytes are never called recovered XML.
- Limits: two million capacity positions per column, five million aggregate capacity positions, ten thousand columns, bounded FPC predictor size, bounded metadata expansion.

## Numeric checks

`Book1_A`: row 1 = 0.01, row 101 = 14.667184, row 200 = 20000. `Book1_C` has the same 200-value stream.

`Book1_B` is **61 FPC values + 5 unknown constants + 38 FPC values + 96 unknown constants**, not one 200-value FPC stream. Row 61 = 56.049808, rows 62–66 remain null, row 67 = 1.068902, row 101 = 487.177124. The previous parser crossed column boundaries by decoding the full row count from just the first FPC segment. This also caused it to skip subsequent columns.

All 135 FPC segments (13,220 doubles; 98,448 compressed bytes) were independently decoded and **re-encoded byte-identically** using the earlier pure Python codec at `OriginMac/src/originmac/fpc.py`. Another 107 numeric values come from explicit IEEE-754 scalar payloads and repeats. Byte-identical re-encoding establishes the compression codec; it does not prove a rewritten OPJU will reopen correctly in Origin.

TypeScript and Rust agree on all counts and the ordered numeric IEEE-754 byte stream. This hash does not cover text, null positions or metadata; focused tests separately check selected row positions and text cells:

- FNV-1a-64: `20a88c61de0dfcc0`.
- SHA-256 of the recovered numeric double bytes in file/row order: `f3f19b9d7d7c2d025b9cfd258328f5e54431c6f6069f0fc0b12efd7ac048705b`.

## Reproduce

From the project directory (Node 24 supports the TypeScript stripping loader):

```sh
node --import ./scripts/opju-loader.mjs --test tests/opjuParser.test.mjs
cargo test --manifest-path crates/opju-core/Cargo.toml --offline
node --import ./scripts/opju-loader.mjs scripts/opju-evidence.mjs --rust
./node_modules/.bin/tsc -b --pretty false
```

The evidence command accepts an explicit `.opju` path. It reads without modifying input, prints workbook/sheet inventories, unknown-cell counts, source hashes, graph header evidence and the cross-language numeric check. Real-fixture tests explicitly skip when the private fixture is absent; synthetic corruption/mixed-cell tests still run. In this run the real fixture was present and all checks ran.

Current checks: 14 TypeScript tests, seven Rust tests, TypeScript typecheck and cross-language evidence comparison passed. Cases cover truncated FPC, exact missing sentinel versus valid tiny negatives, LZ4 failure boundaries, Unicode mixed cells, unknown constants, no fabricated empty-project data, actual multi-block rows, damaged FPC containment, object metadata and deleted-dataset ordinal protection, duplicate metadata rejection, nonzero-firstRow refusal, and actual graph axes/bindings/error targets with unsupported-scale rejection, plus dual-Y preservation and mismatched-X/template fallback. `cargo fmt` was unavailable because this installed Rust toolchain lacks rustfmt; no toolchain was installed as part of the parser change. `serde_json` was removed from opju-core and its crate lockfile; serde remains for the native summary API.

## Public source basis

- [FPC algorithm, Burtscher/Ratanaworabhan](https://userweb.cs.txstate.edu/~burtscher/papers/tr08.pdf): predictor and XOR coding algorithm. OPJU framing differs and was established from the sample.
- [LZ4 block specification](https://github.com/lz4/lz4/blob/dev/doc/lz4_Block_format.md): raw LZ4 grammar and bounds.
- [Public OPJ/OPJU byte pair](https://sourceforge.net/p/liborigin/mailman/liborigin-devel/thread/CA%2B4BRTaOtUCBtUEj4ZNDQ5U7_SOb3LpqxV_f07tPLfW-vk8ZqQ%40mail.gmail.com/): initial short zero-run hypothesis.
- [liborigin OriginAnyParser.cpp](https://github.com/SciDAVis/liborigin/blob/master/OriginAnyParser.cpp): legacy field positions, dataset @sheet indexing, column type codes and graph dataset ID fields. This GPL project was consulted as a source of file-structure facts; its implementation was not copied or linked.

Next decisive validation is an Origin-generated inventory (and a small variant matrix) for constant tags, integer/index columns, text result evaluation, folder membership and graph styling. No OPJU writer/save claim should be added from reader success alone.
