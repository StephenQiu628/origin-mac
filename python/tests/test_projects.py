import copy
import math
import tempfile
import unittest
from pathlib import Path
from originmac import Project, ProjectError, ConcurrentModificationError


def sample():
    p = Project('中文工程', author='Author', metadata={'experiment':{'temperature':120}})
    sheet = p.add_workbook('Book1', title='完整标题', comments='簿注释').add_sheet('Sheet1', title='表标题')
    x = sheet.add_column('A', [0,1,2,None], title='时间', units='s', role='X')
    y = sheet.add_column('B', [0.12345678901234567,2,None,4], title='信号', units='a.u.', comments='样品', parameters=['batch1'])
    sheet.add_column('C', ['001','中文','',None], role='Label')
    p.add_graph('Graph1', sheet=sheet, x=x, y=y).add_text('图中注释')
    return p


class Projects(unittest.TestCase):
    def test_edit_roundtrip_preserves_raw_and_unknown_metadata(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = sample()
            p.data['vendorExtension'] = {'nested':[True,None,1,'中文']}
            path = p.save(Path(tmp)/'中文.omac')
            loaded = Project.load(path)
            column = loaded.workbook('Book1').sheet('Sheet1').column('B')
            original = column.original_values
            column.values = [4,3,2,1]
            column.set_metadata(units='MPa', comments='人工修改')
            loaded.save()
            result = Project.load(path)
            c = result.workbook('Book1').sheet('Sheet1').column('B')
            self.assertEqual(c.original_values, original)
            self.assertEqual(c.values, [4,3,2,1])
            self.assertEqual(result.data['vendorExtension'], p.data['vendorExtension'])
            self.assertEqual(c.data['units'], 'MPa')
            self.assertEqual(c.data['originalMetadata']['units'], 'a.u.')

    def test_various_asset_bytes_survive_and_extraction_does_not_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = sample()
            for ext in ('png','jpg','tiff','svg','pdf','eps','webp','csv'):
                raw = bytes(range(256)) + ext.encode()
                p.add_attachment_bytes(raw, 'asset.'+ext)
            path = p.save(Path(tmp)/'assets.omac')
            loaded = Project.load(path)
            for asset in loaded.data['assets']:
                wrapper = loaded.asset(asset['id'])
                self.assertEqual(wrapper.bytes, bytes(range(256))+asset['name'].split('.')[-1].encode())
            target = Path(tmp)/'extracted.bin'
            loaded.asset('asset.tiff').extract(target)
            with self.assertRaises(FileExistsError):
                loaded.asset('asset.tiff').extract(target)

    def test_corrupt_asset_is_rejected(self):
        p = sample()
        p.add_attachment_bytes(b'abcdef', 'sample.tiff')
        p.data['assets'][0]['data'] = 'YWJjZGVn'
        with self.assertRaisesRegex(ProjectError, 'SHA-256'):
            p.validate()

    def test_missing_and_unsafe_cells_do_not_become_fabricated_numbers(self):
        sheet = sample().workbook('Book1').sheet('Sheet1')
        for invalid in (math.nan, math.inf, True, {}, 2**53+1):
            with self.subTest(invalid=invalid), self.assertRaises(ProjectError):
                sheet.add_column('Invalid', [invalid])
        self.assertEqual(sheet.column('C').values, ['001','中文','',None])

    def test_broken_refs_cycles_duplicate_ids_and_new_versions_rejected(self):
        baseline = sample().data
        def duplicate(p): p['workbooks'].append(copy.deepcopy(p['workbooks'][0]))
        def missing(p): p['graphs'][0]['layers'][0]['curves'][0]['yColId'] = 'missing'
        def cycle(p): p['folders'][0]['parentId'] = p['folders'][0]['id']
        def future(p): p['schemaVersion'] = 2
        def axis(p): p['graphs'][0]['layers'][0]['xAxis'].update(scale='log10',min=0)
        for mutate in (duplicate,missing,cycle,future,axis):
            p = copy.deepcopy(baseline)
            mutate(p)
            with self.subTest(mutate=mutate.__name__), self.assertRaises(ProjectError):
                Project.from_dict(p)

    def test_legacy_migration_preserves_every_payload_field(self):
        old = sample().data
        del old['format'], old['schemaVersion'], old['assets']
        result = Project.from_dict(old)
        self.assertEqual(result.data['schemaVersion'], 1)
        for key, value in old.items():
            self.assertEqual(result.data[key], value)

    def test_concurrent_edit_is_detected_and_original_file_preserved(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = sample().save(Path(tmp)/'project.omac')
            first, second = Project.load(path), Project.load(path)
            first.data['name'] = '界面修改'
            first.save()
            before = path.read_bytes()
            with self.assertRaises(ConcurrentModificationError):
                second.save()
            self.assertEqual(path.read_bytes(), before)
            self.assertEqual(list(Path(tmp).glob('*.tmp')), [])

    def test_invalid_save_is_atomic_and_explicit_overwrite_is_required(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = sample().save(Path(tmp)/'project.omac')
            before = path.read_bytes()
            with self.assertRaises(FileExistsError):
                sample().save(path)
            p = Project.load(path)
            p.data['graphs'][0]['layers'][0]['curves'][0]['yColId'] = 'unknown'
            with self.assertRaises(ProjectError):
                p.save()
            self.assertEqual(path.read_bytes(), before)

    def test_column_from_another_sheet_cannot_silently_bind(self):
        p = sample()
        foreign = p.add_workbook('Other').add_sheet('Other').add_column('Y', [1,2])
        sheet = p.workbook('Book1').sheet('Sheet1')
        with self.assertRaises(ProjectError):
            p.graph('Graph1').add_curve(sheet, 'A', foreign)

    def test_invalid_json_has_an_actionable_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'invalid.omac'
            path.write_text('{')
            with self.assertRaises(ProjectError):
                Project.load(path)


if __name__ == '__main__':
    unittest.main()
