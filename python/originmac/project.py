import base64
import copy
import hashlib
import json
import math
import mimetypes
import os
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path

from .validation import (validate, require, ProjectError, ConcurrentModificationError,
                         MAX_PROJECT_BYTES, MAX_ASSET_BYTES)


def _id(prefix):
    return prefix + '_' + uuid.uuid4().hex


def _now():
    return datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def _select(items, reference, field='name'):
    by_id = [item for item in items if item['id'] == reference]
    matches = by_id or [item for item in items if item[field] == reference]
    if len(matches) != 1:
        raise ProjectError(f'{reference!r}: expected one object, found {len(matches)}; use a stable ID for ambiguous names')
    return matches[0]


def _cells(values):
    result = []
    for i, value in enumerate(values):
        # numpy/pandas scalar values expose item(); no numpy dependency is needed.
        if hasattr(value, 'item'):
            value = value.item()
        valid = value is None or type(value) is str or type(value) in (int, float)
        require(valid, f'values[{i}]', 'use a number, text or None for a missing value')
        if type(value) is float:
            require(math.isfinite(value), f'values[{i}]', 'NaN/Infinity are not JSON data; use None explicitly')
        if type(value) is int:
            require(abs(value) <= 9007199254740991, f'values[{i}]', 'integer exceeds JavaScript exact range; store identifiers as text')
        result.append(value)
    return result


