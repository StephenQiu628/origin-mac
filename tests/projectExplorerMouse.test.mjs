import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { transformWithOxc } from 'vite';

// Compile the real component and exercise its emitted event handlers. This is
// event-logic coverage; native WKWebView input still needs a real application test.
const source = readFileSync(new URL('../src/components/ProjectExplorerSidebar.tsx', import.meta.url), 'utf8');
const { code } = await transformWithOxc(source, 'ProjectExplorerSidebar.tsx', { jsx: { runtime: 'automatic' } });
const iconNames = source.match(/import\s*\{([^}]+)\}\s*from 'lucide-react'/)[1].split(',').map((name) => name.trim()).filter(Boolean);
const componentFactory = new Function(
  'React', 'useCallback', 'useEffect', 'useRef', 'useState', '_jsx', '_jsxs', 'window', 'document', ...iconNames,
  `${code.replace(/^import .*;\s*$/gm, '').replace('export const ProjectExplorerSidebar', 'const ProjectExplorerSidebar')}
return ProjectExplorerSidebar;`,
);

function harness(kind = 'workbook') {
  const states = [];
  const listeners = new Map();
  const cleanups = [];
  const calls = [];
  let hitFolder = 'target';
  const windowMock = {
    addEventListener: (name, fn, capture = false) => listeners.set(name, { fn, capture }),
    removeEventListener: (name, fn, capture = false) => {
      const listener = listeners.get(name);
      if (listener?.fn === fn && listener.capture === capture) listeners.delete(name);
    },
  };
  const documentMock = {
    elementFromPoint: () => hitFolder === null ? null : { closest: () => ({ dataset: { folderId: hitFolder } }) },
  };
  const jsx = (type, props) => ({ type, props });
  const component = componentFactory(
    {}, (fn) => fn, (fn) => cleanups.push(fn()), (value) => ({ current: value }),
    (value) => {
      const index = states.push(value) - 1;
      return [value, (next) => { states[index] = typeof next === 'function' ? next(states[index]) : next; }];
    }, jsx, jsx, windowMock, documentMock, ...iconNames.map((name) => name),
  );
  const noop = () => {};
  const item = { id: 'item', folderId: 'root', name: 'Item' };
  const tree = component({
    project: {
      folders: [{ id: 'root', parentId: null, name: 'Root', expanded: true }],
      workbooks: kind === 'workbook' ? [{ ...item, sheets: [] }] : [],
      graphs: kind === 'graph' ? [{ ...item, layers: [] }] : [],
      matrices: kind === 'matrix' ? [{ ...item, rows: 2, cols: 3 }] : [],
      notes: kind === 'note' ? [item] : [], activeWindowId: 'item', activeFolderId: 'root',
    },
    onSelectWindow: (...args) => calls.push(['select', ...args]),
    onMoveItemToFolder: (...args) => {
      assert.equal(states[3], null, 'clear folder highlight before the callback can unmount the row');
      assert.equal(states[4], null, 'clear dragging before the callback can unmount the row');
      calls.push(['move', ...args]);
    },
    onSelectFolder: noop, onToggleFolder: noop, onCreateFolder: noop,
    onRenameFolder: noop, onDeleteFolder: noop, onDeleteWindow: noop,
    onCreateNewWorkbook: noop, onOpenPlotPreview: noop,
  });
  function findRow(node) {
    if (!node || typeof node !== 'object') return;
    if (node.props?.className?.startsWith('tree-item-row')) return node.props;
    for (const child of [node.props?.children].flat(Infinity)) {
      const found = findRow(child);
      if (found) return found;
    }
  }
  const row = findRow(tree);
  assert.ok(row, 'the real item row must expose its mouse handlers');
  function event(extra = {}) {
    // Deliberately no pointer fields, capture API or buttons bitmask: the native
    // mouse path must not depend on PointerEvent metadata to complete a drag.
    return {
      button: 0, clientX: 10, clientY: 10, relatedTarget: {},
      target: { closest: () => null }, preventDefault: noop, altKey: false, ...extra,
    };
  }
  const dispatch = (name, extra = {}) => listeners.get(name)?.fn(event(extra));
  return {
    row, calls, states, event, dispatch, listeners,
    unmount: () => cleanups.forEach((fn) => fn?.()),
    outside: () => { hitFolder = null; },
    startDrag: () => { row.onMouseDown(event()); dispatch('mousemove', { clientX: 20 }); },
  };
}

