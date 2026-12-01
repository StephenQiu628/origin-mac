import test from 'node:test';
import assert from 'node:assert/strict';
import { withPngDpi } from '../src/core/pngResolution.ts';

const original = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jO1cAAAAASUVORK5CYII=', 'base64');
function chunks(bytes: Uint8Array) {
  const result: { name: string; data: Buffer }[] = [];
  const buffer = Buffer.from(bytes);
  for (let p = 8; p < buffer.length;) {
    const n = buffer.readUInt32BE(p);
    result.push({ name: buffer.toString('ascii', p + 4, p + 8), data: buffer.subarray(p + 8, p + 8 + n) });
    p += n + 12;
  }
  return result;
}
test('600 DPI PNG stores metre-based resolution without altering image data', () => {
  const converted = chunks(withPngDpi(original, 600));
  const phys = converted.find(c => c.name === 'pHYs')!;
  assert.equal(phys.data.readUInt32BE(0), 23622);
  assert.equal(phys.data.readUInt32BE(4), 23622);
  assert.equal(phys.data[8], 1);
  assert.deepEqual(converted.filter(c => c.name !== 'pHYs'), chunks(original));
});
test('replacing PNG resolution creates one pHYs before image data', () => {
  const converted = chunks(withPngDpi(withPngDpi(original, 96), 600));
  assert.equal(converted.filter(c => c.name === 'pHYs').length, 1);
  assert.deepEqual(converted.slice(0, 3).map(c => c.name), ['IHDR', 'pHYs', 'IDAT']);
});
test('truncated PNG and invalid resolution are rejected', () => {
  assert.throws(() => withPngDpi(original.subarray(0, 40), 600));
  assert.throws(() => withPngDpi(original, 0));
});
