export type ColumnDesignation = 'X' | 'Y' | 'yEr' | 'xEr' | 'Z' | 'Label' | 'None';

/** Evidence for values the OPJU reader could not decode; rows are zero-based.
 * This is provenance, never a replacement value or a claim of an empty cell. */
export interface OpjuUnresolvedRange {
  startRow: number;
  rowCount: number;
  sourceOffset: number;
  sourceLength: number;
  rawBytesHex: string;
  rawBytesTruncated?: boolean;
  encoding: string;
  reason: string;
}

/** Original indexed-string storage locations; values remain strings/references. */
export interface OpjuIndexedStringSource {
  extensionOffset: number;
  extensionEnd: number;
  poolSourceOffset: number;
  poolSourceLength: number;
  poolExpandedLength: number;
  cells: {
    rowIndex: number;
    index: number;
    indexSourceOffset: number;
    indexSourceLength: number;
    poolDecodedOffset: number;
    poolByteLength: number;
    referenceTargetUID?: number;
  }[];
}

export interface OpjuStoredResult {
  status: 'stored-result';
  kind: 'number' | 'text' | 'missing';
  value: number | string | null;
  rawText: string;
  treePath: string;
  operationUID: number;
  resultUID: number;
  reportBook: string;
  reportSheet: string;
  operationOffset: number;
  operationEnd: number;
  cacheOffset: number;
  cacheEnd: number;
  translatedText?: string;
  displayText?: string;
}

export interface OpjuColumnSource {
  rawDatasetName: string;
  recordOffset: number;
  dataOffset: number;
  dataEnd: number;
  dataTypeCode: number; // Raw header code; not a fully interpreted Origin data type.
  firstRow: number;
  lastRow: number;
  capacity: number;
  originalColumnIndex?: number; // Zero-based display order from validated column objects.
  unresolvedRanges: OpjuUnresolvedRange[];
  pendingReferences: {
    rowIndex: number;
    reference: string;
    kind: 'cell-reference' | 'embedded-object';
    storedResult?: OpjuStoredResult;
  }[];
  unresolvedMetadata?: string[];
  rawLabelText?: string; // Retained for inspection when a parsed label contains invalid controls.
  indexedStringStorage?: OpjuIndexedStringSource;
  resolvedLongName?: {
    expression: string;
    value: string;
    operationUID: number;
    sourceOffset: number;
    sourceEnd: number;
  };
  warnings: string[];
}

export interface DataColumn {
  id: string;
  shortName: string; // e.g., "A", "B", "C"
  longName: string; // e.g., "Relaxation Time T_2"
  units: string; // e.g., "ms", "a.u.", "MPa"
  comments: string; // e.g., "PEBA-2533 (Soft 75 wt%)"
  parameters: string[]; // Optional Origin user parameter rows
  formula: string; // Origin F(x) expression e.g. "col(B)/max(col(B))"
  designation: ColumnDesignation;
  groupIndex?: number; // Supports X1/Y1, X2/Y2 pairs in a single sheet
  values: (number | string | null)[];
  maskedRows: number[]; // Row indices masked out from fitting/stats
  unresolvedRows?: number[]; // Imported unknowns, distinct from known missing/empty cells.
  opjuSource?: OpjuColumnSource;
  originalValues?: (number | string | null)[]; // Input snapshot; normal edits only change values.
  originalMetadata?: { longName: string; units: string; comments: string; parameters: string[] };
  metadata?: Record<string, unknown>;
}

export interface Worksheet {
  id: string;
  name: string;
  columns: DataColumn[];
  longName?: string;
  comments?: string;
  metadata?: Record<string, unknown>;
}

export interface Workbook {
  id: string;
  name: string; // Short name e.g. "Book1"
  longName: string; // Descriptive title e.g. "PEBA LF-NMR T2 Inversion Data"
  folderId: string;
  activeSheetId: string;
  sheets: Worksheet[];
  comments?: string;
  metadata?: Record<string, unknown>;
}

/** Exact original bytes, portable with the project. No external path dependencies. */
export interface ProjectAsset {
  id: string;
  name: string;
  longName: string;
  folderId: string;
  fileName: string;
  mediaType: string;
  comments: string;
  encoding: 'base64';
  data: string;
  byteLength: number;
  sha256: string;
  metadata?: Record<string, unknown>;
}

