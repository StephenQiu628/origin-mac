import type { OpjuCurveSource, SymbolShape } from '../types/origin';

// File-layout facts, independently implemented: the 515/519-byte curve records'
// fields at 21/23/25/76/302/306/362 are documented by the public paired-format
// study at github.com/pquarterman17/quantized/.../curve_style_color.py.
// Plot IDs and symbol IDs: docs.originlab.com/labtalk/ref/plot-type-ids/ and
// docs.originlab.com/labtalk/ref/options_for_symbols/. No source code is copied.
const palette = ['000000', 'ff0000', '00ff00', '0000ff', '00ffff', 'ff00ff',
  'ffff00', '808000', '000080', '800080', '800000', '008000', '008080',
  '0000a0', 'ff8000', '8000ff', 'ff0080', 'ffffff', 'c0c0c0', '808080',
  'ffff80', '80ffff', 'ff80ff', '404040'];

export function decodeOriginColor(raw: number): string | undefined {
  if (!Number.isInteger(raw) || raw < 0 || raw > 0xffffffff) return undefined;
  if (raw < palette.length) return `#${palette[raw]}`;
  if (Math.floor(raw / 0x1000000) !== 1) return undefined;
  return '#' + [raw & 255, (raw >>> 8) & 255, (raw >>> 16) & 255]
    .map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function decodeOpjuCurveStyle(header: Uint8Array, offset: number, length: number): OpjuCurveSource | null {
  if ((header.length !== 519 && header.length !== 515) || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1) return null;
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const plotTypeCode = header[76], symbolCode = header[23];
  const plotType = ({ 200: 'line', 201: 'scatter', 202: 'line_symbol', 203: 'column', 204: 'area' } as const)[
    plotTypeCode as 200 | 201 | 202 | 203 | 204
  ];
  const shape = ({ 0: 'none', 1: 'square', 2: 'circle', 3: 'triangle_up', 4: 'triangle_down',
    5: 'diamond', 7: 'cross', 8: 'star' } as Record<number, SymbolShape>)[symbolCode];
  const lineWidth500 = view.getUint16(21, true), symbolSize500 = view.getUint16(25, true);
  const fillColorRaw = view.getUint32(302, true), symbolColorRaw = view.getUint32(306, true), lineColorRaw = view.getUint32(362, true);
  const colorsAligned = header[310] === 255 || symbolCode > 0 && [0xfffffff7, 0xfffffffc].includes(fillColorRaw);
  const lineColor = colorsAligned ? decodeOriginColor(lineColorRaw) : undefined;
  const symbolColor = colorsAligned ? decodeOriginColor(symbolColorRaw) : undefined;
  // The original record remains authoritative. Auto/increment colors are not
  // silently resolved from the application's palette or a neighbouring plot.
  // The current graph model has one shared color. Different line/symbol colors
  // cannot be called recovered by silently choosing one of them.
  // 0x12e is symbol fill, not area/bar fill (0xc2 in legacy records).
  // Keep filled-plot colors unresolved until validated against real OPJU fixtures.
  const color =
    plotType === 'line'
      ? lineColor
      : plotType === 'column' || plotType === 'area'
      ? undefined
      : plotType === 'line_symbol' && lineColor !== symbolColor
      ? undefined
      : symbolColor;
  const recovered: OpjuCurveSource['recovered'] = {
    ...(plotType ? { plotType } : {}), ...(shape ? { symbolShape: shape } : {}), ...(color ? { color } : {}),
    ...(lineWidth500 > 0 && lineWidth500 <= 50000 ? { lineWidthPt: lineWidth500 / 500 } : {}),
    ...(symbolSize500 > 0 && symbolSize500 <= 50000 ? { symbolSizePt: symbolSize500 / 500 } : {}),
  };
  return { offset, length, plotTypeCode, symbolCode, lineWidth500, symbolSize500,
    fillColorRaw, symbolColorRaw, lineColorRaw, colorControl: header[310],
    recovered, unresolvedFields: ['lineStyle', 'connectMode', 'symbolInterior', 'symbolFillColor', 'symbolEdgeWidth',
      ...(!plotType ? ['plotType'] : []), ...(!shape ? ['symbolShape'] : []), ...(!color ? ['color'] : []),
      ...(recovered.lineWidthPt === undefined ? ['lineWidth'] : []), ...(recovered.symbolSizePt === undefined ? ['symbolSize'] : [])] };
}
