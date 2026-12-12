#requires -version 5.1
<#
Read-only Windows Origin reference collector, schema origin-reference/1.
Run with Windows PowerShell 5.1, -NoProfile -STA -File (no policy changes).
Only Origin.Application is created; ApplicationSI/GetActiveObject are forbidden.
Only a SHA-256-verified Windows TEMP copy is passed to Load(path, $true).
The source is never passed to Origin, saved, changed, or deleted.

Primary API documentation checked 2026-12-05:
https://docs.originlab.com/com/difference-of-application-applicationsi-and-applicationcomsi/
https://docs.originlab.com/com/classes/application/load/
https://docs.originlab.com/com/classes/application/worksheetpages/
https://docs.originlab.com/com/classes/column/getdata/
https://docs.originlab.com/com/arraydataformat/
https://docs.originlab.com/com/coldataformat/
https://docs.originlab.com/com/coltypes/
https://docs.originlab.com/labtalk/ref/wks-obj/
https://docs.originlab.com/labtalk/guide/accessing-metadata/
https://docs.originlab.com/labtalk/guide/data-types-and-vars/

GetData modes: 1=numeric, 5=variant/resolved linked cells, 6=text/raw link.
ARRAY1D_TEXT is 6, NOT 3 (3 is ARRAY2D_TEXT). Rows and array bounds are checked.
No per-cell COM calls. IEEE-754 bytes and invariant G17 strings preserve numbers.
Hierarchical report sheets additionally export their getresults tree as XML.
Completion means extraction only; it never means agreement with a Mac parser.
#>
[CmdletBinding()]
param(
    [string]$TaskFile,
    [string]$InputPath,
    [ValidatePattern('^[0-9a-fA-F]{64}$')][string]$ExpectedSha256,
    [string]$OutputRoot,
    [ValidateRange(1,10000000)][int]$MaxCells = 2000000,
    [switch]$SelfTest
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$script:Invariant = [Globalization.CultureInfo]::InvariantCulture
$script:Utf8 = [Text.UTF8Encoding]::new($false)
$script:Issues = New-Object 'System.Collections.Generic.List[object]'
$script:RunPath = $null
$script:Step = 'initialization'
$script:CellCount = 0
$script:ChannelErrors = 0
$script:MetadataErrors = 0
$script:App = $null
$script:OriginClosed = $false
$script:TempPath = $null
$script:CellJson = $null
$script:CellTsv = $null
$script:Fatal = $null
$script:Books = New-Object 'System.Collections.Generic.List[object]'
$script:Pages = New-Object 'System.Collections.Generic.List[object]'
$script:Graphs = New-Object 'System.Collections.Generic.List[object]'
$script:Manifest = [ordered]@{
    schema = 'origin-reference/1'; collector_revision = '2026-12-05b'
    status = 'initializing'; started_utc = [DateTime]::UtcNow.ToString('o')
    purpose = 'Independent Origin reference extraction; not a compatibility pass'
    script_sha256 = $null; task_file_sha256 = $null; source = $null; environment = $null
    counts = $null; coverage = $null; cleanup = $null; issues = @(); outputs = [ordered]@{}
}

function Write-Json([string]$Path, $Value) {
    $text = ConvertTo-Json -InputObject $Value -Depth 40
    [IO.File]::WriteAllText($Path, $text + [Environment]::NewLine, $script:Utf8)
}
function Hash-File([string]$Path) {
    $stream = [IO.File]::OpenRead($Path)
    $hash = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($hash.ComputeHash($stream))).Replace('-','').ToLowerInvariant() }
    finally { $hash.Dispose(); $stream.Dispose() }
}
function Set-Step([string]$Text) {
    $script:Step = $Text
    Write-Host $Text
    if ($script:RunPath) {
        [IO.File]::AppendAllText((Join-Path $script:RunPath 'progress.log'),
            ([DateTime]::UtcNow.ToString('o') + ' ' + $Text + [Environment]::NewLine), $script:Utf8)
        Write-Json (Join-Path $script:RunPath 'status.json') ([ordered]@{
            status='running'; step=$Text; utc=[DateTime]::UtcNow.ToString('o'); cells=$script:CellCount
        })
    }
}
function Add-Issue([string]$Scope, [string]$Kind, [string]$Message) {
    $issue = [ordered]@{ scope=$Scope; kind=$Kind; message=$Message; step=$script:Step }
    $script:Issues.Add($issue)
    if ($script:RunPath) {
        [IO.File]::AppendAllText((Join-Path $script:RunPath 'errors.jsonl'),
            ((ConvertTo-Json -InputObject $issue -Compress) + [Environment]::NewLine), $script:Utf8)
    }
}
function Read-Property($Object, [string]$Name, [string]$Scope) {
    try { return $Object.$Name }
    catch {
        $script:MetadataErrors++
        Add-Issue $Scope 'metadata_unavailable' ($Name + ': ' + $_.Exception.Message)
        return $null
    }
}
function Read-LTNumber($Object, [string]$Expression, [string]$Scope) {
    # Only constant expressions authored in this file enter LabTalk; no source strings.
    try {
        # LabTalk variable names have a 25-character limit.
        $name = 'OMREF' + [Guid]::NewGuid().ToString('N').Substring(0,16)
        $code = [int]$Object.Execute(($name + '=0/0;' + $name + '=' + $Expression + ';'))
        if ($code -ne 0) { throw "OriginObject.Execute returned $code" }
        $value = [double]$script:App.LTVar($name)
        if ([double]::IsNaN($value) -or $value -eq -1.23456789e-300) { throw 'Expression returned missing/invalid value' }
        return $value
    } catch {
        $script:MetadataErrors++
        Add-Issue $Scope 'labtalk_metadata_unavailable' ($Expression + ': ' + $_.Exception.Message)
        return $null
    }
}
function Atom($Value) {
    if ($null -eq $Value) { return [ordered]@{kind='com_empty'; value=$null} }
    if ($Value -is [DBNull]) { return [ordered]@{kind='com_null'; value=$null} }
    if ($Value -is [Runtime.InteropServices.ErrorWrapper]) {
        return [ordered]@{kind='com_error'; code=$Value.ErrorCode}
    }
    if ($Value -is [string]) { return [ordered]@{kind='text'; value=$Value} }
    if ($Value -is [bool]) { return [ordered]@{kind='boolean'; value=$Value} }
    if ($Value -is [double] -or $Value -is [single]) {
        $number = [double]$Value
        $kind = 'number'
        if ($number -eq -1.23456789e-300) { $kind = 'origin_missing_sentinel' }
        elseif ([double]::IsNaN($number)) { $kind = 'nan' }
        elseif ([double]::IsInfinity($number)) { $kind = 'infinity' }
        return [ordered]@{
            kind=$kind; decimal=$number.ToString('G17',$script:Invariant)
            ieee754_le=([BitConverter]::ToString([BitConverter]::GetBytes($number))).Replace('-','').ToLowerInvariant()
            clr_type=$Value.GetType().FullName
        }
    }
    if ($Value -is [byte] -or $Value -is [sbyte] -or $Value -is [int16] -or $Value -is [uint16] -or
        $Value -is [int32] -or $Value -is [uint32] -or $Value -is [int64] -or $Value -is [uint64] -or $Value -is [decimal]) {
        return [ordered]@{kind='number'; decimal=$Value.ToString($script:Invariant); clr_type=$Value.GetType().FullName}
    }
    if ($Value -is [DateTime]) { return [ordered]@{kind='datetime'; value=$Value.ToString('o'); clr_type=$Value.GetType().FullName} }
    return [ordered]@{kind='unsupported_com_value'; clr_type=$Value.GetType().FullName; representation=[string]$Value}
}
function Make-Channel($Raw, [int]$ExpectedRows, [string]$Scope) {
    $items = New-Object 'System.Collections.Generic.List[object]'
    $bounds = @(); $rawType = $null; $rank = 0
    if ($null -ne $Raw) { $rawType = $Raw.GetType().FullName }
    if ($Raw -is [Array]) {
        $rank = $Raw.Rank
        for ($dimension=0; $dimension -lt $rank; $dimension++) {
            $bounds += [ordered]@{lower=$Raw.GetLowerBound($dimension); upper=$Raw.GetUpperBound($dimension)}
        }
        if ($rank -eq 1) {
            for ($index=$Raw.GetLowerBound(0); $index -le $Raw.GetUpperBound(0); $index++) {
                $items.Add((Atom ($Raw.GetValue($index))))
            }
        }
    } elseif ($ExpectedRows -eq 1) { $items.Add((Atom $Raw)) }
    $ok = ($rank -le 1 -and $items.Count -eq $ExpectedRows)
    if (-not $ok) {
        $script:ChannelErrors++
        Add-Issue $Scope 'array_shape_mismatch' ("Expected $ExpectedRows rows; actual rank $rank, count " + $items.Count)
    }
    return [ordered]@{status=$(if($ok){'ok'}else{'shape_mismatch'}); clr_type=$rawType; rank=$rank; bounds=$bounds; count=$items.Count; atoms=$items.ToArray()}
}
function Get-Channel($Column, [int]$Mode, [int]$Rows, [string]$Scope) {
    if ($Rows -eq 0) { return [ordered]@{status='empty_column'; count=0; rank=1; bounds=@(); clr_type=$null; atoms=@()} }
    try {
        # Capture COM result directly; avoid PowerShell function pipeline enumeration.
        $raw = $Column.GetData($Mode, 0, ($Rows-1), 0)
        return Make-Channel $raw $Rows $Scope
    } catch {
        $script:ChannelErrors++
        Add-Issue $Scope 'getdata_failed' ("mode=$Mode " + $_.Exception.Message)
        return [ordered]@{status='error'; count=0; rank=$null; bounds=@(); clr_type=$null; atoms=@(); error=$_.Exception.Message}
    }
}
function Channel-Atom($Channel, [int]$Row) {
    if ($Channel.status -ne 'ok') { return [ordered]@{kind='unavailable'; reason=$Channel.status} }
    if ($Row -ge $Channel.atoms.Count) { return [ordered]@{kind='unavailable'; reason='row_out_of_returned_array'} }
    return $Channel.atoms[$Row]
}
function Cell-Kind($Variant, $Text, $Numeric) {
    if ($Text.kind -eq 'text' -and $Text.value.StartsWith('cell://')) { return 'linked_cell' }
    if ($Text.kind -eq 'text' -and $Text.value.StartsWith('embedding:')) { return 'embedded_object_reference' }
    if ($Variant.kind -eq 'number') { return 'number' }
    if ($Variant.kind -eq 'text' -and $Variant.value.Length -gt 0) { return 'text' }
    if ($Variant.kind -in @('origin_missing_sentinel','nan')) { return 'missing_as_returned_by_origin' }
    if ($Variant.kind -in @('com_empty','com_null') -or ($Variant.kind -eq 'text' -and $Variant.value -eq '')) {
        return 'empty_or_missing_not_disambiguated'
    }
    return 'unresolved'
}
function Tsv([string]$Value) { return $Value.Replace('\','\\').Replace("`t",'\t').Replace("`r",'\r').Replace("`n",'\n') }
function Atom-Text($Value) {
    if ($Value.Contains('decimal')) { return [string]$Value.decimal }
    if ($Value.Contains('value')) { return [string]$Value.value }
    return ''
}
function Export-ReportTree($Sheet, [int]$BookIndex, [int]$SheetIndex, [string]$Scope) {
    try {
        $tag = 'OMREF' + [Guid]::NewGuid().ToString('N').Substring(0,16)
        $tree = $tag + 'T'; $str = $tag + 'S'
        $code = [int]$Sheet.Execute(('tree ' + $tree + '; string ' + $str + '$=""; getresults tr:=' + $tree + '; ' + $tree + '.ToString(' + $str + '$);'))
        if ($code -ne 0) { throw "Report getresults/ToString returned $code" }
        $xml = [string]$script:App.LTStr($str + '$')
        if ([string]::IsNullOrWhiteSpace($xml)) { throw 'Report tree XML is empty' }
        $document = New-Object Xml.XmlDocument
        $document.XmlResolver = $null
        $document.LoadXml($xml)
        $file = ('report_B{0}_S{1}.xml' -f $BookIndex,$SheetIndex)
        [IO.File]::WriteAllText((Join-Path $script:RunPath $file),$xml,$script:Utf8)
        return [ordered]@{status='exported'; file=$file; sha256=(Hash-File (Join-Path $script:RunPath $file)); scope='getresults XML, alongside all ordinary worksheet columns; not a styling serialization'}
    } catch {
        $script:MetadataErrors++
        Add-Issue $Scope 'report_tree_unavailable' $_.Exception.Message
        return [ordered]@{status='unavailable'; error=$_.Exception.Message}
    }
}
function Run-SelfTest {
    $ltName = 'OMREF' + [Guid]::NewGuid().ToString('N').Substring(0,16) + 'T'
    if ($ltName.Length -gt 25 -or $ltName -notmatch '^[A-Za-z][A-Za-z0-9]*$') { throw 'LabTalk variable-name test failed' }
    $array = [Array]::CreateInstance([object],[int[]]@(3),[int[]]@(5))
    $array.SetValue([double]0.1,5); $array.SetValue($null,6); $array.SetValue("A`tB`nC",7)
    $channel = Make-Channel $array 3 'selftest'
    if ($channel.status -ne 'ok' -or $channel.bounds[0].lower -ne 5 -or $channel.atoms[1].kind -ne 'com_empty') { throw 'Nonzero-bound/null array test failed' }
    $atom = Atom ([double]0.1)
    if ($atom.decimal -ne '0.10000000000000001' -or $atom.ieee754_le -ne '9a9999999999b93f') { throw 'Precision test failed' }
    if ((Atom ([double]-1.23456789e-300)).kind -ne 'origin_missing_sentinel') { throw 'Missing sentinel test failed' }
    if ((Atom ([double]-2e-300)).kind -ne 'number') { throw 'Nearby legitimate value was discarded' }
    if ((Make-Channel ([double]2.5) 1 'selftest').atoms[0].decimal -ne '2.5') { throw 'Scalar-one-row test failed' }
    if ((Tsv "A`tB`nC\D") -ne 'A\tB\nC\\D') { throw 'TSV escaping test failed' }
    $roundtrip = ConvertFrom-Json (ConvertTo-Json -InputObject $channel -Depth 10)
    if ($roundtrip.atoms.Count -ne 3 -or $roundtrip.atoms[2].value -ne "A`tB`nC") { throw 'JSON roundtrip failed' }
    Write-Host 'Self-test passed: array lower bounds, empty cells, G17, IEEE754, sentinel, scalar, JSON and TSV. Origin not started.'
}

if ($SelfTest) { Run-SelfTest; exit 0 }
if ($env:OS -ne 'Windows_NT') { throw 'This collector requires Windows with Origin installed.' }
if ($TaskFile) {
    if ($PSBoundParameters.ContainsKey('InputPath') -or $PSBoundParameters.ContainsKey('ExpectedSha256') -or $PSBoundParameters.ContainsKey('OutputRoot')) {
        throw 'TaskFile locks InputPath, ExpectedSha256 and OutputRoot; do not also pass those parameters.'
    }
    $TaskFile = [IO.Path]::GetFullPath($TaskFile)
    $task = ConvertFrom-Json ([IO.File]::ReadAllText($TaskFile, [Text.Encoding]::UTF8))
    if ($task.schema -ne 'origin-reference-task/1') { throw 'Unsupported TaskFile schema.' }
    if ([string]::IsNullOrWhiteSpace($task.input_path) -or -not [IO.Path]::IsPathRooted($task.input_path)) { throw 'TaskFile input_path must be absolute.' }
    if ([string]$task.expected_sha256 -notmatch '^[0-9a-fA-F]{64}$') { throw 'TaskFile expected_sha256 must have exactly 64 hexadecimal characters.' }
    if ([string]::IsNullOrWhiteSpace($task.output_root) -or -not [IO.Path]::IsPathRooted($task.output_root)) { throw 'TaskFile output_root must be absolute.' }
    $InputPath = [string]$task.input_path
    $ExpectedSha256 = [string]$task.expected_sha256
    $OutputRoot = [string]$task.output_root
    $script:Manifest.task_file_sha256 = Hash-File $TaskFile
}
if (-not $InputPath) {
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = New-Object Windows.Forms.OpenFileDialog
    $dialog.Filter = 'Origin project (*.opju;*.opj)|*.opju;*.opj'
    $dialog.Title = 'Select the source OPJU for read-only Origin reference extraction'
    if ($dialog.ShowDialog() -ne [Windows.Forms.DialogResult]::OK) { $dialog.Dispose(); exit 3 }
    $InputPath = $dialog.FileName; $dialog.Dispose()
}
$InputPath = [IO.Path]::GetFullPath($InputPath)
if (-not [IO.File]::Exists($InputPath)) { throw "Input not found: $InputPath" }
if ([IO.Path]::GetExtension($InputPath).ToLowerInvariant() -notin @('.opju','.opj')) { throw 'Input must be .opju or .opj' }
if (-not $OutputRoot) { $OutputRoot = Join-Path (Split-Path $PSScriptRoot -Parent) 'validation\origin-reference' }
[void][IO.Directory]::CreateDirectory($OutputRoot)
$script:RunPath = Join-Path ([IO.Path]::GetFullPath($OutputRoot)) ((Get-Date).ToString('yyyyMMdd_HHmmss') + '_' + [Guid]::NewGuid().ToString('N').Substring(0,8))
[void][IO.Directory]::CreateDirectory($script:RunPath)
$script:Manifest.script_sha256 = Hash-File $PSCommandPath
[IO.File]::WriteAllText((Join-Path $OutputRoot 'latest-run.txt'),$script:RunPath + [Environment]::NewLine,$script:Utf8)

try {
    Set-Step 'Run collector precision/array self-test before creating Origin'
    Run-SelfTest
    $script:Manifest['selftest_passed']=$true
    Set-Step 'Hash source, copy to Windows TEMP, and verify copy SHA-256'
    $sourceHash = Hash-File $InputPath
    if ($ExpectedSha256 -and $sourceHash -ne $ExpectedSha256.ToLowerInvariant()) { throw 'Source SHA-256 differs from ExpectedSha256; Origin was not started.' }
    $script:TempPath = Join-Path ([IO.Path]::GetTempPath()) ('OriginReference_' + [Guid]::NewGuid().ToString('N'))
    [void][IO.Directory]::CreateDirectory($script:TempPath)
    $copyPath = Join-Path $script:TempPath ('input' + [IO.Path]::GetExtension($InputPath))
    [IO.File]::Copy($InputPath,$copyPath,$false)
    $copyHash = Hash-File $copyPath
    if ($copyHash -ne $sourceHash) { throw 'Windows TEMP copy SHA-256 does not match source.' }
    $script:Manifest.source = [ordered]@{path=$InputPath; bytes=(Get-Item -LiteralPath $InputPath).Length; sha256=$sourceHash; expected_sha256=$ExpectedSha256; local_copy=$copyPath; local_copy_sha256=$copyHash; readonly_load=$true; source_after_sha256=$null}
    Write-Json (Join-Path $script:RunPath 'manifest.json') $script:Manifest

    Set-Step 'Create independent Origin.Application instance'
    $script:App = New-Object -ComObject Origin.Application
    $script:App.Visible = 1
    $started = [DateTime]::UtcNow
    while ([double]$script:App.LTVar('@OCE') -ne 1) {
        if (([DateTime]::UtcNow-$started).TotalSeconds -gt 60) { throw 'Origin C did not become ready within 60 seconds.' }
        Start-Sleep -Milliseconds 200
    }
    $script:Manifest.environment = [ordered]@{progid='Origin.Application'; origin_version=[double]$script:App.LTVar('@V'); origin_executable=[string]$script:App.LTStr('%@O'); powershell=$PSVersionTable.PSVersion.ToString(); clr=[Environment]::Version.ToString(); bitness=([IntPtr]::Size*8); computer=$env:COMPUTERNAME}
    Set-Step 'Load verified local copy with readonly=True (source never passed to Origin)'
    $loaded = $script:App.Load($copyPath,$true)
    if (-not [bool]$loaded) { throw 'Origin.Load(localCopy, true) returned false. No writable or original-path fallback was attempted.' }

    $script:CellJson = [IO.StreamWriter]::new((Join-Path $script:RunPath 'cells.jsonl'),$false,$script:Utf8)
    $script:CellTsv = [IO.StreamWriter]::new((Join-Path $script:RunPath 'cells.tsv'),$false,$script:Utf8)
    $script:CellTsv.WriteLine("book_index`tsheet_index`tcolumn_index`trow_1based`tbook`tsheet`tcolumn`tclassification`tvariant_kind`tvariant_value`tnumeric_kind`tnumeric_g17`tnumeric_ieee754_le`ttext_kind`ttext_value")
    Set-Step 'Inventory all PageBases and worksheet pages (no visibility filter)'
    $pageCount = [int]$script:App.PageBases.Count
    for ($pi=0; $pi -lt $pageCount; $pi++) {
        $page = $script:App.PageBases.Item($pi)
        $script:Pages.Add([ordered]@{index_1based=$pi+1; name=[string]$page.Name; long_name=(Read-Property $page 'LongName' "page/$pi"); type=(Read-Property $page 'Type' "page/$pi"); show=(Read-Property $page 'Show' "page/$pi")})
    }
    $bookCount = [int]$script:App.WorksheetPages.Count
    $sheetCount = 0; $columnCount = 0; $hierarchicalCount = 0
    for ($bi=0; $bi -lt $bookCount; $bi++) {
        $book = $script:App.WorksheetPages.Item($bi)
        $bookName = [string]$book.Name
        $sheets = New-Object 'System.Collections.Generic.List[object]'
        $bookInfo = [ordered]@{index_1based=$bi+1; name=$bookName; long_name=(Read-Property $book 'LongName' $bookName); show=(Read-Property $book 'Show' $bookName); sheet_count=[int]$book.Layers.Count; sheets=$null}
        for ($si=0; $si -lt $bookInfo.sheet_count; $si++) {
            $sheet = $book.Layers.Item($si)
            $sheetName = [string]$sheet.Name; $scope = '['+$bookName+']'+$sheetName
            Set-Step ('Read all columns: ' + $scope)
            $sheetCount++
            $columns = New-Object 'System.Collections.Generic.List[object]'
            $hierarchical = Read-LTNumber $sheet 'wks.hierarchical' $scope
            $sheetInfo = [ordered]@{index_1based=$si+1; name=$sheetName; long_name=(Read-Property $sheet 'LongName' $scope); show=(Read-Property $sheet 'Show' $scope); allocated_rows=(Read-Property $sheet 'Rows' $scope); column_count=[int]$sheet.Columns.Count; hierarchical=$hierarchical; max_data_row=(Read-LTNumber $sheet 'wks.maxRows' $scope); visible_columns=(Read-LTNumber $sheet 'wks.visibleCols' $scope); hidden_rows=(Read-LTNumber $sheet 'wks.hiddenRows' $scope); report_tree=$null; columns=$null}
            if ($null -ne $hierarchical -and $hierarchical -eq 1) {
                $hierarchicalCount++
                $sheetInfo.report_tree = Export-ReportTree $sheet ($bi+1) ($si+1) $scope
            }
            for ($ci=0; $ci -lt $sheetInfo.column_count; $ci++) {
                $column = $sheet.Columns.Item($ci)
                $colName = [string]$column.Name; $colScope = $scope+'!'+($ci+1)
                $rows = [int]$column.Rows
                if ($rows -lt 0 -or $script:CellCount+$rows -gt $MaxCells) { throw "Column rows exceed explicit extraction limit: $colScope rows=$rows MaxCells=$MaxCells" }
                $columnCount++
                $columnInfo = [ordered]@{index_1based=$ci+1; name=$colName; long_name=(Read-Property $column 'LongName' $colScope); units=(Read-Property $column 'Units' $colScope); comments=(Read-Property $column 'Comments' $colScope); designation=(Read-Property $column 'Type' $colScope); data_format=(Read-Property $column 'DataFormat' $colScope); display_format=(Read-Property $column 'DisplayFormat' $colScope); digit_mode=(Read-Property $column 'DigitMode' $colScope); digits=(Read-Property $column 'Digits' $colScope); show=(Read-Property $column 'Show' $colScope); rows_reported=$rows; channels=$null}
                $variant = Get-Channel $column 5 $rows ($colScope+'/variant')
                $numeric = Get-Channel $column 1 $rows ($colScope+'/numeric')
                $text = Get-Channel $column 6 $rows ($colScope+'/text')
                $channelSummary = [ordered]@{}
                foreach ($pair in @(@('variant',$variant),@('numeric',$numeric),@('text',$text))) {
                    $data=$pair[1]
                    $channelSummary[$pair[0]]=[ordered]@{status=$data.status; count=$data.count; rank=$data.rank; bounds=$data.bounds; clr_type=$data.clr_type}
                }
                $columnInfo.channels = $channelSummary
                for ($row=0; $row -lt $rows; $row++) {
                    $v=Channel-Atom $variant $row; $n=Channel-Atom $numeric $row; $t=Channel-Atom $text $row
                    $kind=Cell-Kind $v $t $n
                    $cell=[ordered]@{book_index_1based=$bi+1; sheet_index_1based=$si+1; column_index_1based=$ci+1; row_1based=$row+1; book=$bookName; sheet=$sheetName; column=$colName; classification=$kind; variant=$v; numeric=$n; text=$t}
                    $script:CellJson.WriteLine((ConvertTo-Json -InputObject $cell -Depth 12 -Compress))
                    $hex=''; if($n.Contains('ieee754_le')){$hex=$n.ieee754_le}
                    $fields=@(($bi+1),($si+1),($ci+1),($row+1),$bookName,$sheetName,$colName,$kind,$v.kind,(Atom-Text $v),$n.kind,(Atom-Text $n),$hex,$t.kind,(Atom-Text $t))
                    $script:CellTsv.WriteLine((($fields | ForEach-Object { Tsv ([string]$_) }) -join "`t"))
                    $script:CellCount++
                }
                $columns.Add($columnInfo)
                $script:CellJson.Flush(); $script:CellTsv.Flush()
            }
            $sheetInfo.columns=$columns.ToArray(); $sheets.Add($sheetInfo)
        }
        $bookInfo.sheets=$sheets.ToArray(); $script:Books.Add($bookInfo)
        Write-Json (Join-Path $script:RunPath 'inventory.partial.json') ([ordered]@{pages=$script:Pages.ToArray(); workbooks=$script:Books.ToArray()})
    }
    Set-Step 'Record graph names/layer counts and verify worksheet-page coverage'
    $graphCount=[int]$script:App.GraphPages.Count
    for($gi=0;$gi -lt $graphCount;$gi++) {
        $graph=$script:App.GraphPages.Item($gi)
        $script:Graphs.Add([ordered]@{index_1based=$gi+1; name=[string]$graph.Name; long_name=(Read-Property $graph 'LongName' ('graph/'+$gi)); show=(Read-Property $graph 'Show' ('graph/'+$gi)); layer_count=[int]$graph.Layers.Count})
    }
    $worksheetPagesFromAll=@($script:Pages | Where-Object {$_.type -eq 2})
    $allBookNames=@($script:Books | ForEach-Object {$_.name} | Sort-Object)
    $allPageBookNames=@($worksheetPagesFromAll | ForEach-Object {$_.name} | Sort-Object)
    $pageNamesMatch=(($allBookNames -join "`n") -eq ($allPageBookNames -join "`n"))
    if(-not $pageNamesMatch){Add-Issue 'project' 'worksheet_page_coverage_mismatch' 'PageBases type=2 and WorksheetPages names differ.'; $script:MetadataErrors++}
    $script:Manifest.counts=[ordered]@{pages=$pageCount; workbooks=$bookCount; worksheets=$sheetCount; columns=$columnCount; cells=$script:CellCount; graphs=$graphCount; hierarchical_sheets=$hierarchicalCount; channel_errors=$script:ChannelErrors; metadata_errors=$script:MetadataErrors}
    $script:Manifest.coverage=[ordered]@{
        all_worksheet_pages_enumerated=$true; all_layers_enumerated=$true; visibility_filter_applied=$false
        pagebases_worksheet_names_match=$pageNamesMatch
        column_rows='Column.Rows, requested inclusive range 0..Rows-1; no row compaction; trailing unused worksheet allocation is not claimed as data'
        linked_cells='TEXT mode preserves raw cell:// strings; VARIANT and NUMERIC are separate Origin-resolved observations'
        empty_missing='COM empty/null, numeric missing sentinel, NaN and empty text remain distinct observations; blank vs missing is not inferred when API conflates them'
        reports='All worksheet layers, including hidden/hierarchical layers, are enumerated. Hierarchical getresults XML is also exported; any unavailable tree is an explicit issue.'
        excluded='Graph styling/objects, matrix values, note contents, formulas/masks and arbitrary binary storage are not serialized by this data-reference collector.'
        numeric_precision='Finite floats have invariant G17 and little-endian IEEE754 bytes; integer values retain exact decimal strings.'
    }
    Write-Json (Join-Path $script:RunPath 'inventory.json') ([ordered]@{schema='origin-reference/1'; pages=$script:Pages.ToArray(); workbooks=$script:Books.ToArray(); graphs=$script:Graphs.ToArray()})
    $script:Manifest.status=if($script:Issues.Count -eq 0){'extracted'}else{'extracted_with_issues'}
} catch {
    $script:Fatal=[ordered]@{message=$_.Exception.Message; step=$script:Step; position=$_.InvocationInfo.PositionMessage; stack=$_.ScriptStackTrace}
    Add-Issue 'collector' 'fatal' $_.Exception.Message
    $script:Manifest.status='failed'
} finally {
    if($script:CellJson){$script:CellJson.Dispose()}
    if($script:CellTsv){$script:CellTsv.Dispose()}
    if($script:App) {
        try {
            Set-Step 'Close only the independently created Origin instance without saving'
            $script:App.IsModified=$false
            $script:OriginClosed=[bool]$script:App.Exit()
            if(-not $script:OriginClosed){throw 'Origin.Exit returned false'}
        } catch {Add-Issue 'cleanup' 'owned_instance_not_confirmed_closed' $_.Exception.Message}
        try {[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($script:App)} catch {}
        $script:App=$null
    }
    $tempRemoved=$false
    if($script:TempPath -and ($script:OriginClosed -or $null -eq $script:Manifest.environment)) {
        try {[IO.Directory]::Delete($script:TempPath,$true); $tempRemoved=$true}
        catch {Add-Issue 'cleanup' 'temp_copy_not_removed' $_.Exception.Message}
    }
    if($script:Manifest.source) {
        try {
            $after=Hash-File $InputPath
            $script:Manifest.source.source_after_sha256=$after
            if($after -ne $script:Manifest.source.sha256){$script:Manifest.status='failed'; Add-Issue 'source' 'source_changed_during_run' 'Source SHA-256 changed while collector was running.'}
        } catch {$script:Manifest.status='failed'; Add-Issue 'source' 'source_hash_recheck_failed' $_.Exception.Message}
    }
    if($script:Manifest.status -eq 'extracted' -and $script:Issues.Count -gt 0){$script:Manifest.status='extracted_with_issues'}
    try {
        # Streams are closed above; lock each comparison input to its exact bytes.
        # Exclude manifest/status/progress because they are still finalized below.
        $outputNames=@('inventory.json','cells.jsonl','cells.tsv')
        $outputNames+=@(Get-ChildItem -LiteralPath $script:RunPath -Filter 'report_B*_S*.xml' -File | ForEach-Object {$_.Name})
        foreach($outputName in $outputNames) {
            $outputPath=Join-Path $script:RunPath $outputName
            if([IO.File]::Exists($outputPath)) {
                $script:Manifest.outputs[$outputName]=[ordered]@{sha256=(Hash-File $outputPath); bytes=(Get-Item -LiteralPath $outputPath).Length}
            }
        }
    } catch {
        $script:Manifest.status='failed'
        Add-Issue 'outputs' 'output_hash_failed' $_.Exception.Message
    }
    $script:Manifest.cleanup=[ordered]@{owned_origin_closed=$script:OriginClosed; temporary_copy_removed=$tempRemoved; remaining_temp_path=$(if($tempRemoved){$null}else{$script:TempPath})}
    $script:Manifest.issues=$script:Issues.ToArray()
    $script:Manifest['fatal']=$script:Fatal
    $script:Manifest['finished_utc']=[DateTime]::UtcNow.ToString('o')
    Write-Json (Join-Path $script:RunPath 'manifest.json') $script:Manifest
    Write-Json (Join-Path $script:RunPath 'status.json') ([ordered]@{status=$script:Manifest.status; step=$script:Step; utc=[DateTime]::UtcNow.ToString('o'); cells=$script:CellCount; issue_count=$script:Issues.Count})
}
Write-Host ('Output: ' + $script:RunPath)
Write-Host ('Status: ' + $script:Manifest.status + '; extraction is not a compatibility pass.')
if($script:Manifest.status -eq 'failed'){exit 1}
if($script:Manifest.status -eq 'extracted_with_issues'){exit 2}
exit 0