export interface MatrixBook {
  id: string;
  name: string;
  longName: string;
  folderId: string;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  xTitle: string;
  yTitle: string;
  zTitle: string;
  xScale: 'linear' | 'log10';
  yScale: 'linear' | 'log10';
  rows: number;
  cols: number;
  values: number[][]; // rows x cols
  palette: ColorPaletteId;
}

export interface NoteWindow {
  id: string;
  name: string;
  longName: string;
  folderId: string;
  content: string; // Markdown / tabular analysis report
  createdAt: string;
}

export type AxisScaleType = 'linear' | 'log10' | 'ln';
export type TickDirection = 'in' | 'out' | 'both' | 'none';
export type TickFormatType = 'auto' | 'scientific_sup' | 'fixed_1' | 'fixed_2' | 'eng';

export interface AxisBreakConfig {
  enabled: boolean;
  from: number;
  to: number;
  positionPct: number; // e.g., 55 (%)
}

export interface AxisConfig {
  title: string;
  scale: AxisScaleType;
  autoRange: boolean;
  min: number;
  max: number;
  majorStep?: number;
  minorTicks: number; // e.g. 1, 4, or 8 (for log10 decades)
  showLine: boolean;
  showOppositeLine: boolean; // Origin's top/right box frame mirror
  tickDir: TickDirection;
  oppositeTickDir: TickDirection;
  showLabels: boolean;
  showMajorGrid: boolean;
  showMinorGrid: boolean;
  lineWidth: number;
  color: string;
  tickFormat: TickFormatType;
  reversed?: boolean;
  axisBreak?: AxisBreakConfig;
}

export type PlotType =
  | 'line'
  | 'scatter'
  | 'line_symbol'
  | 'column'
  | 'area'
  | 'stacked_offset'
  | 'peak_fill';

export type LineStyleType = 'solid' | 'dash' | 'dot' | 'dashdot';
export type ConnectMode = 'straight' | 'smooth' | 'step';
export type SymbolShape =
  | 'none'
  | 'square'
  | 'circle'
  | 'triangle_up'
  | 'triangle_down'
  | 'diamond'
  | 'star'
  | 'cross';

export interface CurvePlot {
  id: string;
  name: string;
  workbookId: string;
  sheetId: string;
  xColId: string;
  yColId: string;
  yErrColId?: string;
  xErrColId?: string;
  useRightY?: boolean;
  plotType: PlotType;
  visible: boolean;
  color: string;
  lineStyle: LineStyleType;
  lineWidth: number;
  connectMode: ConnectMode;
  symbolShape: SymbolShape;
  symbolHollow: boolean;
  symbolSize: number; // Symbol radius in canvas pixels.
  symbolOpacity?: number;
  symbolSkip: number; // Show every Nth symbol (1 = all)
  fillArea: boolean;
  fillOpacity: number;
  fillBaselineY?: number;
  barWidthPct?: number;
  yOffset: number; // Vertical offset in data units for waterfall/stacked spectra
  errorBarCapWidth: number;
  errorBarLineWidth: number;
  isFittedCurve?: boolean;
  opjuSource?: OpjuCurveSource;
}

export interface OpjuCurveSource {
  offset: number;
  length: number;
  plotTypeCode: number;
  symbolCode: number;
  lineWidth500: number;
  symbolSize500: number;
  fillColorRaw: number;
  symbolColorRaw: number;
  lineColorRaw: number;
  colorControl: number;
  recovered: {
    plotType?: 'line' | 'scatter' | 'line_symbol' | 'column' | 'area';
    color?: string;
    symbolShape?: SymbolShape;
    lineWidthPt?: number;
    symbolSizePt?: number;
  };
  unresolvedFields: string[];
}

export interface LegendConfig {
  visible: boolean;
  xPct: number; // Position inside layer [0..100]
  yPct: number;
  framed: boolean;
  shadow: boolean;
  backgroundColor: string;
  fontSize: number;
  columns: number;
}

export interface FitTableRow {
  label: string;
  value: string;
}

export interface GraphAnnotation {
  id: string;
  type: 'text' | 'arrow' | 'refline' | 'fit_table' | 'significance';
  xPct: number;
  yPct: number;
  x2Pct?: number;
  y2Pct?: number;
  // Optional data-coordinate anchoring (for reference lines / peak tags / significance brackets)
  dataX?: number;
  dataY?: number;
  dataX2?: number;
  refAxis?: 'vertical' | 'horizontal';
  text?: string;
  color?: string;
  fontSize?: number;
  bold?: boolean;
  lineStyle?: LineStyleType;
  fitTableTitle?: string;
  fitTableRows?: FitTableRow[];
}

