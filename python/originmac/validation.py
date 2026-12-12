"""Dependency-free validator for the bundled JSON Schema and object references.

Only the keywords present in project.schema.json are interpreted here. The file
is also a standard Draft 2020-12 schema usable by independent JSON Schema tools.
"""
import base64
import hashlib
import json
import math
import re
from pathlib import Path

SCHEMA = json.loads(Path(__file__).with_name('project.schema.json').read_text())
MAX_PROJECT_BYTES = 256 * 1024 * 1024
MAX_ASSET_BYTES = 64 * 1024 * 1024


class ProjectError(ValueError):
    """An invalid project, unsupported version, or broken data reference."""


class ConcurrentModificationError(ProjectError):
    """The loaded file was edited externally; reload it before saving."""


def require(condition, path, message):
    if not condition:
        raise ProjectError(f'{path}: {message}')


def _shape(value, schema, path):
    if '$ref' in schema:
        schema = SCHEMA['$defs'][schema['$ref'].rsplit('/', 1)[1]]
    kinds = schema.get('type', [])
    if isinstance(kinds, str):
        kinds = [kinds]
    matches = {
        'object': isinstance(value, dict), 'array': isinstance(value, list),
        'string': isinstance(value, str), 'boolean': type(value) is bool,
        'number': type(value) is int or type(value) is float and math.isfinite(value),
        'integer': type(value) is int, 'null': value is None,
    }
    require(not kinds or any(matches[k] for k in kinds), path, f'expected {kinds}')
    if type(value) is int and 'number' in kinds:
        require(abs(value) <= 9007199254740991, path, 'integer exceeds exact JSON/JavaScript range; store as text')
    if 'enum' in schema:
        require(any(value == x and type(value) is type(x) for x in schema['enum']), path, f"expected one of {schema['enum']}")
    for keyword, comparator in [('minimum', lambda a,b:a>=b), ('maximum', lambda a,b:a<=b), ('exclusiveMinimum', lambda a,b:a>b)]:
        if keyword in schema:
            require(comparator(value, schema[keyword]), path, f'{keyword} {schema[keyword]}')
    if isinstance(value, dict):
        for key in schema.get('required', []):
            require(key in value, path + '.' + key, 'required field missing')
        for key, child in schema.get('properties', {}).items():
            if key in value:
                _shape(value[key], child, path + '.' + key)
    if isinstance(value, list):
        require(len(value) >= schema.get('minItems', 0), path, 'too few items')
        if 'items' in schema:
            for i, item in enumerate(value):
                _shape(item, schema['items'], f'{path}[{i}]')
    if isinstance(value, str):
        require(len(value) <= schema.get('maxLength', math.inf), path, 'text exceeds size limit')
        if 'pattern' in schema:
            require(re.fullmatch(schema['pattern'], value) is not None, path, 'invalid format')


def _index(items, path):
    result = {}
    for item in items:
        key = item['id']
        require(bool(key.strip()) and key not in result, path, f'empty or duplicate ID: {key}')
        result[key] = item
    return result


def _range(a, low, high, path, logarithmic=False):
    require(a[low] < a[high], path, f'{low} must be less than {high}')
    require(not logarithmic or a[low] > 0, path, 'logarithmic range must be positive')


