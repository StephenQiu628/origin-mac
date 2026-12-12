# Native OPJU recovery: PEBA evidence, 2026-12-01

Historical measurements below are dated snapshots. The **2026-12-06** section at the end records the current kinetics reader and supersedes the earlier recovery counts; historical failures are retained for traceability.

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

## Glycolysis project: first actual Windows observation, 2026-12-05

This section concerns a private kinetics fixture of 235,913 bytes with SHA-256 `e0cade3a562409c85e6fa868a79efb00504fc46111d13edf8931c0bcbe1fdde3`. The user opened it in Origin 2024b and ran the embedded-Python collector. The first observation is retained at `validation/origin-reference/20261205_181625_inapp_2dfe5b90/`. Its four output files passed size and SHA-256 checks. The source path, source hash and unmodified session state agreed before and after collection.

Origin enumerated four workbooks, six worksheets, 67 columns and 328 active cell positions, plus seven graphs (including hidden `FitLine` and `Residual`). Enumeration does not establish graph-format restoration or physical rows outside the queried active bounds.

The first collector returned `extracted_with_issues`: all 57 nonempty columns failed the requested 1D VARIANT/TEXT formats, for 114 errors. The channel named `numeric` returned mixed Python values, so its name is not evidence that the return is numeric-only. Matching by workbook name, original worksheet index, column name and row, **all 219 already-decoded Mac numbers matched that channel's float64 bytes**, with zero mismatches. This is a single-channel diagnostic, not the strict comparison pass. In this first run the reader left four repeated cells unresolved in `Book1_D`.

The actual metadata identified 33 recoverable missing labels: 30 long names and three units. Their source is the length-bounded RLE label record following a recognized `ColComment` property envelope. The previous reader incorrectly treated the property block as a Unicode suffix and the RLE literal token as a string length. The reader now checks the complete property/label boundaries and decodes the existing object-RLE grammar; it does not assign XML by proximity. Unknown property markers, malformed lengths, duplicate property markers and empty-length records with retained payload fail closed. `Book3_M@2` stores the dynamic expression `?$OP:A=1`; its displayed `J` is not hardcoded. It and the existing `Book3_C` units remain explicitly unresolved metadata.

After this correction, the strict first-run comparison is still **incomplete / false**: 55 unknown cell values, 50 unevaluated references, two unknown metadata fields, failed reference channels and unverified rows outside active bounds remain. The revised collector uses 2D VARIANT/TEXT observations, adds independent native-column and string observations, and records API diagnostics. It requires another real Windows run before its behavior can be considered verified.

The full local test suite passed 121/121 with zero skips and the explicit kinetics fixture; TypeScript checking and lint also passed. Independent review additionally mutated property lengths and checked malformed-label containment. These checks validate the reader changes and refusal rules; they do not convert the incomplete Windows comparison into a compatibility or reversible-writing claim.

## Kinetics reader and saved results, 2026-12-06

The designated 235,913-byte OPJU is unchanged (SHA-256 `e0cade3a562409c85e6fa868a79efb00504fc46111d13edf8931c0bcbe1fdde3`). Windows remains closed; all new parsing reads this original file. The Windows capture is only an independent comparison input, never a runtime dependency or a source of replacement cell values.

| Current data scope | Result |
|---|---|
| Workbooks / sheets / columns / active cells | 4 / 6 / 67 / 328 |
| Direct numeric values | 248; all 248 match captured binary64 bytes |
| Literal text / decoded numeric missing cells | 7 (including 4 empty strings) / 8 |
| Original reference strings | 65, all retained unchanged |
| Independently recovered saved reference results | 61: 32 numbers + 29 text results; all match Windows observations |
| Unknown direct data values | 0 |
| References without a recovered display result | 4; explicitly listed below |
| Long-name / units / comment fields | 200 match, 1 unresolved, 0 differences out of 201 |
| Column designations | 67 match out of 67 |

The 248 direct values and 32 numeric saved results cover all 280 numbers in the successful Windows channel. “Match” here remains a **partial observation comparison**, not a complete import acceptance result. The same v1 capture still contains 114 failed VARIANT/TEXT channel requests and does not establish physical storage beyond its active ranges. The strict comparator remains `incomplete`, `passed=false` (446 recorded issues); the separate diagnostic remains `partial_observation_only`, `passed=false`, `numeric_subset_match=true`.

