import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CURATED_PUBLICATION_PALETTES,
  DEFAULT_NATURE_STYLE_OPTIONS,
  NATURE_CHART_PRESETS,
  applyNaturePresetToGraph,
  beautifyGraphAsNature,
  buildNatureExampleBundles,
} from '../src/core/natureStylePresets.ts';
import {
  COLOR_PALETTES,
  applyJournalPresetToGraph,
  applyPaletteToGraph,
} from '../src/core/palettesAndPresets.ts';

test('buildNatureExampleBundles builds all 6 live chart examples with valid workbook bindings', () => {
  const bundles = buildNatureExampleBundles(DEFAULT_NATURE_STYLE_OPTIONS);
  assert.equal(bundles.length, NATURE_CHART_PRESETS.length);
  assert.equal(bundles.length, 6);

  for (const b of bundles) {
    assert.equal(b.graph.journalPreset, 'nature');
    assert.equal(b.graph.widthPx, 640);
    assert.equal(b.graph.heightPx, 460);
    const layer = b.graph.layers[0];
    assert.ok(layer.curves.length >= 2);
    const sheet = b.workbook.sheets[0];
    for (const cv of layer.curves) {
      assert.equal(cv.workbookId, b.workbook.id);
      assert.ok(sheet.columns.some((c) => c.id === cv.xColId));
      assert.ok(sheet.columns.some((c) => c.id === cv.yColId));
    }
  }
});

test('all curated publication palettes are defined with at least 6 valid hex colors', () => {
  assert.ok(CURATED_PUBLICATION_PALETTES.length >= 12);
  for (const pid of CURATED_PUBLICATION_PALETTES) {
    const pal = COLOR_PALETTES[pid];
    assert.ok(pal, `missing palette ${pid}`);
    assert.ok(pal.colors.length >= 6);
    for (const hex of pal.colors) {
      assert.match(hex, /^#[0-9A-Fa-f]{6}$/);
    }
  }
});

test('applyNaturePresetToGraph harmonizes oversized OPJU symbols, y2Axis, legend, and respects preserveColors', () => {
  const bundles = buildNatureExampleBundles({
    ...DEFAULT_NATURE_STYLE_OPTIONS,
    frameStyle: 'closed_box',
    barOutline: 'none',
    legendFramed: true,
    palette: 'nature_materials',
  });
  const doubleY = bundles.find((b) => b.preset.id === 'nature_double_y')!;
  const rawMigrated = structuredClone(doubleY.graph);
  rawMigrated.layers[0].curves[0].symbolSize = 12; // oversized OPJU radius
  rawMigrated.layers[0].curves[0].color = '#123456';
  rawMigrated.layers[0].y2Axis!.lineWidth = 2.4;
  rawMigrated.layers[0].legend.framed = true;

  const styled = applyNaturePresetToGraph(
    rawMigrated,
    'nature_double_y',
    DEFAULT_NATURE_STYLE_OPTIONS,
    true
  );

  const ly = styled.layers[0];
  assert.equal(ly.curves[0].symbolSize, 3.6);
  assert.equal(ly.curves[0].color, '#123456');
  assert.equal(ly.y2Axis?.lineWidth, 1.2);
  assert.equal(ly.legend.framed, false);
  assert.equal(ly.legend.backgroundColor, 'transparent');
});

test('beautifyGraphAsNature preserves mixed curve plotTypes while normalizing Nature typography and dimensions', () => {
  const hist = buildNatureExampleBundles(DEFAULT_NATURE_STYLE_OPTIONS).find(
    (b) => b.preset.id === 'nature_histogram'
  )!;
  const mixed = structuredClone(hist.graph);
  mixed.journalPreset = 'origin_classic';
  mixed.layers[0].curves[0].lineWidth = 2.4; // column curve
  mixed.layers[0].curves[1].lineWidth = 3.0; // line curve
  mixed.layers[0].legend.framed = true;

  const beautified = beautifyGraphAsNature(mixed, {
    ...DEFAULT_NATURE_STYLE_OPTIONS,
    palette: 'nature_morandi',
  });

  assert.equal(beautified.journalPreset, 'nature');
  assert.equal(beautified.layers[0].curves[0].plotType, 'column');
  assert.equal(beautified.layers[0].curves[1].plotType, 'line');
  assert.equal(beautified.layers[0].curves[0].lineWidth, 0.85);
  assert.equal(beautified.layers[0].curves[0].color, COLOR_PALETTES.nature_morandi.colors[0]);
  assert.equal(beautified.layers[0].legend.framed, false);
});

test('applyPaletteToGraph switches palette cleanly and keeps double-Y axis colors matched', () => {
  const doubleY = buildNatureExampleBundles(DEFAULT_NATURE_STYLE_OPTIONS).find(
    (b) => b.preset.id === 'nature_double_y'
  )!;
  const recolored = applyPaletteToGraph(doubleY.graph, 'lancet_pub');
  const ly = recolored.layers[0];
  assert.equal(ly.yAxis.color, COLOR_PALETTES.lancet_pub.colors[0]);
  assert.equal(ly.y2Axis?.color, COLOR_PALETTES.lancet_pub.colors[3]);
  assert.equal(ly.curves[0].color, COLOR_PALETTES.lancet_pub.colors[0]);
  assert.equal(ly.curves[1].color, COLOR_PALETTES.lancet_pub.colors[3]);
});

test('applyJournalPresetToGraph updates y2Axis, legend, and column outline cleanly for Nature preset', () => {
  const colBundle = buildNatureExampleBundles(DEFAULT_NATURE_STYLE_OPTIONS).find(
    (b) => b.preset.id === 'nature_grouped_column'
  )!;
  const dirty = structuredClone(colBundle.graph);
  dirty.layers[0].curves[0].lineWidth = 2.5;
  dirty.layers[0].legend.framed = true;

  const updated = applyJournalPresetToGraph(dirty, 'nature');
  assert.equal(updated.layers[0].curves[0].lineWidth, 0.85);
  assert.equal(updated.layers[0].legend.framed, false);
  assert.equal(updated.layers[0].legend.fontSize, 10.5);
});
