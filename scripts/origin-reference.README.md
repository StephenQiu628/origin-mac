# Windows Origin reference collector

## Read the project already open in Origin

For the designated kinetics project, the current preferred entry is `origin-reference-inapp.py`. The collector reads `scripts/kinetics-reference.task.json` from the same directory. This file is local and excluded from Git. Set `schema` to `origin-reference-task/1`, `input_path` to the absolute Windows or UNC path, and `expected_sha256` to the designated fixture hash. The PowerShell collector also uses `output_root`. The embedded collector stops if this configuration is missing or the source identity does not match.

In Windows Origin 2024b, keep the specified original project open, choose **Window → Command Window** (Alt+3), and run the command with your script path.

```text
run -pyf "C:\path\origin-mac\scripts\origin-reference-inapp.py";
```

This uses Origin's embedded Python and does not invoke PowerShell. It checks the active project path and disk SHA-256, rejects an already modified session, reads through PyOrigin, and checks path/hash/modified status again afterward. It does not load, save, close, recalculate, or edit the project. The user-owned Origin session remains open. A source hash and clean modified flag are necessary evidence, but do not independently prove every in-memory semantic object is identical to its on-disk representation.

Outputs are created under `validation/origin-reference/<timestamp>_inapp_<id>/` beside this repository; `latest-run.txt` identifies the latest attempt. The manifest explicitly records `attached_active_origin` and `runtime=PyOrigin`, with no independent COM instance, temporary input copy, or claimed read-only load. Unknown properties, inaccessible embedded tables, shape mismatches and incomplete channels are recorded as issues. `GetUpperBound()` supplies the active/display bound; physical storage outside that range is explicitly not verified (`physical_storage_complete=false`). An empty active range does not prove the physical column is empty. This boundary prevents a complete data-scope pass even when the exported active values match. An extraction result is never itself a Mac compatibility pass. The script must still be exercised in the actual Windows Origin session; local self-tests do not validate Origin API behavior.

The existing PowerShell collectors below remain an alternative for an independent read-only instance. They have a different session lifecycle and their evidence must not be substituted for the attached-session evidence.

## Independent Windows COM collector

`origin-reference.ps1` requires Windows PowerShell 5.1 and an installed, usable Origin. It uses only Windows/.NET and Origin COM. No Python package or execution-policy change is required by the scripts.

Double-click `run-origin-reference.cmd` to select an OPJU, or drag an OPJU onto it. The window stays open to show failures. A blocked PowerShell policy is reported; the launcher does not bypass it.

For the selected kinetics project, double-click **`run-kinetics-reference.cmd`** in Windows. It first runs the self-test, then reads `kinetics-reference.task.json`, which locks the source UNC path, expected SHA-256 and shared output directory. Chinese paths are parsed as UTF-8 JSON, not passed through the console code page. No input or file selection is needed. A self-test failure stops before Origin starts.

An additional `run-kinetics-reference-once.cmd` is prepared for the observed Windows execution-policy block. **It must not be run until the user explicitly approves its temporary policy override.** It starts one `powershell.exe` with `-ExecutionPolicy Bypass`; no persistent setting, registry key or elevation is used. The collector runs its built-in self-test and then extraction in that same process. The normal launchers above remain unchanged. A unique `launcher_once_*.log` in the shared output root captures startup, stdout, stderr and the final exit code even if PowerShell fails before creating an extraction directory. An absent `.exitcode.txt` means that launcher has not recorded completion.

For automated operation, run these commands in Windows PowerShell, replacing paths with accessible Windows paths:

```powershell
powershell.exe -NoLogo -NoProfile -STA -File .\origin-reference.ps1 -SelfTest
powershell.exe -NoLogo -NoProfile -STA -File .\origin-reference.ps1 -InputPath 'C:\path\sample.opju' -ExpectedSha256 '64-character-source-sha256'
```

The collector always creates `Origin.Application`, which is documented to launch a separate instance. It copies the source to a new Windows TEMP directory, compares SHA-256, and calls `Load(copy, true)` with the documented read-only argument. It does not use `ApplicationSI`, attach to an existing window, save a project, change COM registration, or terminate unrelated processes. Only its owned instance receives `IsModified=false` and `Exit()`. The source SHA-256 is checked again after extraction. No writable-load fallback is attempted if read-only loading fails.

Outputs go to `../validation/origin-reference/<timestamp_guid>/`, or a supplied `-OutputRoot`. Every run has a separate directory. `latest-run.txt` points to the latest attempt, including failures.

- `manifest.json`: source SHA-256 before/after, verified temporary-copy SHA-256, script hash, Origin version, counts, coverage, issues and cleanup. Status is `extracted`, `extracted_with_issues` or `failed`. None means a Mac compatibility test has passed.
- `inventory.json`: all PageBases, all WorksheetPages and all their layers/columns, including hidden items. One-based indices are explicit. `PageBases` worksheet names are compared with `WorksheetPages`. Column data format, designation, numeric display format, digit mode, precision setting, names, units and comments are recorded. Unsupported property reads are explicit issues.
- `cells.jsonl`: one JSON object per declared active row of every column. Three independent COM return channels are preserved: `variant` (`GetData(5)`), `numeric` (`GetData(1)`) and `text` (`GetData(6)`). `text` preserves `cell://` links; the other channels can contain Origin-resolved values. A resolved link value must not be mistaken for the raw stored string.
- `cells.tsv`: the same row coordinates with backslash-escaped tab/newline/text fields for inspection. Use `cells.jsonl` for comparison.
- `report_B#_S#.xml`: hierarchical report-sheet result trees from `getresults`, when available. A failed tree extraction is an issue. Tree XML is supplementary; its numeric serialization is not asserted to preserve all IEEE-754 bits.
- `progress.log`, `status.json`, `errors.jsonl`: flushed progress/failure records. If a COM call blocks, `status.json` identifies the last attempted step. An interrupted run is not complete merely because some output exists.

Each float atom stores an invariant `G17` decimal string and `ieee754_le` bytes. Integer atoms retain an exact decimal string. COM empty/null, empty text, Origin's missing sentinel, NaN, infinity, unsupported values and unavailable channels have distinct tags. When the API cannot establish whether an empty-looking cell was blank or missing, classification is explicitly `empty_or_missing_not_disambiguated`. No unknown values become zero. Array rank, bounds and row count must match; shape mismatches are never silently flattened into rows. The explicit cell limit aborts extraction rather than silently omitting columns.

The collector does not serialize graph styles, formulas/masks, matrices, note contents or arbitrary binary storage. Graph names and layer counts are an inventory only. An embedded worksheet that Origin does not expose through `WorksheetPages` remains a coverage question until checked against the source manifest/UI; the count comparison alone does not prove completeness of arbitrary object classes.

The source comments link the official API documentation used. `-SelfTest` checks array lower bounds, empty cells, float precision, sentinels, scalar returns, JSON and TSV without starting Origin. Windows/Origin execution must still be validated on the intended project.

`manifest.outputs` records SHA-256 and byte size for the finalized inventory, cell files and report XML files. The comparison tool can reject changed output files. These hashes provide artifact integrity, not an Origin/Mac agreement claim.