### Implemented decoding

- Scalar tags `64` (zero), `65` (missing), and `1a` (the explicitly stored high two bytes of a binary64 value) now decode their own payloads. Unsupported `2c` remains unknown; no fixture values are substituted. Complete packet boundaries and capacity tails must validate before a frame commits.
- Type-04 / data-type `0x4121` string indices resolve through their own bounded `_Storage_Cell_Ref_Data_` and `_MSER_STRINGS_PSET` attachment. Canonical ULEB indices, exact UTF-8 boundaries, pool ownership, first row/capacity, reference target UID, truncation and duplicate pools are checked. Empty text is distinct from numeric missing data.
- Analysis results are read from two separately framed **object-RLE XML trees** in the original OPJU. The named operation gives the actual operation UID, calculation UID and output book/sheet; its result cache carries the matching operation UID. Projected cache leaves must agree with the operation tree. A qualified dataset-owned cell link independently corroborates the calculation UID. No nearby-text or workbook-name-only association is used.
- Supported dot paths and report row labels read stored values and explicit display/escape translations. Expressions are not executed and no analysis is recomputed. `Book3 / FitLinear1 / M` obtains `J` from its actual saved `EscTransl`, while preserving `?$OP:A=1` and its source range.
- A cell keeps its original `cell://` value and a separate `storedResult` with full source text, IDs, tree path and both byte ranges. The grid displays these as “原文件保存结果”. `.omac` preserves both; CSV exports the displayed result with a visible explanation. Unsupported values retain explicit markers. Source worksheets remain read-only during verification.
- The parser now represents all five visible original graph windows with nine verified curve bindings. It supports stored line/scatter/line+symbol types, explicit palette/direct colors, supported symbol shapes, line widths and symbol sizes from complete 519-byte records. Point units convert to 96-dpi display pixels. Different line/symbol colors cannot be collapsed into a claimed recovered single color. Graph5 binds the original J scatter data and the separate original fitted-curve sheet; it displays black squares and a red line.

### Explicit remaining gaps

| Source location | Unresolved item |
|---|---|
| `[Book3]FitLinear1!X[2]` | `embedding:FitLine` hidden embedded graph |
| `[Book3]FitLinear1!Y[2]` | `embedding:Residual` hidden embedded graph |
| `[Table1]Sheet1!B[4]` | `Parameters.Intercept.Value+Error` combined formatted display |
| `[Table1]Sheet1!B[5]` | `Parameters.Slope.Value+Error` combined formatted display |
| `[Book3]Sheet1!C` units | Unsupported control-byte label encoding |

The intercept/slope values and uncertainties are individually available at full precision in the report sheet. Their combined `value ± error` strings require Origin's original formatting rules; the parser does not guess precision or copy the rounded Windows strings. Hidden embedded graphs, original axis titles, annotations, complete line/interior styles, typography, legend layout and page layout are not fully restored. Every recovered graph remains labeled partial, with unresolved style fields retained; application display defaults do not count as original formatting.

### Verification and reproduction

The full JavaScript/TypeScript suite passes **155/155, zero skips** with the explicit private kinetics fixture, including synthetic reports with unrelated IDs, names and numeric values. Tests reject wrong/duplicate owners, changed cache values, truncated XML/RLE, invalid XML characters/entities, damaged pool indices, altered source spans and corrupted `.omac` result evidence. The 61 saved results are additionally compared against the authenticated Windows capture. Production frontend build, TypeScript checking and lint pass. Rust has 17 passing dataset-core tests; TypeScript/Rust inspectors independently agree on counts and ordered numeric-byte hashes for both real fixtures. Rust does not implement the additional TypeScript report/style layer.

| Fixture | Numeric / raw text / unknown | Numeric FNV-1a-64 | Numeric SHA-256 |
|---|---|---|---|
| Kinetics | 248 / 72 / 0 | `400290ba96eccbd7` | `778e776257e03ed27f6304f8d93861828a4d01a4eaad575fb990b1ab08e8bf53` |
| PEBA | 17259 / 160 / 54 | `1c5d94cf9e2901cc` | `d1ebee958cf1d5e64122eaa179a7720dc15e4439392db5cb4c4df7c2f0cb5d15` |