test('ordinary and Option clicks select without moving or using native HTML5 drag', () => {
  const h = harness();
  assert.equal(h.row.draggable, false);
  assert.equal(h.row.onPointerDown, undefined);
  h.row.onMouseDown(h.event());
  h.dispatch('mousemove', { clientX: 12, clientY: 12 });
  h.dispatch('mouseup');
  h.row.onClick(h.event({ altKey: true }));
  assert.deepEqual(h.calls, [['select', 'item', 'workbook', true]]);
});

test('window mouse events move to a folder and suppress only the trailing click', () => {
  const h = harness();
  assert.equal(h.listeners.get('mousemove').capture, true);
  assert.equal(h.listeners.get('mouseup').capture, true);
  h.startDrag();
  assert.equal(h.states[3], 'target');
  assert.equal(h.states[4], 'item');
  h.dispatch('mouseup', { clientX: 20 });
  h.row.onClick(h.event());
  assert.deepEqual(h.calls, [['move', 'item', 'workbook', 'target']]);
  h.dispatch('mouseup', { clientX: 20 });
  assert.equal(h.calls.length, 1, 'duplicate release does not move twice');
  h.row.onMouseDown(h.event());
  h.dispatch('mouseup');
  h.row.onClick(h.event());
  assert.deepEqual(h.calls.at(-1), ['select', 'item', 'workbook', false]);
});

test('release coordinates retain a drag when intermediate mousemoves were coalesced', () => {
  const h = harness();
  h.row.onMouseDown(h.event());
  h.dispatch('mouseup', { clientX: 100, clientY: 200 });
  h.row.onClick(h.event());
  assert.deepEqual(h.calls, [['move', 'item', 'workbook', 'target']]);
});

for (const cancellation of ['blur', 'mouseout', 'Escape']) {
  test(`${cancellation} cancels a drag and clears later movement, release and click`, () => {
    const h = harness();
    h.startDrag();
    if (cancellation === 'Escape') h.dispatch('keydown', { key: 'Escape' });
    else h.dispatch(cancellation, { relatedTarget: null });
    h.dispatch('mousemove', { clientX: 30 });
    h.dispatch('mouseup', { clientX: 30 });
    h.row.onClick(h.event());
    assert.deepEqual(h.calls, []);
    assert.equal(h.states[3], null);
    assert.equal(h.states[4], null);
  });
}

test('crossing DOM elements within the WebView does not cancel the drag', () => {
  const h = harness();
  h.startDrag();
  h.dispatch('mouseout', { relatedTarget: { tagName: 'SPAN' } });
  h.dispatch('mousemove', { clientX: 100 });
  h.dispatch('mouseup', { clientX: 100 });
  assert.deepEqual(h.calls, [['move', 'item', 'workbook', 'target']]);
});

test('right-button and delete-button starts never move an item', () => {
  for (const extra of [{ button: 2 }, { target: { closest: () => ({ tagName: 'BUTTON' }) } }]) {
    const h = harness();
    h.row.onMouseDown(h.event(extra));
    h.dispatch('mousemove', { clientX: 40 });
    h.dispatch('mouseup', { clientX: 40 });
    assert.deepEqual(h.calls, []);
  }
});

test('secondary mouse-button release cannot finish a primary-button drag', () => {
  const h = harness();
  h.startDrag();
  h.dispatch('mouseup', { button: 2, clientX: 40 });
  assert.deepEqual(h.calls, []);
  h.dispatch('mouseup', { clientX: 40 });
  assert.deepEqual(h.calls, [['move', 'item', 'workbook', 'target']]);
});

test('drop outside a folder cancels and unmount removes every window listener', () => {
  const h = harness();
  h.startDrag();
  h.outside();
  h.dispatch('mouseup');
  h.row.onClick(h.event());
  assert.deepEqual(h.calls, []);
  h.startDrag();
  h.unmount();
  assert.equal(h.listeners.size, 0);
  assert.equal(h.states[3], null);
  assert.equal(h.states[4], null);
});

test('workbooks, graphs, matrices and notes retain their kinds when moving', () => {
  for (const kind of ['workbook', 'graph', 'matrix', 'note']) {
    const h = harness(kind);
    h.startDrag();
    h.dispatch('mouseup', { clientX: 40 });
    assert.deepEqual(h.calls, [['move', 'item', kind, 'target']]);
  }
});
