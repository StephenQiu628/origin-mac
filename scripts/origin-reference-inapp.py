# -*- coding: utf-8 -*-
r"""Read the project already open in Origin's embedded Python. Never opens/saves/exits Origin.

Origin Script Window (LabTalk): run -pyf "full-path\origin-reference-inapp.py";
Local pure-Python checks: python3 origin-reference-inapp.py --self-test

Official API references checked 2026-12-05:
https://docs.originlab.com/python/running_python_code/
https://docs.originlab.com/originpro/namespaceoriginpro_1_1project.html
https://docs.originlab.com/python/pyorigin/classes/worksheet-getdata/
https://docs.originlab.com/python/pyorigin/classes/column-getdata/
https://docs.originlab.com/python/pyorigin/classes/column-getstringarray/
https://docs.originlab.com/python/pyorigin/classes/column-getupperbound/
https://docs.originlab.com/python/pyorigin/classes/column-gettype/
https://docs.originlab.com/labtalk/guide/string-registers/
https://github.com/originlab/originpro/blob/main/src/originpro/config.py

PyOrigin must import BEFORE originpro, preventing originpro's external OriginExt fallback.
Only worksheet/property getters and temporary report-tree queries are used. No Load,
Save, SetData, SetModified, Exit, attach/detach, COM, or execution-policy operation.
"""
import datetime
import hashlib
import json
import math
import ntpath
import numbers
import os
from pathlib import Path
import struct
import sys
import traceback
import uuid
import xml.etree.ElementTree as ET