export interface GraphLayer {
  id: string;
  name: string;
  isInset?: boolean;
  // Layer bounds in % of page canvas [0..100]
  bounds: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
  // Optional dashed zoom callout box on Layer 1 when this layer is an Inset
  zoomSourceRect?: {
    enabled: boolean;
    xMin: number;
    xMax: number;
    yMin: number;
    yMax: number;
  };
  backgroundColor?: string;
  xAxis: AxisConfig;
  yAxis: AxisConfig;
  y2Axis?: AxisConfig;
  curves: CurvePlot[];
  matrixSourceId?: string; // If rendering 2D Contour / Heatmap from a MatrixBook
  showContourLines?: boolean;
  contourLevels?: number;
  legend: LegendConfig;
  annotations: GraphAnnotation[];
}

export type JournalPresetId =
  | 'origin_classic'
  | 'nature'
  | 'acs'
  | 'science'
  | 'elsevier_serif';

export type ColorPaletteId =
  | 'nature_npg'
  | 'nature_materials'
  | 'nature_energy'
  | 'nature_morandi'
  | 'nature_nordic'
  | 'lancet_pub'
  | 'nejm_pub'
  | 'cell_press'
  | 'science_aaas'
  | 'acs_pub'
  | 'okabe_ito'
  | 'origin_classic'
  | 'viridis'
  | 'spectral_warm';

export interface GraphPage {
  id: string;
  name: string; // e.g. "Graph1"
  longName: string; // e.g. "PEBA LF-NMR T2 Relaxation Distribution"
  folderId: string;
  journalPreset: JournalPresetId;
  fontFamily: 'sans' | 'serif';
  baseFontSize: number;
  widthPx: number;
  heightPx: number;
  dpi: number;
  backgroundColor: string;
  activeLayerId: string;
  layers: GraphLayer[];
}

export interface ProjectFolder {
  id: string;
  name: string;
  parentId: string | null;
  expanded: boolean;
}

export type WindowKind = 'workbook' | 'graph' | 'matrix' | 'note' | 'asset';

export interface OpenTabItem {
  id: string;
  kind: WindowKind;
}

export interface BinaryDiagnosticChunk {
  index: number;
  offsetHex: string;
  length: number;
  tag: string;
  summary: string;
}

export interface OpjuDiagnostics {
  fileName: string;
  fileSize: number;
  magicHeader: string;
  formatVersion: string;
  parsedWorkbooks: number;
  parsedColumns: number;
  parsedGraphs: number;
  parsedMatrices: number;
  parsedNotes: number;
  chunks: BinaryDiagnosticChunk[];
  warnings: string[];
}

export interface OriginProject {
  format?: 'originmac';
  schemaVersion?: 1;
  description?: string;
  author?: string;
  createdAt?: string;
  updatedAt?: string;
  metadata?: Record<string, unknown>;
  assets?: ProjectAsset[];
  tabularImportWarnings?: string[];
  id: string;
  name: string;
  sourceFileName?: string;
  folders: ProjectFolder[];
  activeFolderId: string;
  workbooks: Workbook[];
  graphs: GraphPage[];
  matrices: MatrixBook[];
  notes: NoteWindow[];
  openTabs: OpenTabItem[];
  activeWindowId: string;
  splitSecondaryWindowId: string | null; // Side-by-side Workbook + Graph split view!
  opjuDiagnostics?: OpjuDiagnostics;
}

export type CanvasToolId =
  | 'pointer'
  | 'data_reader'
  | 'screen_reader'
  | 'zoom_box'
  | 'mask_brush'
  | 'add_text'
  | 'add_arrow'
  | 'add_vline'
  | 'add_hline';

export type InspectorSelection =
  | { kind: 'page' }
  | { kind: 'layer'; layerId: string }
  | { kind: 'axis'; layerId: string; axisKey: 'xAxis' | 'yAxis' | 'y2Axis' }
  | { kind: 'curve'; layerId: string; curveId: string }
  | { kind: 'legend'; layerId: string }
  | { kind: 'annotation'; layerId: string; annotationId: string }
  | { kind: 'column'; workbookId: string; sheetId: string; columnId: string };
