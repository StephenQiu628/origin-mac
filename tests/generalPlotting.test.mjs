import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { rolldown } from 'rolldown';
import { categoryLabels, collectCurvePoints, rescalePlotLayer, paddedPlotRange, errorBarSegments } from '../src/core/plotData.ts';
import { createAxisTransform } from '../src/core/graphGeometry.ts';
import { validateOriginProject } from '../src/core/projectValidation.ts';
import { applyJournalPresetToGraph, parseOriginRichText } from '../src/core/palettesAndPresets.ts';
import { wrapFitText } from '../src/core/fitTableLayout.ts';

// Compile the actual TSX components in memory. No browser, screenshot fixture or private data is required.
const entry = 'virtual:general-plot-test';
const bundle = await rolldown({ input: entry, platform: 'node', plugins: [{
  name: 'test-entry-and-external-dependencies',
  resolveId(id) {
    if (id === entry) return '\0' + entry;
    if (!id.startsWith('.') && !id.startsWith('/') && !id.startsWith('\0')) return { id: import.meta.resolve(id), external: true };
  },
  load(id) {
    if (id === '\0' + entry) return [
      `export { ScientificGraphCanvas } from ${JSON.stringify(new URL('../src/components/ScientificGraphCanvas.tsx', import.meta.url).pathname)};`,
      `export { PlotPreviewModal } from ${JSON.stringify(new URL('../src/components/PlotPreviewModal.tsx', import.meta.url).pathname)};`,
    ].join('\n');
  },
}] });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
const { ScientificGraphCanvas, PlotPreviewModal } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'));
await bundle.close();

const column = (id, designation, values, maskedRows = []) => ({ id, shortName: id, longName: id, units: '', comments: '', parameters: [], formula: '', designation, values, maskedRows });
const workbook = columns => ({ id: 'book', name: 'Synthetic', longName: '', folderId: 'folder', activeSheetId: 'sheet', sheets: [{ id: 'sheet', name: 'Data', columns }] });
const axis = (overrides = {}) => ({ title: '', scale: 'linear', min: 0, max: 10, autoRange: false, minorTicks: 0, showLine: true, showOppositeLine: false, tickDir: 'in', oppositeTickDir: 'none', showLabels: true, showMajorGrid: false, showMinorGrid: false, lineWidth: 1, color: '#111', tickFormat: 'auto', ...overrides });
const curve = (overrides = {}) => ({ id: 'curve', name: 'Synthetic', workbookId: 'book', sheetId: 'sheet', xColId: 'X', yColId: 'Y', plotType: 'line', visible: true, color: '#345678', lineStyle: 'solid', lineWidth: 1, connectMode: 'straight', symbolShape: 'none', symbolHollow: false, symbolSize: 4, symbolSkip: 1, fillArea: false, fillOpacity: .5, yOffset: 0, errorBarCapWidth: 6, errorBarLineWidth: 1, ...overrides });
const layer = (curves, overrides = {}) => ({ id: 'layer', name: 'Layer', bounds: { left: 0, top: 0, width: 100, height: 100 }, xAxis: axis(), yAxis: axis(), curves, legend: { visible: false, xPct: 50, yPct: 5, framed: false, shadow: false, backgroundColor: '#fff', fontSize: 12, columns: 1 }, annotations: [], ...overrides });
const graph = ly => ({ id: 'graph', name: 'Synthetic', longName: '', folderId: 'folder', journalPreset: 'origin_classic', fontFamily: 'sans', baseFontSize: 12, widthPx: 500, heightPx: 400, dpi: 96, backgroundColor: '#fff', activeLayerId: 'layer', layers: [ly] });
const project = book => ({ id: 'project', name: 'Synthetic', folders: [{ id: 'folder', name: 'Root', parentId: null, expanded: true }], activeFolderId: 'folder', workbooks: [book], graphs: [], matrices: [], notes: [], openTabs: [], activeWindowId: book.id, splitSecondaryWindowId: null });
const draw = (ly, book) => renderToStaticMarkup(createElement(ScientificGraphCanvas, { graph: graph(ly), workbooks: [book], matrices: [], selection: { kind: 'page' }, onSelect() {}, onUpdateGraph() {}, compactPreview: true }));
const tags = (svg, name) => [...svg.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'g'))].map(m => m[0]);
const attr = (tag, key) => tag.match(new RegExp(`(?:^|\\s)${key}="([^"]*)"`))?.[1];
const dataPath = (svg, id = 'curve') => attr(tags(svg, 'path').find(tag => attr(tag, 'data-plot-line') === id) ?? '', 'd') ?? '';
const near = (actual, expected, tolerance = 1e-8) => assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);