EXPECTED_SHA256 = 'e0cade3a562409c85e6fa868a79efb00504fc46111d13edf8931c0bcbe1fdde3'
MAX_CELLS = 2000000
MISSING = -1.23456789e-300


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def sha256(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def write_json(path, value):
    with open(str(path), 'w', encoding='utf-8', newline='\n') as stream:
        json.dump(value, stream, ensure_ascii=False, allow_nan=False, indent=2)
        stream.write('\n')


def atom(value):
    if value is None:
        return {'kind': 'com_empty', 'value': None, 'python_type': 'NoneType'}
    if isinstance(value, str):
        return {'kind': 'text', 'value': value}
    if isinstance(value, bool):
        return {'kind': 'boolean', 'value': value}
    if isinstance(value, numbers.Integral):
        return {'kind': 'number', 'decimal': str(int(value)), 'python_type': type(value).__name__}
    if isinstance(value, numbers.Real):
        value = float(value)
        kind = 'number'
        if value == MISSING:
            kind = 'origin_missing_sentinel'
        elif math.isnan(value):
            kind = 'nan'
        elif math.isinf(value):
            kind = 'infinity'
        return {'kind': kind, 'decimal': format(value, '.17g'),
                'ieee754_le': struct.pack('<d', value).hex(), 'python_type': 'float'}
    if isinstance(value, (datetime.datetime, datetime.date, datetime.time)):
        return {'kind': 'datetime', 'value': value.isoformat()}
    return {'kind': 'unsupported_com_value', 'python_type': type(value).__name__,
            'representation': repr(value)}


def normalize_channel(raw, rows):
    """Only a single requested column; preserve row order, including internal None."""
    shape = 'vector'
    if hasattr(raw, 'tolist'):
        raw = raw.tolist()
    if isinstance(raw, (list, tuple)):
        data = list(raw)
        if len(data) == 1 and isinstance(data[0], (list, tuple)) and len(data[0]) == rows:
            data, shape = list(data[0]), 'one_outer_column'
        elif len(data) == rows and all(isinstance(v, (list, tuple)) and len(v) == 1 for v in data):
            data, shape = [v[0] for v in data], 'one_inner_column'
    elif rows == 1 and raw is not None:
        data, shape = [raw], 'scalar'
    else:
        raise ValueError('GetData did not return the requested column vector')
    if len(data) != rows or any(isinstance(v, (list, tuple, dict)) for v in data):
        raise ValueError('GetData shape mismatch: expected {} rows, got {}'.format(rows, len(data)))
    return {'status': 'ok', 'count': rows, 'rank': 1, 'shape_returned': shape,
            'bounds': [{'lower': 0, 'upper': rows - 1}], 'atoms': [atom(v) for v in data]}


def describe_return(raw):
    """Keep evidence about unexpected API returns; never substitute another channel."""
    result = {'python_type': type(raw).__module__ + '.' + type(raw).__name__}
    try:
        preview = repr(raw)
        result['repr'] = preview[:4096]
        result['repr_truncated'] = len(preview) > 4096
    except Exception as error:
        result['repr_error'] = str(error)
    try:
        result['length'] = len(raw)
    except (TypeError, AttributeError):
        result['length'] = None
    if hasattr(raw, 'shape'):
        result['shape'] = [int(value) for value in raw.shape]
    if isinstance(raw, (list, tuple)):
        result['element_types_first_4'] = [type(value).__name__ for value in raw[:4]]
        result['element_lengths_first_4'] = [len(value) if isinstance(value, (list, tuple, str)) else None
                                              for value in raw[:4]]
    return result


def classification(v, t):
    if t.get('kind') == 'text' and t['value'].startswith('cell://'):
        return 'linked_cell'
    if t.get('kind') == 'text' and t['value'].startswith('embedding:'):
        return 'embedded_object_reference'
    if v.get('kind') == 'number':
        return 'number'
    if v.get('kind') == 'text' and v['value']:
        return 'text'
    if v.get('kind') in ('origin_missing_sentinel', 'nan'):
        return 'missing_as_returned_by_origin'
    if v.get('kind') in ('com_empty', 'com_null') or v.get('kind') == 'text':
        return 'empty_or_missing_not_disambiguated'
    return 'unresolved'


def escape_tsv(value):
    return str(value).replace('\\', '\\\\').replace('\t', '\\t').replace('\r', '\\r').replace('\n', '\\n')


def active_path(op):
    registers = {key: op.get_lt_str(key) for key in ('%X', '%G', '%@Q')}
    directory, name, extension = registers['%X'], registers['%G'], registers['%@Q']
    if not directory or not name or extension.lower().lstrip('.') not in ('opju', 'opj'):
        raise ValueError('Active project path/name/extension could not be established: ' + repr(registers))
    extension = '.' + extension.lower().lstrip('.')
    if not name.lower().endswith(extension):
        name += extension
    path = ntpath.normpath(ntpath.join(directory, name))
    if not ntpath.isabs(path):
        raise ValueError('Active project does not have an absolute Windows path')
    return path, registers


def same_source(left, right):
    if ntpath.normcase(ntpath.normpath(left)) == ntpath.normcase(ntpath.normpath(right)):
        return True
    try:
        return os.path.samefile(left, right)
    except OSError:
        return False


def self_test():
    assert atom(0.1)['decimal'] == '0.10000000000000001'
    assert atom(0.1)['ieee754_le'] == '9a9999999999b93f'
    assert atom(-0.0)['ieee754_le'] == '0000000000000080'
    assert atom(MISSING)['kind'] == 'origin_missing_sentinel'
    assert atom(-2e-300)['kind'] == 'number'
    assert normalize_channel([0.1, None, '中\t文'], 3)['atoms'][1]['kind'] == 'com_empty'
    assert normalize_channel([[1.0, 2.0]], 2)['atoms'][1]['decimal'] == '2'
    assert normalize_channel([[1.0], [2.0]], 2)['atoms'][1]['decimal'] == '2'
    assert normalize_channel(2.5, 1)['atoms'][0]['decimal'] == '2.5'
    for raw, count in (([1], 2), (None, 1), ([[1, 2], [3, 4]], 2)):
        try:
            normalize_channel(raw, count)
        except ValueError:
            pass
        else:
            raise AssertionError('Malformed shape accepted')
    assert classification(atom(1.0), atom('cell://x')) == 'linked_cell'
    assert classification(atom('x'), atom('embedding:FitLine')) == 'embedded_object_reference'
    assert json.loads(json.dumps(atom(float('nan')), allow_nan=False))['kind'] == 'nan'
    assert escape_tsv('A\tB\nC\\D') == 'A\\tB\\nC\\\\D'
    assert len('OMREF' + uuid.uuid4().hex[:12] + 'T') < 25
    assert describe_return(None) == {'python_type': 'builtins.NoneType', 'repr': 'None',
                                     'repr_truncated': False, 'length': None}
    assert describe_return([[1.0, None]])['element_lengths_first_4'] == [2]
    assert describe_return('x' * 5000)['repr_truncated'] is True
    print('In-app exporter self-test passed; no Origin data modified.')


def collect(po, op, output_root, expected_path, expected_sha):
    run = Path(output_root) / (datetime.datetime.now().strftime('%Y%m%d_%H%M%S') + '_inapp_' + uuid.uuid4().hex[:8])
    run.mkdir(parents=True, exist_ok=False)
    (run.parent / 'latest-run.txt').write_text(str(run) + '\n', encoding='utf-8')
    issues, books, pages, graphs = [], [], [], []
    current_step = ['initialize']
    manifest = {'schema': 'origin-reference/1', 'collector_revision': '2026-12-05-inapp-2',
                'status': 'running', 'started_utc': now(), 'script_sha256': sha256(__file__),
                'source': None, 'environment': None, 'counts': {}, 'coverage': {},
                'issues': issues, 'outputs': {}, 'fatal': None,
                'cleanup': {'owned_origin_closed': False, 'user_origin_left_open': True,
                            'temporary_copy_removed': False, 'temporary_copy_created': False}}

    def step(text):
        current_step[0] = text
        print(text)
        with (run / 'progress.log').open('a', encoding='utf-8') as log:
            log.write(now() + ' ' + text + '\n')
        write_json(run / 'status.json', {'status': 'running', 'step': text, 'utc': now()})

    def issue(scope, kind, error):
        record = {'scope': scope, 'kind': kind, 'message': str(error), 'step': current_step[0]}
        issues.append(record)
        with (run / 'errors.jsonl').open('a', encoding='utf-8') as log:
            log.write(json.dumps(record, ensure_ascii=False) + '\n')

    def optional(scope, getter):
        try:
            value = getter()
            if isinstance(value, numbers.Real) and (not math.isfinite(float(value)) or value == MISSING):
                raise ValueError('Property returned missing/non-finite')
            return value
        except Exception as error:
            issue(scope, 'metadata_unavailable', error)
            return None

    def channel(getter, rows, scope, method, arguments):
        evidence = {'method': method, 'arguments': arguments, 'raw_return': None}
        if rows == 0:
            return dict(evidence, status='empty_active_range', count=0, rank=1, bounds=[], atoms=[])
        try:
            raw = getter()
            evidence['raw_return'] = describe_return(raw)
            return dict(normalize_channel(raw, rows), **evidence)
        except Exception as error:
            issue(scope, 'getdata_failed', '{}; method={}; raw_return={}'.format(error, method, evidence['raw_return']))
            return dict(evidence, status='error', count=0, rank=None, bounds=[], atoms=[], error=str(error))

    def diagnostic_probe(sheet_obj, column_index, rows):
        """Representative observations only, not fallback values or validation passes."""
        result = []
        for name in ('ARRAY2D_VARIANT', 'ARRAY1D_NUMERIC', 'ARRAY2D_NUMERIC', 'ARRAY2D_TEXT',
                     'ARRAY2D_TEXT_FULL_PRECISION', 'ARRAY1D_VARIANT', 'ARRAY1D_TEXT',
                     'ARRAY1D_TEXT_FULL_PRECISION', 'ARRAY1D_STR', 'ARRAY2D_STR',
                     'ARRAY1D_STR_FULL_PRECISION', 'ARRAY2D_STR_FULL_PRECISION'):
            record = {'constant': name, 'method': 'PyOrigin.Worksheet.GetData'}
            try:
                mode = int(getattr(po, name))
                record['arguments'] = [0, column_index, rows - 1, column_index, mode]
                record['raw_return'] = describe_return(sheet_obj.GetData(*record['arguments']))
            except Exception as error:
                record['error'] = str(error)
            result.append(record)
        return result

    cell_count = sheet_count = column_count = 0
    source_path = None
    try:
        step('Self-test before reading the active Origin project')
        self_test()
        manifest['selftest_passed'] = True
        step('Verify active project absolute path, disk SHA-256 and unmodified session')
        source_path, registers = active_path(op)
        modified = bool(po.IsModified())
        source_hash = sha256(source_path)
        manifest['source'] = {'path': source_path, 'expected_path': expected_path, 'sha256': source_hash,
                              'expected_sha256': expected_sha, 'bytes': os.path.getsize(source_path),
                              'source_after_sha256': None, 'active_project_registers': registers,
                              'active_project_path_before': source_path, 'active_project_path_after': None,
                              'local_copy_sha256': None,
                              'readonly_load': False, 'session_readonly': True,
                              'session_modified_before': modified, 'session_modified_after': None,
                              'path_matches_expected': same_source(source_path, expected_path),
                              'session_mode': 'attached_active_origin'}
        manifest['environment'] = {'runtime': 'PyOrigin', 'session_mode': 'attached_active_origin',
                                   'progid': None, 'origin_version': float(op.lt_float('@V')),
                                   'originpro_version': getattr(op, '__version__', None), 'python': sys.version,
                                   'module_paths': {'PyOrigin': getattr(po, '__file__', None),
                                                    'originpro': getattr(op, '__file__', None)},
                                   'external_originext': False}
        write_json(run / 'manifest.json', manifest)
        if not manifest['source']['path_matches_expected']:
            raise ValueError('Active project path differs from the designated source; nothing exported')
        if source_hash != expected_sha:
            raise ValueError('Active project disk SHA-256 differs from designated source; nothing exported')
        if modified:
            raise ValueError('Active Origin project is marked modified. Collector will not save, reload, or clear this flag.')

        modes = {name: int(getattr(po, attr)) for name, attr in
                 (('variant', 'ARRAY2D_VARIANT'), ('numeric', 'ARRAY1D_NUMERIC'), ('text', 'ARRAY2D_TEXT'))}
        manifest['environment']['data_modes'] = modes
        manifest['environment']['data_mode_semantics'] = {
            'variant': 'Worksheet.GetData ARRAY2D_VARIANT observation; returned types retained',
            'numeric': 'Worksheet.GetData ARRAY1D_NUMERIC observation; Origin 2024b first run also returned text, so this name does not guarantee numeric-only values',
            'text': 'Worksheet.GetData ARRAY2D_TEXT observation; raw-reference preservation must be checked against actual returned strings'}
        step('Enumerate all worksheet pages and all their layers without visibility filtering')
        raw_pages = list(po.GetPages())
        for index, raw in enumerate(raw_pages, 1):
            pages.append({'index_1based': index, 'name': raw.GetName(), 'long_name': raw.GetLongName(),
                          'type': int(raw.GetType()), 'show': optional('page/show', lambda: raw.GetShow())})
        workbooks = list(op.pages('w'))
        known = {book.name for book in workbooks}
        pages_worksheet_names = sorted(p['name'] for p in pages if p['type'] == int(po.PGTYPE_WKS))
        direct_worksheet_names = sorted(p.GetName() for p in po.GetWorksheetPages())
        manifest['coverage']['pagebases_worksheet_names'] = pages_worksheet_names
        manifest['coverage']['worksheet_pages_names'] = direct_worksheet_names
        manifest['coverage']['pagebases_worksheet_names_match'] = (
            pages_worksheet_names == direct_worksheet_names == sorted(known))
        if not manifest['coverage']['pagebases_worksheet_names_match']:
            issue('workbooks', 'page_inventory_mismatch', 'GetPages, GetWorksheetPages and originpro.pages inventories differ')
        # Table1 is a source-declared embedded report table in this designated project.
        # Querying its existence does not create or change it; do not silently omit it.
        embedded_probe = optional('Table1', lambda: op.find_book('w', 'Table1'))
        if embedded_probe and embedded_probe.name not in known:
            workbooks.append(embedded_probe)
        manifest['coverage']['source_embedded_table_probe'] = 'found' if embedded_probe else 'not_exposed_as_workbook'

        with (run / 'cells.jsonl').open('w', encoding='utf-8', newline='\n') as out, \
                (run / 'cells.tsv').open('w', encoding='utf-8', newline='\n') as tab:
            tab.write('book_index\tsheet_index\tcolumn_index\trow_1based\tbook\tsheet\tcolumn\tclassification\tvariant_kind\tvariant_value\tnumeric_kind\tnumeric_g17\tnumeric_ieee754_le\ttext_kind\ttext_value\n')
            for bi, book in enumerate(workbooks, 1):
                bi_record = {'index_1based': bi, 'name': book.name, 'long_name': book.lname,
                             'show': optional(book.name, lambda: book.obj.GetShow()), 'sheets': []}
                books.append(bi_record)
                for si, sheet in enumerate(book, 1):
                    sheet_count += 1
                    scope = '[{}]{}'.format(book.name, sheet.name)
                    step('Read worksheet ' + scope)
                    raw = sheet.obj
                    hierarchical = optional(scope, lambda: raw.GetNumProp('hierarchical'))
                    record = {'index_1based': si, 'name': sheet.name, 'long_name': sheet.lname,
                              'show': optional(scope, lambda: raw.GetShow()), 'allocated_rows': int(raw.GetRowCount()),
                              'column_count': int(raw.GetColCount()), 'hierarchical': hierarchical,
                              'max_data_row': optional(scope, lambda: raw.GetNumProp('maxRows')),
                              'report_tree': None, 'columns': []}
                    bi_record['sheets'].append(record)
                    if hierarchical == 1:
                        # Reading the report tree creates only short-lived scratch variables.
                        tag = 'OMREF' + uuid.uuid4().hex[:12]
                        tree, string = tag + 'T', tag + 'S'
                        try:
                            raw.LT_execute('tree {0}; string {1}$=""; getresults tr:={0} escstr:=0; {0}.ToString({1}$);'.format(tree, string))
                            xml = op.get_lt_str(string + '$')
                            if not xml:
                                raise ValueError('Empty report-tree XML')
                            ET.fromstring(xml)
                            name = 'report_B{}_S{}.xml'.format(bi, si)
                            (run / name).write_text(xml, encoding='utf-8')
                            record['report_tree'] = {'status': 'exported', 'file': name, 'sha256': sha256(run / name),
                                                     'getresults_escstr': 0}
                        except Exception as error:
                            issue(scope, 'report_tree_unavailable', error)
                            record['report_tree'] = {'status': 'unavailable', 'error': str(error)}
                        finally:
                            po.LT_execute('del -vt {0}; del -vs {1}$;'.format(tree, string))
                    for ci in range(record['column_count']):
                        column_count += 1
                        col = raw.Columns(ci)
                        col_scope = scope + '!' + str(ci + 1)
                        if 'api_binding_docs' not in manifest['environment']:
                            manifest['environment']['api_binding_docs'] = {
                                name: str(getattr(getattr(obj, member, None), '__doc__', None))[:4096]
                                for name, obj, member in (
                                    ('Worksheet.GetData', raw, 'GetData'), ('Column.GetData', col, 'GetData'),
                                    ('Column.GetStringArray', col, 'GetStringArray'))}
                        rows = int(col.GetUpperBound()) + 1
                        if rows < 0 or cell_count + rows > MAX_CELLS:
                            raise ValueError('Invalid or excessive active column rows at ' + col_scope)
                        metadata = {'index_1based': ci + 1, 'name': col.GetName(), 'long_name': col.GetLongName(),
                                    'units': col.GetUnits(), 'comments': col.GetComments(),
                                    'designation': int(col.GetType()), 'data_format': int(col.GetFormat()),
                                    'display_format': int(col.GetSubFormat()), 'rows_reported': rows,
                                    'lower_bound_0based': int(col.GetLowerBound()),
                                    'digit_mode': optional(col_scope, lambda: col.GetDigitMode()),
                                    'digits': optional(col_scope, lambda: col.GetDigits()),
                                    'numeric_storage_type': None,
                                    'numeric_storage_type_status': 'not_queried_no_verified_getter',
                                    'row_scope': 'active_display_bounds_only; outside bounds not verified',
                                    'show': optional(col_scope, lambda: col.GetShow()), 'channels': {}}
                        # Worksheet.GetData documents a 2D result and default ARRAY2D_VARIANT.
                        # Origin 2024b did not yield usable vectors for 1D VARIANT/TEXT (5/6).
                        # The successful numeric mode 1 is retained; never copy it to another channel.
                        channels = {}
                        for key, mode in modes.items():
                            args = [0, ci, rows - 1, ci, mode]
                            channels[key] = channel(lambda: raw.GetData(*args), rows, col_scope + '/' + key,
                                                    'PyOrigin.Worksheet.GetData', args)
                        channels['native'] = channel(lambda: col.GetData(0, rows - 1), rows,
                                                     col_scope + '/native', 'PyOrigin.Column.GetData', [0, rows - 1])
                        channels['display_text'] = channel(lambda: col.GetStringArray(0, rows - 1, False, False), rows,
                                                           col_scope + '/display_text', 'PyOrigin.Column.GetStringArray',
                                                           [0, rows - 1, False, False])
                        channels['full_precision_text'] = channel(lambda: col.GetStringArray(0, rows - 1, True, False), rows,
                                                                  col_scope + '/full_precision_text',
                                                                  'PyOrigin.Column.GetStringArray', [0, rows - 1, True, False])
                        if rows and (book.name, sheet.name, ci) in (
                                ('Book1', 'Sheet1', 3), ('Book3', 'FitLinear1', 8), ('Table1', 'Sheet1', 0)):
                            metadata['diagnostic_probes'] = diagnostic_probe(raw, ci, rows)
                        for key, data in channels.items():
                            metadata['channels'][key] = {k: v for k, v in data.items() if k != 'atoms'}
                        record['columns'].append(metadata)
                        for row in range(rows):
                            values = {key: data['atoms'][row] if data['status'] == 'ok' else
                                      {'kind': 'unavailable', 'reason': data['status']} for key, data in channels.items()}
                            kind = classification(values['variant'], values['text'])
                            cell = {'book_index_1based': bi, 'sheet_index_1based': si, 'column_index_1based': ci + 1,
                                    'row_1based': row + 1, 'book': book.name, 'sheet': sheet.name,
                                    'column': metadata['name'], 'classification': kind}
                            cell.update(values)
                            out.write(json.dumps(cell, ensure_ascii=False, allow_nan=False) + '\n')
                            v, n, t = values['variant'], values['numeric'], values['text']
                            fields = [bi, si, ci + 1, row + 1, book.name, sheet.name, metadata['name'], kind,
                                      v['kind'], v.get('decimal', v.get('value', '')), n['kind'], n.get('decimal', ''),
                                      n.get('ieee754_le', ''), t['kind'], t.get('value', '')]
                            tab.write('\t'.join(escape_tsv(x) for x in fields) + '\n')
                            cell_count += 1
                        out.flush()
                        tab.flush()
                bi_record['sheet_count'] = len(bi_record['sheets'])
        for gi, graph in enumerate(op.pages('g'), 1):
            graphs.append({'index_1based': gi, 'name': graph.name, 'long_name': graph.lname,
                           'layer_count': len(list(graph)), 'show': optional(graph.name, lambda: graph.obj.GetShow())})
        write_json(run / 'inventory.json', {'schema': 'origin-reference/1', 'pages': pages, 'workbooks': books, 'graphs': graphs})
        manifest['counts'] = {'pages': len(pages), 'workbooks': len(books), 'worksheets': sheet_count,
                              'columns': column_count, 'cells': cell_count, 'graphs': len(graphs)}
        manifest['coverage'].update({'all_worksheet_pages_enumerated': True, 'all_layers_enumerated': True,
                                     'visibility_filter_applied': False, 'graph_styles_serialized': False,
                                     'row_policy': 'GetUpperBound()+1 active/display range; row 0 through bound; internal blanks retained; outside bounds not verified',
                                     'physical_storage_complete': False,
                                     'linked_cells': 'Worksheet TEXT/VARIANT/NUMERIC mode observations kept separate; raw-reference preservation is checked from returned strings, not assumed from mode names',
                                     'additional_channels': 'native=Column.GetData; display_text/full_precision_text=Column.GetStringArray with MissingAsBlank=False; independent observations, not raw-reference guarantees',
                                     'failed_channel_policy': 'Unavailable remains unavailable; no numeric substitution or inferred text',
                                     'empty_missing': 'API-ambiguous empty versus missing is explicitly not disambiguated',
                                     'numeric_precision': 'Python float .17g and IEEE754 little-endian bytes',
                                     'report_xml_precision': 'Tree XML is supplementary; numeric bit precision is not asserted',
                                     'session_observation': 'Existing user session; source hash does not alone prove all in-memory semantics match disk'})
        if not embedded_probe:
            issue('Table1', 'embedded_table_not_exposed', 'Source-declared Table1 was not exposed as a worksheet book; do not claim complete coverage.')
        manifest['status'] = 'extracted_with_issues' if issues else 'extracted'
    except Exception as error:
        manifest['status'] = 'failed'
        manifest['fatal'] = {'message': str(error), 'step': current_step[0], 'traceback': traceback.format_exc()}
        issue('collector', 'fatal', error)
    finally:
        if manifest['source']:
            try:
                after_path, after_registers = active_path(op)
                manifest['source']['active_project_path_after'] = after_path
                manifest['source']['active_project_registers_after'] = after_registers
                manifest['source']['session_modified_after'] = bool(po.IsModified())
                manifest['source']['source_after_sha256'] = sha256(source_path)
                if not same_source(source_path, after_path) or manifest['source']['source_after_sha256'] != expected_sha:
                    raise ValueError('Active project or source disk SHA changed during extraction')
                if manifest['source']['session_modified_after'] != manifest['source']['session_modified_before']:
                    raise ValueError('Origin modified flag changed during extraction; collector did not reset it')
            except Exception as error:
                manifest['status'] = 'failed'
                issue('source', 'postcheck_failed', error)
        for file in [run / 'inventory.json', run / 'cells.jsonl', run / 'cells.tsv'] + list(run.glob('report_B*_S*.xml')):
            if file.is_file():
                manifest['outputs'][file.name] = {'sha256': sha256(file), 'bytes': file.stat().st_size}
        manifest['finished_utc'] = now()
        write_json(run / 'manifest.json', manifest)
        write_json(run / 'status.json', {'status': manifest['status'], 'step': current_step[0], 'cells': cell_count,
                                        'issue_count': len(issues), 'utc': now()})
    print('OUTPUT: ' + str(run))
    print('STATUS: ' + manifest['status'] + ' (extraction only; no compatibility pass)')
    return manifest, run


def read_task(task_path):
    """Keep the approved source path in the ignored local task file."""
    if not task_path.is_file():
        raise FileNotFoundError('Configure scripts/kinetics-reference.task.json before collecting')
    task = json.loads(task_path.read_text(encoding='utf-8-sig'))
    if not isinstance(task, dict) or task.get('schema') != 'origin-reference-task/1' or task.get('expected_sha256') != EXPECTED_SHA256:
        raise ValueError('Task file schema/source SHA does not match this designated sample')
    source = task.get('input_path')
    if not isinstance(source, str) or not ntpath.splitdrive(source)[0] or not ntpath.isabs(source) or not source.lower().endswith('.opju'):
        raise ValueError('The task requires an absolute Windows path to the designated OPJU')
    return source, task['expected_sha256']


def main():
    self_test()
    # Import fails outside Origin. Do not let originpro create an external OriginExt application.
    import PyOrigin as po
    import originpro as op
    from originpro import config
    if config.oext or config.po is not po:
        raise RuntimeError('Embedded PyOrigin required; external or attached COM fallback is forbidden')
    output_root = Path(__file__).resolve().parent.parent / 'validation' / 'origin-reference'
    task_path = Path(__file__).resolve().with_name('kinetics-reference.task.json')
    expected_path, expected_sha = read_task(task_path)
    return collect(po, op, output_root, expected_path, expected_sha)


if __name__ == '__main__':
    if '--self-test' in sys.argv:
        self_test()
    else:
        main()