These hashes cover ordinary numeric values only; raw text includes references. They do not prove complete text, style or writer compatibility. Current per-cell evidence is in `validation/exports/glycolysis-data-audit/{mac-manifest.json,comparison.json,numeric-channel-diagnostic.json}` with companion Markdown reports. Reproduce with `scripts/opju-origin-compare.mjs` and `scripts/opju-observation-diagnostic.mjs`, passing `--source`, `--expected-sha256`, `--origin-run` and `--output`; use the designated file and authenticated run above. The strict command intentionally exits 2 while incomplete. Run tests with `ORIGINMAC_GLYCOLYSIS_FIXTURE` set to that file. `scripts/opju-evidence.mjs FILE --rust` checks both dataset cores.

Public file-layout facts were consulted from the [paired-format study](https://raw.githubusercontent.com/pquarterman17/quantized/main/docs/origin_project_format.md) and its [curve field observations](https://raw.githubusercontent.com/pquarterman17/quantized/main/src/quantized/io/origin_project/curve_style_color.py); the implementation was written independently. Origin's [plot IDs](https://docs.originlab.com/labtalk/ref/plot-type-ids/), [symbol options](https://docs.originlab.com/labtalk/ref/options_for_symbols/) and [metadata access guide](https://docs.originlab.com/originc/guide/accessing-metadata/) provide the relevant public semantics. The new report association is established by the original file's independent IDs/trees and the captured observations, not a vendor specification.

No application installation was replaced and no OPJU writer was introduced. `.omac` round trips retain the currently represented source evidence, but the format does not yet contain a complete original-byte archive or all unsupported Origin objects. A complete reversible OPJU ↔ `.omac` implementation therefore remains unverified; the requested final reversible-writing design stays gated on completing data verification. The v2 Windows collector is prepared, but has not been run in Windows.

## 0.6.1 · 2026-12-12 · Inline XPS columns

The previous path required a 24-byte length record after every dataset header. The private CPYUA 4.3268 fixture instead has 35 short headers followed by `00 05`. Both dataset readers accept the older layout only for pre-4.33 CPYUA 4.x Text&Numeric storage with width 10 and a zero or LF separator. They validate the row count against the header, consume the entire capacity including unused tails, and require `CE FA` at the resulting position. The next independently decoded dataset header limits each read. One compressed payload contains an earlier `CE FA` inside the data. Eight columns have extra metadata after the packet.

Tag `2c` holds the high four bytes of a little-endian double. Both constants observed in this fixture also occur in independently decompressed FPC streams. This change updates the earlier PEBA totals to 17,261 numbers, 160 text cells and 52 unresolved positions. The [format study, §3.5](https://raw.githubusercontent.com/pquarterman17/quantized/main/docs/origin_project_format.md) describes the storage classes and [value encoding](https://raw.githubusercontent.com/pquarterman17/quantized/main/src/quantized/io/origin_project/opju_values.py).

The desktop importer pairs 361-byte layer records with 515-byte column and curve records. All 35 dataset ordinals match the workbook, sheet and column identities. The two graphs have 25 bindings, including nine hidden plots identified by the [curve visibility field](https://github.com/SciDAVis/liborigin/blob/master/OriginAnyParser.cpp#L2015-L2017). Supported literal left and bottom axis titles take precedence over bound column labels. Dynamic expressions are not executed. Peak fills, arrows, free text and exact layout remain partial.

Run `npm test` with `ORIGINMAC_XPS_FIXTURE` pointing to the private file and `node --import ./scripts/opju-loader.mjs scripts/opju-evidence.mjs FILE --rust` to compare both readers. The XPS fixture yields 28,034 numbers, two typed empty strings and zero unresolved positions in those columns. The ordered numeric bytes produce FNV-1a-64 `f2dbdc94adddeb56` in both readers. The regression also checks data references, visibility and a serialized `.omac` round trip. These checks do not substitute for an independent, cell-by-cell export from Windows Origin.