test('mixed, missing and masked rows retain explicit arbitrary X pairing and independent error masks', () => {
  const book = workbook([column('unused', 'X', [999]), column('T', 'None', [3, null, 'note', 1, 0, 2]),
    column('Y', 'Y', [30, 20, 999, 10, 5, 20], [5]), column('E', 'yEr', [3, 2, 1, 1, -5, 7], [3])]);
  const cv = curve({ xColId: 'T', yErrColId: 'E' });
  const points = collectCurvePoints(cv, [book], 'linear', 'linear');
  assert.deepEqual(points.map(p => [p.rowIdx, p.x, p.y, p.masked, p.yErr]), [[0, 3, 30, false, 3], [3, 1, 10, false, undefined], [4, 0, 5, false, undefined], [5, 2, 20, true, 7]]);
  assert.equal(categoryLabels(book.sheets[0].columns[1], 'linear'), null);
  assert.deepEqual(collectCurvePoints({ ...cv, sheetId: 'missing' }, [book], 'linear', 'linear'), []);
  const visibleLog = collectCurvePoints(cv, [book], 'log10', 'linear').filter(p => !p.masked);
  assert.deepEqual(visibleLog.map(p => p.rowIdx), [0, 3]);
});

test('rescale separates left/right Y and includes offsets, errors and bar baselines but excludes masked outliers', () => {
  const book = workbook([column('X', 'X', [0, 1, 2, 999]), column('Y', 'Y', [10, 20, 30, 1e9], [3]),
    column('R', 'Y', [100, 200, 300, null]), column('EL', 'yEr', [1, 2, 4, 0]), column('ER', 'yEr', [10, 20, 40, 0])]);
  const ly = rescalePlotLayer(layer([curve({ plotType: 'column', yErrColId: 'EL' }), curve({ id: 'right', yColId: 'R', yErrColId: 'ER', useRightY: true, yOffset: 50 })], { y2Axis: axis({ reversed: true }) }), [book]);
  assert.ok(ly.xAxis.max < 3 && ly.xAxis.min <= -.5);
  assert.ok(ly.yAxis.min < 0 && ly.yAxis.max >= 34 && ly.yAxis.max < 40);
  assert.ok(ly.y2Axis.min <= 140 && ly.y2Axis.max >= 390 && ly.y2Axis.max < 420);
  assert.equal(ly.y2Axis.reversed, true);
  const badRight = curve({ useRightY: true });
  assert.deepEqual(rescalePlotLayer(layer([badRight]), [book]).yAxis, axis(), 'orphan right-axis reference is not remapped to left');
});

test('a dual-axis graph with no positive data on one log axis retains a legal empty viewport', () => {
  const book = workbook([column('X', 'X', [1, 2]), column('Y', 'Y', [-1, 0]), column('R', 'Y', [100, 200])]);
  for (const emptyRight of [false, true]) {
    const invalidLog = axis({ scale: 'log10', min: 0, max: 1 });
    const ly = rescalePlotLayer(layer([
      curve({ useRightY: emptyRight }), curve({ id: 'positive', yColId: 'R', useRightY: !emptyRight }),
    ], { yAxis: emptyRight ? axis() : invalidLog, y2Axis: emptyRight ? invalidLog : axis() }), [book]);
    const emptyAxis = emptyRight ? ly.y2Axis : ly.yAxis;
    assert.ok(emptyAxis.min > 0 && emptyAxis.max > emptyAxis.min);
    assert.doesNotThrow(() => validateOriginProject(JSON.parse(JSON.stringify({ ...project(book), graphs: [graph(ly)] }))), 'saved project must reopen after JSON roundtrip');
    assert.ok(!/NaN|Infinity/.test(draw(ly, book)));
    assert.equal(collectCurvePoints(curve(), [book], 'linear', 'log10').length, 0, 'a valid empty viewport must not invent data');
  }
});