def validate(project):
    """Validate without changing data; unknown JSON fields are retained."""
    try:
        json.dumps(project, ensure_ascii=False, allow_nan=False)
    except (ValueError, TypeError, OverflowError) as error:
        raise ProjectError(f'project must contain finite JSON values: {error}') from error
    _shape(project, SCHEMA, 'project')
    require(('format' in project) == ('schemaVersion' in project), 'schemaVersion', 'format and schemaVersion must be supplied together')
    folders = _index(project['folders'], 'folders')
    for key, folder in folders.items():
        seen = {key}
        parent = folder['parentId']
        while parent is not None:
            require(parent in folders and parent not in seen, 'folders', 'missing parent or folder cycle')
            seen.add(parent)
            parent = folders[parent]['parentId']
    require(project['activeFolderId'] in folders or not folders and project['activeFolderId'] == '', 'activeFolderId', 'unknown folder')
    all_windows = []
    kinds = {}
    for collection, kind in [('workbooks','workbook'), ('graphs','graph'), ('matrices','matrix'), ('notes','note'), ('assets','asset')]:
        for item in project.get(collection, []):
            require(item['folderId'] in folders, collection, 'unknown folderId')
            all_windows.append(item)
            kinds[item['id']] = kind
    windows = _index(all_windows, 'windows')
    books = {}
    for book in project['workbooks']:
        sheets = _index(book['sheets'], 'sheets')
        require(book['activeSheetId'] in sheets or not sheets and book['activeSheetId'] == '', 'activeSheetId', 'unknown sheet')
        books[book['id']] = {}
        for sid, sheet in sheets.items():
            books[book['id']][sid] = _index(sheet['columns'], 'columns')
    matrix_ids = {m['id'] for m in project['matrices']}
    for matrix in project['matrices']:
        for axis in ('x','y'):
            _range(matrix, axis+'Min', axis+'Max', matrix['id'], matrix[axis+'Scale'] != 'linear')
        require(len(matrix['values']) == matrix['rows'] and all(len(r) == matrix['cols'] for r in matrix['values']), matrix['id'], 'matrix dimensions do not match values')
    for graph in project['graphs']:
        layers = _index(graph['layers'], 'layers')
        require(graph['activeLayerId'] in layers, 'activeLayerId', 'unknown layer')
        for layer in layers.values():
            _index(layer['curves'], 'curves')
            _index(layer['annotations'], 'annotations')
            require(not layer.get('matrixSourceId') or layer['matrixSourceId'] in matrix_ids, 'matrixSourceId', 'unknown matrix')
            for axis_name in ('xAxis', 'yAxis', 'y2Axis'):
                if axis_name not in layer:
                    continue
                a = layer[axis_name]
                _range(a, 'min', 'max', axis_name, a['scale'] != 'linear')
                br = a.get('axisBreak', {})
                if br.get('enabled'):
                    require(a['min'] < br['from'] < br['to'] < a['max'] and 0 < br['positionPct'] < 100, axis_name, 'invalid axis break')
            zoom = layer.get('zoomSourceRect', {})
            if zoom.get('enabled'):
                _range(zoom, 'xMin', 'xMax', 'zoomSourceRect')
                _range(zoom, 'yMin', 'yMax', 'zoomSourceRect')
            for curve in layer['curves']:
                columns = books.get(curve['workbookId'], {}).get(curve['sheetId'], {})
                for key in ('xColId', 'yColId', 'xErrColId', 'yErrColId'):
                    if key in ('xColId', 'yColId') or curve.get(key):
                        require(curve[key] in columns, curve['id']+'.'+key, 'unknown data column')
    total = 0
    for asset in project.get('assets', []):
        try:
            raw = base64.b64decode(asset['data'], validate=True)
        except (ValueError, base64.binascii.Error) as error:
            raise ProjectError(f"{asset['id']}: invalid base64") from error
        require(base64.b64encode(raw).decode() == asset['data'], asset['id'], 'noncanonical base64')
        require(len(raw) == asset['byteLength'] and hashlib.sha256(raw).hexdigest() == asset['sha256'], asset['id'], 'asset length or SHA-256 mismatch')
        total += len(raw)
    require(total <= 192 * 1024 * 1024, 'assets', 'total assets exceed 192 MiB')
    tabs = _index(project['openTabs'], 'openTabs')
    for key, tab in tabs.items():
        require(key in windows and tab['kind'] == kinds[key], 'openTabs', 'unknown window or mismatched kind')
    require(project['activeWindowId'] == '' or project['activeWindowId'] in windows, 'activeWindowId', 'unknown window')
    require(project['splitSecondaryWindowId'] is None or project['splitSecondaryWindowId'] in windows, 'splitSecondaryWindowId', 'unknown window')