def _atomic_write(path, payload, *, overwrite=False, expected_hash=None):
    path = Path(path).expanduser().resolve()
    if path.exists():
        if expected_hash is not None:
            if hashlib.sha256(path.read_bytes()).hexdigest() != expected_hash:
                raise ConcurrentModificationError(f'{path} changed since loading; reload before saving')
        elif not overwrite:
            raise FileExistsError(f'{path} exists; choose another filename or pass overwrite=True')
    elif expected_hash is not None:
        raise ConcurrentModificationError(f'{path} was removed since loading; save to a new filename')
    # Same-directory temporary file and atomic replacement keep a failed write
    # from truncating a project. This is not a multi-writer lock.
    fd, temporary = tempfile.mkstemp(prefix='.'+path.name+'.', suffix='.tmp', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
        if path.exists():
            os.chmod(temporary, path.stat().st_mode & 0o777)
        if expected_hash is not None:
            if not path.exists() or hashlib.sha256(path.read_bytes()).hexdigest() != expected_hash:
                raise ConcurrentModificationError(f'{path} changed during save; reload before saving')
        if expected_hash is None and not overwrite:
            # Hard linking a new sibling fails atomically if another writer won.
            os.link(temporary, path)
            os.unlink(temporary)
        else:
            os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    return path


def _axis(title=''):
    return dict(title=title, scale='linear', autoRange=False, min=0, max=1,
                minorTicks=4, showLine=True, showOppositeLine=True, tickDir='in',
                oppositeTickDir='in', showLabels=True, showMajorGrid=False,
                showMinorGrid=False, lineWidth=1.5, color='#111111', tickFormat='auto')


def _layer(name='Layer1'):
    return dict(id=_id('layer'), name=name,
                bounds=dict(left=15, top=12, width=70, height=72),
                xAxis=_axis(), yAxis=_axis(), curves=[], annotations=[],
                legend=dict(visible=True, xPct=65, yPct=8, framed=False, shadow=False,
                            backgroundColor='#FFFFFF', fontSize=12, columns=1))


class _Object:
    def __init__(self, project, data):
        self.project, self.data = project, data

    @property
    def id(self):
        return self.data['id']


class Column(_Object):
    @property
    def values(self):
        return self.data['values']

    @values.setter
    def values(self, values):
        self.data['values'] = _cells(values)

    @property
    def original_values(self):
        """Return a copy so ordinary processing cannot mutate the input snapshot."""
        return copy.deepcopy(self.data.get('originalValues'))

    def set_metadata(self, *, title=None, units=None, comments=None, parameters=None, metadata=None):
        for key, value in [('longName',title), ('units',units), ('comments',comments),
                           ('parameters',parameters), ('metadata',metadata)]:
            if value is not None:
                self.data[key] = copy.deepcopy(value)
        return self


class Worksheet(_Object):
    def __init__(self, project, book, data):
        super().__init__(project, data)
        self.workbook = book

    def add_column(self, name, values, *, title='', units='', comments='', role='Y',
                   parameters=None, formula='', metadata=None, preserve_original=True):
        require(not any(c['shortName'] == name for c in self.data['columns']), name, 'duplicate column short name')
        cells = _cells(values)
        column = dict(id=_id('col'), shortName=name, longName=title, units=units,
                      comments=comments, designation=role, parameters=list(parameters or []),
                      formula=formula, values=cells, maskedRows=[], metadata=copy.deepcopy(metadata or {}))
        if preserve_original:
            column['originalValues'] = list(cells)
            column['originalMetadata'] = {k:copy.deepcopy(column[k]) for k in ('longName','units','comments','parameters')}
        self.data['columns'].append(column)
        return Column(self.project, column)

    def column(self, reference):
        if isinstance(reference, Column):
            require(any(c is reference.data for c in self.data['columns']), reference.id, 'column is from another sheet')
            return reference
        return Column(self.project, _select(self.data['columns'], reference, 'shortName'))


class Workbook(_Object):
    def add_sheet(self, name='Sheet1', *, title='', comments='', metadata=None):
        sheet = dict(id=_id('sheet'), name=name, longName=title, comments=comments,
                     columns=[], metadata=copy.deepcopy(metadata or {}))
        self.data['sheets'].append(sheet)
        self.data['activeSheetId'] = sheet['id']
        return Worksheet(self.project, self, sheet)

    def sheet(self, reference):
        return Worksheet(self.project, self, _select(self.data['sheets'], reference))


class Graph(_Object):
    def layer(self, reference=None):
        return _select(self.data['layers'], reference or self.data['activeLayerId'])

    def add_layer(self, name, *, bounds=None):
        layer = _layer(name)
        if bounds is not None:
            layer['bounds'].update(bounds)
        self.data['layers'].append(layer)
        self.data['activeLayerId'] = layer['id']
        return layer

    def add_curve(self, sheet, x, y, *, name=None, plot_type='line_symbol', color='#2563EB',
                  y_error=None, x_error=None, right_y=False, layer=None, **style):
        require(sheet.project is self.project, 'sheet', 'belongs to a different project')
        xcol, ycol = sheet.column(x), sheet.column(y)
        curve = dict(id=_id('curve'), name=name or ycol.data['comments'] or ycol.data['longName'] or ycol.data['shortName'],
                     workbookId=sheet.workbook.id, sheetId=sheet.id, xColId=xcol.id, yColId=ycol.id,
                     plotType=plot_type, visible=True, color=color, lineStyle='solid', lineWidth=2,
                     connectMode='straight', symbolShape='circle', symbolHollow=False, symbolSize=5,
                     symbolSkip=1, fillArea=plot_type in ('area','peak_fill'), fillOpacity=0.2,
                     yOffset=0, errorBarCapWidth=5, errorBarLineWidth=1, useRightY=right_y)
        allowed = {'visible','lineStyle','lineWidth','connectMode','symbolShape','symbolHollow',
                   'symbolSize','symbolSkip','fillArea','fillOpacity','fillBaselineY','barWidthPct',
                   'yOffset','errorBarCapWidth','errorBarLineWidth','isFittedCurve'}
        require(not (set(style) - allowed), 'curve style', f'unknown fields: {set(style) - allowed}')
        curve.update(style)
        for key, ref in [('yErrColId',y_error), ('xErrColId',x_error)]:
            if ref is not None:
                curve[key] = sheet.column(ref).id
        target = self.layer(layer)
        if right_y and 'y2Axis' not in target:
            target['y2Axis'] = _axis()
        target['curves'].append(curve)
        for axis_name, col in [('xAxis',xcol), ('y2Axis' if right_y else 'yAxis',ycol)]:
            if not target[axis_name]['title']:
                target[axis_name]['title'] = col.data['longName'] or col.data['shortName']
                if col.data['units']:
                    target[axis_name]['title'] += ' ('+col.data['units']+')'
        self.autoscale(layer=target['id'])
        return curve

    def set_axis(self, axis, *, layer=None, **properties):
        key = {'x':'xAxis', 'y':'yAxis', 'y2':'y2Axis'}.get(axis, axis)
        require(key in ('xAxis','yAxis','y2Axis'), axis, 'unknown axis')
        target = self.layer(layer)
        target.setdefault(key, _axis()).update(properties)
        return self

    def add_text(self, text, *, x=5, y=5, layer=None, **style):
        allowed = {'color','fontSize','bold'}
        require(not (set(style) - allowed), 'text style', 'unknown style field')
        item = dict(id=_id('annotation'), type='text', text=text, xPct=x, yPct=y, **style)
        self.layer(layer)['annotations'].append(item)
        return item

    def autoscale(self, *, layer=None):
        target = self.layer(layer)
        collected = {'xAxis':[], 'yAxis':[], 'y2Axis':[]}
        for curve in target['curves']:
            if not curve['visible']:
                continue
            sheet = self.project.workbook(curve['workbookId']).sheet(curve['sheetId'])
            for axis_name, col_id in [('xAxis',curve['xColId']), ('y2Axis' if curve.get('useRightY') else 'yAxis',curve['yColId'])]:
                col = sheet.column(col_id)
                logarithmic = target[axis_name]['scale'] != 'linear'
                for i, v in enumerate(col.values):
                    if i in col.data['maskedRows'] or v is None:
                        continue
                    if type(v) is str and axis_name == 'xAxis':
                        v = i
                    if type(v) in (int, float):
                        if axis_name != 'xAxis':
                            v += curve['yOffset']
                        if not logarithmic or v > 0:
                            collected[axis_name].append(v)
        for key, values in collected.items():
            if not values:
                continue
            low, high = min(values), max(values)
            if target[key]['scale'] != 'linear':
                low, high = low / 1.1, high * 1.1
            else:
                pad = (high-low)*0.05 if high != low else max(abs(low)*0.05, 1)
                low, high = low-pad, high+pad
            target[key].update(min=low, max=high)
        return self


class Asset(_Object):
    @property
    def bytes(self):
        raw = base64.b64decode(self.data['data'], validate=True)
        require(len(raw) == self.data['byteLength'] and hashlib.sha256(raw).hexdigest() == self.data['sha256'], self.id, 'asset integrity check failed')
        return raw

    def extract(self, path, *, overwrite=False):
        """Write to an explicit path; never trust an embedded filename as a path."""
        return _atomic_write(path, self.bytes, overwrite=overwrite)


class Project:
    def __init__(self, name='Untitled', *, description='', author='', metadata=None):
        root = _id('folder')
        self.data = dict(format='originmac', schemaVersion=1, id=_id('project'), name=name,
                         description=description, author=author, createdAt=_now(), updatedAt=_now(),
                         metadata=copy.deepcopy(metadata or {}), folders=[dict(id=root,name='Project',parentId=None,expanded=True)],
                         activeFolderId=root, workbooks=[], graphs=[], matrices=[], notes=[], assets=[],
                         openTabs=[], activeWindowId='', splitSecondaryWindowId=None)
        self._path = None
        self._loaded_hash = None

    @classmethod
    def from_dict(cls, value):
        validate(value)
        project = cls.__new__(cls)
        project.data = copy.deepcopy(value)
        project.data.update(format='originmac', schemaVersion=1)
        project.data.setdefault('assets', [])
        project._path = None
        project._loaded_hash = None
        return project

    @classmethod
    def load(cls, path):
        path = Path(path).expanduser().resolve()
        with path.open('rb') as stream:
            payload = stream.read(MAX_PROJECT_BYTES + 1)
        require(len(payload) <= MAX_PROJECT_BYTES, str(path), 'project exceeds 256 MiB')
        try:
            data = json.loads(payload.decode('utf-8-sig'))
        except (UnicodeError, ValueError) as error:
            raise ProjectError(f'{path}: invalid UTF-8 JSON: {error}') from error
        project = cls.from_dict(data)
        project._path = path
        project._loaded_hash = hashlib.sha256(payload).hexdigest()
        return project

    def validate(self):
        validate(self.data)
        return self

    def save(self, path=None, *, overwrite=False):
        if path is None and self._path is None:
            raise ProjectError('save requires a path for a new project')
        target = Path(path or self._path).expanduser().resolve()
        self.validate()
        value = copy.deepcopy(self.data)
        value.setdefault('createdAt', _now())
        value['updatedAt'] = _now()
        payload = (json.dumps(value, ensure_ascii=False, allow_nan=False, indent=2)+'\n').encode('utf-8')
        require(len(payload) <= MAX_PROJECT_BYTES, str(target), 'project exceeds 256 MiB')
        expected = self._loaded_hash if target == self._path else None
        _atomic_write(target, payload, overwrite=overwrite, expected_hash=expected)
        self.data.update(createdAt=value['createdAt'], updatedAt=value['updatedAt'])
        self._path, self._loaded_hash = target, hashlib.sha256(payload).hexdigest()
        return target

    def _folder(self, folder):
        key = folder or self.data['activeFolderId']
        require(any(f['id'] == key for f in self.data['folders']), 'folder', 'unknown folder ID')
        return key

    def _show(self, item, kind):
        self.data['openTabs'].append(dict(id=item['id'], kind=kind))
        self.data['activeWindowId'] = item['id']

    def add_folder(self, name, *, parent=None):
        folder = dict(id=_id('folder'), name=name, parentId=self._folder(parent), expanded=True)
        self.data['folders'].append(folder)
        return folder['id']

    def add_workbook(self, name, *, title='', comments='', folder=None, metadata=None):
        book = dict(id=_id('book'), name=name, longName=title or name, comments=comments,
                    folderId=self._folder(folder), sheets=[], activeSheetId='', metadata=copy.deepcopy(metadata or {}))
        self.data['workbooks'].append(book)
        self._show(book, 'workbook')
        return Workbook(self, book)

    def workbook(self, reference):
        return Workbook(self, _select(self.data['workbooks'], reference))

    def add_graph(self, name, *, sheet=None, x=None, y=None, title='', folder=None,
                  plot_type='line_symbol', width=720, height=540):
        layer = _layer()
        graph = dict(id=_id('graph'), name=name, longName=title or name, folderId=self._folder(folder),
                     journalPreset='origin_classic', fontFamily='sans', baseFontSize=13,
                     widthPx=width, heightPx=height, dpi=300, backgroundColor='#FFFFFF',
                     activeLayerId=layer['id'], layers=[layer])
        wrapper = Graph(self, graph)
        if sheet is not None:
            require(x is not None and y is not None, 'add_graph', 'supply x and y with sheet')
            colors = ['#2563EB','#DC2626','#059669','#7C3AED']
            ys = list(y) if isinstance(y, (list, tuple)) else [y]
            for i, column in enumerate(ys):
                wrapper.add_curve(sheet, x, column, plot_type=plot_type, color=colors[i % len(colors)])
        self.data['graphs'].append(graph)
        self._show(graph, 'graph')
        return wrapper

    def graph(self, reference):
        return Graph(self, _select(self.data['graphs'], reference))

    def add_note(self, name, content, *, title='', folder=None):
        note = dict(id=_id('note'), name=name, longName=title or name, content=content,
                    folderId=self._folder(folder), createdAt=_now())
        self.data['notes'].append(note)
        self._show(note, 'note')
        return note

    def add_attachment_bytes(self, data, file_name, *, media_type=None, title='', comments='', folder=None, metadata=None):
        require(isinstance(data, bytes), 'attachment', 'expected bytes')
        require(len(data) <= MAX_ASSET_BYTES, file_name, 'attachment exceeds 64 MiB')
        name = Path(file_name).name
        asset = dict(id=_id('asset'), name=name, longName=title or name, folderId=self._folder(folder),
                     fileName=name, mediaType=media_type or mimetypes.guess_type(name)[0] or 'application/octet-stream',
                     comments=comments, encoding='base64', data=base64.b64encode(data).decode('ascii'),
                     byteLength=len(data), sha256=hashlib.sha256(data).hexdigest(), metadata=copy.deepcopy(metadata or {}))
        self.data['assets'].append(asset)
        self._show(asset, 'asset')
        return Asset(self, asset)

    def add_image(self, path, **options):
        """Embed PNG/JPEG/SVG/TIFF/PDF/EPS/etc. bytes without conversion."""
        path = Path(path).expanduser()
        with path.open('rb') as stream:
            raw = stream.read(MAX_ASSET_BYTES + 1)
        return self.add_attachment_bytes(raw, path.name, **options)

    add_attachment = add_image

    def asset(self, reference):
        return Asset(self, _select(self.data['assets'], reference))