test('binary64 preview bounds do not collapse at large baselines, tiny values or extremes', () => {
  for (const [min, max, scale] of [[1e8, 1e8 + 1, 'linear'], [1e-300, 2e-300, 'linear'], [1e-300, 2e-300, 'log10'], [1e300, 1e300, 'linear'], [-1e308, 1e308, 'linear'], [Number.MIN_VALUE, Number.MIN_VALUE, 'log10']]) {
    const bounds = paddedPlotRange(min, max, scale);
    assert.ok(bounds && Number.isFinite(bounds.min) && Number.isFinite(bounds.max) && bounds.min < bounds.max);
    assert.ok(bounds.min <= min && bounds.max >= max);
    if (scale !== 'linear') assert.ok(bounds.min > 0);
  }
  const book = workbook([column('X', 'X', [1e8, 1e8 + .5, 1e8 + 1]), column('Y', 'Y', [2e8, 2e8 + 1, 2e8 + 2])]);
  const svg = renderToStaticMarkup(createElement(PlotPreviewModal, { project: project(book), onCancel() {}, onConfirm() {} }));
  const path = tags(svg, 'path').find(tag => attr(tag, 'data-plot-line'));
  assert.ok(path, 'real preview must render a non-degenerate curve');
  assert.ok(!/NaN|Infinity/.test(path));
  const xs = [...attr(path, 'd').matchAll(/[ML] ([\d.-]+)/g)].map(match => Number(match[1]));
  assert.equal(xs.length, 3); assert.ok(xs[2] - xs[0] > 100);
  const narrow = draw(layer([curve()], { xAxis: axis({ scale: 'log10', min: 1e8, max: 1e8 + .001 }) }), book);
  const labels = [...narrow.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map(match => match[1]);
  assert.ok(labels.some(label => label.includes('1.00000000000')), 'narrow log ticks must not all be rounded to 10^8');
});

test('preview recovers current-sheet selection and never samples away ordinary scatter rows', () => {
  const xs = Array.from({ length: 61 }, (_, i) => i / 10);
  const book = workbook([column('X', 'X', xs), column('Y', 'Y', xs.map(x => x * x)), column('E', 'yEr', xs.map(() => .1))]);
  const svg = renderToStaticMarkup(createElement(PlotPreviewModal, {
    project: project(book), initialSelectedYColIds: ['old-sheet-column'], initialPlotType: 'scatter', onCancel() {}, onConfirm() {},
  }));
  assert.ok(!svg.includes('当前选列没有可绘制的 X/Y 数据对'));
  const circles = tags(svg, 'circle').filter(tag => attr(tag, 'r') && Number(attr(tag, 'r')) > 1 && attr(tag, 'stroke') !== 'currentColor');
  assert.ok(circles.length >= 61, `all 61 scatter rows must be rendered, got ${circles.length}`);
});

test('rendered line preserves gaps and actual X coordinates; scatter draws every usable sample', () => {
  const book = workbook([column('X', 'X', [0, 1, 'text', 3, 4, 5]), column('Y', 'Y', [1, 2, 100, 4, null, 6])]);
  const ly = layer([curve()], { xAxis: axis({ max: 5 }), yAxis: axis({ max: 10 }) });
  const path = dataPath(draw(ly, book));
  assert.equal((path.match(/M /g) ?? []).length, 3);
  const coordinates = [...path.matchAll(/[ML] ([\d.-]+) ([\d.-]+)/g)].map(match => [Number(match[1]), Number(match[2])]);
  assert.deepEqual(coordinates, [[0, 360], [100, 320], [300, 240], [500, 160]], 'only original numeric X/Y row pairs may appear');
  const svg = draw({ ...ly, curves: [curve({ plotType: 'scatter', symbolShape: 'circle' })] }, book);
  assert.equal(tags(svg, 'circle').filter(tag => attr(tag, 'stroke') === '#345678').length, 4);
  assert.equal(dataPath(svg), '');
});

test('actual grouped bars respect 0.001 X spacing, zero baseline and separate per-Y errors', () => {
  const book = workbook([column('X', 'X', [.001, .002, .003]), column('Y', 'Y', [2, 3, 4]), column('Z', 'Y', [-1, -2, -3]), column('EY', 'yEr', [.2, .3, .4]), column('EZ', 'yEr', [.1, .2, .3])]);
  const ly = layer([curve({ plotType: 'column', yErrColId: 'EY' }), curve({ id: 'second', yColId: 'Z', plotType: 'column', yErrColId: 'EZ' })], { xAxis: axis({ min: 0, max: .004 }), yAxis: axis({ min: -5, max: 5 }) });
  const svg = draw(ly, book);
  const bars = tags(svg, 'rect').filter(tag => attr(tag, 'data-plot-bar'));
  assert.equal(bars.length, 6);
  for (const bar of bars) near(Number(attr(bar, 'width')), 125 * .68 / 2 * .88);
  const positive = bars.filter(tag => attr(tag, 'data-plot-bar') === 'curve');
  const negative = bars.filter(tag => attr(tag, 'data-plot-bar') === 'second');
  positive.forEach(bar => near(Number(attr(bar, 'y')) + Number(attr(bar, 'height')), 200));
  negative.forEach(bar => near(Number(attr(bar, 'y')), 200));
  assert.equal((svg.match(/data-error-axis="y"/g) ?? []).length, 6);
});

test('pure text categories draw labeled bars and retain empty row slots; log categories remain unsupported', () => {
  const book = workbook([column('X', 'X', ['Control', null, 'Treatment']), column('Y', 'Y', [2, 999, 4])]);
  const ly = layer([curve({ plotType: 'column' })], { xAxis: axis({ min: -.5, max: 2.5 }), yAxis: axis({ max: 5 }) });
  const svg = draw(ly, book);
  assert.ok(svg.includes('Control') && svg.includes('Treatment'));
  const bars = tags(svg, 'rect').filter(tag => attr(tag, 'data-plot-bar'));
  assert.equal(bars.length, 2);
  const centers = bars.map(bar => Number(attr(bar, 'x')) + Number(attr(bar, 'width')) / 2);
  near(centers[0], 500 / 6); near(centers[1], 500 * 5 / 6);
  assert.deepEqual(collectCurvePoints(curve(), [book], 'log10', 'linear'), []);
});

test('right-axis/reversed/log rendering and additive stacked offsets use their own numerical geometry', () => {
  const book = workbook([column('X', 'X', [1, 10, 100]), column('Y', 'Y', [1, 2, 3]), column('R', 'Y', [10, 100, 1000])]);
  const ly = layer([curve({ plotType: 'stacked_offset', yOffset: 2 }), curve({ id: 'right', yColId: 'R', useRightY: true })], {
    bounds: { left: 0, top: 0, width: 80, height: 100 },
    xAxis: axis({ scale: 'log10', min: 1, max: 100, reversed: true }), yAxis: axis({ min: 0, max: 10 }),
    y2Axis: axis({ scale: 'log10', min: 10, max: 1000 }),
  });
  const svg = draw(ly, book);
  assert.equal(dataPath(svg), 'M 400.00 280.00 L 200.00 240.00 L 0.00 200.00');
  assert.equal(dataPath(svg, 'right'), 'M 400.00 400.00 L 200.00 200.00 L 0.00 0.00');
});

test('spectra leave room for wide Y labels and keep fitted lines visible under dense markers', () => {
  const book = workbook([column('X', 'X', [1, 2, 3]), column('Y', 'Y', [200000, 500000, 300000])]);
  const ly = layer([curve(), curve({ id: 'points', plotType: 'scatter', symbolShape: 'circle', symbolOpacity: .4 })], {
    bounds: { left: 14, top: 9, width: 76, height: 76 },
    yAxis: axis({ title: 'Intensity (a.u.)', min: -50000, max: 700000, majorStep: 100000 })
  });
  const svg = draw(ly, book);
  const texts = [...svg.matchAll(/<text\b[^>]*>[\s\S]*?<\/text>/g)].map(m => m[0]);
  const title = texts.find(t => attr(t, 'data-axis-part') === 'y-title');
  const labels = texts.filter(t => attr(t, 'data-axis-part') === 'y-label');
  const titleX = Number(attr(title, 'x')), size = Number(attr(title, 'font-size'));
  assert.ok(titleX > size && labels.length >= 5);
  for (const label of labels) {
    const width = label.replace(/<[^>]+>/g, '').length * Number(attr(label, 'font-size')) * .6;
    assert.ok(Number(attr(label, 'x')) - width > titleX + size / 2);
  }
  assert.ok(dataPath(svg));
  const points = svg.match(/<g opacity="0.4">([\s\S]*?)<\/g>/);
  assert.equal(tags(points[1], 'circle').length, 3);
});

test('Origin and ACS SVG layouts keep complete right-axis labels and title inside the page and outside the data frame', () => {
  const book = workbook([column('X', 'X', [0, 5, 10]), column('Y', 'Y', [0, 5, 10])]);
  for (const preset of ['origin_classic', 'acs']) for (const narrowRange of [false, true]) {
    const ly = layer([curve(), curve({ id: 'right', useRightY: true })], {
      bounds: { left: 13, top: 8, width: 82, height: 78 },
      y2Axis: axis({ title: 'Y (右)', ...(narrowRange ? { min: 1e8, max: 1e8 + .001 } : {}) }),
      backgroundColor: 'transparent',
    });
    const page = applyJournalPresetToGraph(graph(ly), preset);
    const svg = renderToStaticMarkup(createElement(ScientificGraphCanvas, { graph: page, workbooks: [book], matrices: [], selection: { kind: 'page' }, onSelect() {}, onUpdateGraph() {}, compactPreview: true }));
    const textElements = [...svg.matchAll(/<text\b[^>]*>[\s\S]*?<\/text>/g)].map(match => match[0]);
    const title = textElements.find(tag => attr(tag, 'data-axis-part') === 'y2-title');
    const labels = textElements.filter(tag => attr(tag, 'data-axis-part') === 'y2-label');
    assert.ok(title?.includes('Y (右)'));
    assert.ok(labels.length >= 3, 'right-axis ticks must remain present');
    const titleX = Number(attr(title, 'x')), titleSize = Number(attr(title, 'font-size'));
    assert.ok(titleX + titleSize / 2 < page.widthPx - 5, 'rotated title needs glyph space inside the SVG boundary');
    const frame = svg.match(/<clipPath id="layer_clip_layer"><rect[^>]*>/)?.[0];
    assert.ok(frame);
    const right = Number(attr(frame, 'x')) + Number(attr(frame, 'width'));
    assert.ok(Number(attr(frame, 'width')) > page.widthPx * .55, 'ordinary labels must retain a useful data frame');
    for (const label of labels) {
      const start = Number(attr(label, 'x')), fontSize = Number(attr(label, 'font-size'));
      const text = label.replace(/<[^>]+>/g, '').replace(/&#x200b;|&#8203;/g, '');
      // Independent conservative digit advance: the full label has room before the title's ascent box.
      const labelRight = start + text.length * fontSize * .6;
      assert.ok(start > right && labelRight < titleX - titleSize * .8, `${preset} overlapping label ${text}`);
    }
    assert.ok(!tags(svg, 'rect').some(tag => attr(tag, 'fill') === 'transparent'), 'SVG layer transparency must use the SVG 1.1 none paint');
    assert.ok(tags(svg, 'rect').some(tag => attr(tag, 'fill') === 'none'));
    assert.ok(tags(svg, 'rect').some(tag => attr(tag, 'fill') === '#fff'), 'white page background remains present');
  }
});

test('error bars honor error-only masks and preserve positive log arms instead of dropping the entire interval', () => {
  const book = workbook([column('X', 'X', [1, 2, 3]), column('Y', 'Y', [1, 2, 3]), column('EY', 'yEr', [2, 2, Infinity], [1]), column('EX', 'xEr', [.2, -.3, .4])]);
  const ly = layer([curve({ yErrColId: 'EY', xErrColId: 'EX', plotType: 'scatter', symbolShape: 'circle' })], { xAxis: axis({ min: 0, max: 4 }), yAxis: axis({ scale: 'log10', min: .1, max: 10 }) });
  const svg = draw(ly, book);
  assert.equal((svg.match(/data-error-axis="y"/g) ?? []).length, 1);
  assert.equal((svg.match(/data-error-axis="x"/g) ?? []).length, 2);
  assert.equal(tags(svg, 'circle').filter(tag => attr(tag, 'stroke') === '#345678').length, 3);
  assert.ok(!/NaN|Infinity/.test(svg));
  const a = axis({ min: 0, max: 10, axisBreak: { enabled: true, from: 3, to: 7, positionPct: 50 } });
  const intervals = errorBarSegments(a, createAxisTransform(a, 0, 100), 5, 4);
  assert.equal(intervals.length, 2);
  assert.deepEqual(intervals.map(part => [part.capStart, part.capEnd]), [[true, false], [false, true]]);
});

test('fit-table SVG wraps long labels, formulas and values without losing text or crossing cell boundaries', () => {
  const rows = [
    { label: 'Residual variance (unweighted)', value: '1.479e-30' },
    { label: 'Equation', value: 'y = baseline + amplitudeOne * exp(-(x-centerOne)/tauOne) + amplitudeTwo * exp(-(x-centerTwo)/tauTwo)' },
    { label: 'a', value: '1.234567890123456789012345678901234567890123456789012345678901234567890 ± 2.000000000000000000000001e-12' },
    { label: 'Status', value: 'converged' },
  ];
  const annotation = { id: 'fit', type: 'fit_table', xPct: 88, yPct: 80,
    fitTableTitle: 'Curve Fit (Linear with a deliberately long report title)', fitTableRows: rows };
  const book = workbook([column('X', 'X', [0, 1]), column('Y', 'Y', [1, 3])]);
  const svg = draw(layer([curve()], { annotations: [annotation] }), book);
  const cells = [...svg.matchAll(/<g data-fit-cell="(label|value)">([\s\S]*?)<\/g>/g)].map(match => ({ role: match[1], html: match[2] }));
  const rowTags = tags(svg, 'g').filter(tag => attr(tag, 'data-fit-row') !== undefined);
  const divider = tags(svg, 'line').find(tag => attr(tag, 'data-fit-table-divider'));
  const box = tags(svg, 'rect').find(tag => attr(tag, 'data-fit-table-box'));
  const tableWidth = Number(attr(box, 'width')), tableHeight = Number(attr(box, 'height')), columnSplit = Number(attr(divider, 'x1'));
  const plain = text => text.replace(/<[^>]*>/g, '').replace(/&#x200b;|&#8203;|\u200b/g, '').replace(/&amp;/g, '&');
  assert.equal(cells.length, rows.length * 2);
  cells.forEach((cell, index) => {
    const rowIndex = Math.floor(index / 2), expected = rows[rowIndex][cell.role];
    const lines = [...cell.html.matchAll(/<text\b[^>]*>[\s\S]*?<\/text>/g)].map(match => match[0]);
    assert.equal(lines.map(plain).join(''), expected, `${cell.role} must retain every character`);
    if ((rowIndex === 0 && cell.role === 'label') || (rowIndex === 1 && cell.role === 'value') || (rowIndex === 2 && cell.role === 'value')) assert.ok(lines.length >= 2);
    const top = Number(attr(rowTags[rowIndex], 'data-row-top')), bottom = top + Number(attr(rowTags[rowIndex], 'data-row-height'));
    for (const line of lines) {
      const x = Number(attr(line, 'x')), baseline = Number(attr(line, 'y')), font = Number(attr(line, 'font-size'));
      const estimatedWidth = Array.from(plain(line)).reduce((sum, char) => sum + (/[MWmw@%]/.test(char) ? .9 : /[ilI1.,:;!'| ]/.test(char) ? .35 : .6) * font, 0);
      assert.ok(x + estimatedWidth < (cell.role === 'label' ? columnSplit : tableWidth) - 2);
      assert.ok(baseline - font >= top && baseline + font * .4 < bottom);
    }
  });
  const group = tags(svg, 'g').find(tag => attr(tag, 'data-fit-table') === 'fit');
  const transform = attr(group, 'transform').match(/translate\(([^,]+), ([^)]+)\) scale\(([^)]+)\)/).slice(1).map(Number);
  assert.ok(transform[0] >= 0 && transform[0] + tableWidth * transform[2] <= 500);
  assert.ok(transform[1] >= 0 && transform[1] + tableHeight * transform[2] <= 400);
  assert.equal(attr(group, 'style'), 'cursor:grab');
  assert.ok(svg.includes('Curve Fit') && !svg.includes('Nonlinear Curve Fit'));
});

test('wrapping retains scientific rich-text modes and Unicode characters in long unbroken content', () => {
  const input = 'T_{2}^{-1} = \\g(a) + 短链与长链 repeated123456789012345678901234567890';
  const lines = wrapFitText(input, 70, 10);
  assert.ok(lines.length > 2 && lines.every(line => line.width <= 70));
  assert.equal(lines.flatMap(line => line.spans).map(span => span.text).join(''), parseOriginRichText(input).map(span => span.text).join(''));
  assert.ok(lines.some(line => line.spans.some(span => span.mode === 'sub')));
  assert.ok(lines.some(line => line.spans.some(span => span.mode === 'sup')));
});
