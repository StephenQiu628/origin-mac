//! Rust counterpart of our narrow opjuIndexedStrings.ts decoder. Reads only the
//! dataset-owned property envelope, with no name/proximity lookup or evaluation.
use super::Cell;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IndexedStringCellSource {
    pub row_index: usize,
    pub index: usize,
    pub index_source_offset: usize,
    pub index_source_length: usize,
    pub pool_decoded_offset: usize,
    pub pool_byte_length: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IndexedStringStorage {
    pub extension_offset: usize,
    pub extension_end: usize,
    pub pool_source_offset: usize,
    pub pool_source_length: usize,
    pub pool_expanded_length: usize,
    pub reference_rows: Vec<usize>,
    pub cells: Vec<IndexedStringCellSource>,
}

struct Cursor<'a> { bytes: &'a [u8], pos: usize, end: usize }
impl<'a> Cursor<'a> {
    fn take(&mut self, size: usize) -> Result<&'a [u8], &'static str> {
        let end = self.pos.checked_add(size).ok_or("indexed-string size overflow")?;
        if end > self.end { return Err("indexed-string size exceeds its envelope"); }
        let value = self.bytes.get(self.pos..end).ok_or("truncated indexed-string bytes")?;
        self.pos = end; Ok(value)
    }
    fn byte(&mut self) -> Result<u8, &'static str> { Ok(self.take(1)?[0]) }
    fn read(&mut self) -> Result<usize, &'static str> {
        let mut n = 0u64;
        for i in 0..5 {
            let b = self.byte()?;
            n += u64::from(b & 127) << (i * 7);
            if b & 128 == 0 {
                if i > 0 && b == 0 { return Err("noncanonical indexed-string integer"); }
                return usize::try_from(n).map_err(|_| "indexed-string integer overflow");
            }
        }
        Err("oversized indexed-string integer")
    }
    fn u32(&mut self) -> Result<usize, &'static str> {
        Ok(u32::from_le_bytes(self.take(4)?.try_into().unwrap()) as usize)
    }
}

fn read_u32(data: &[u8], offset: usize) -> Result<usize, &'static str> {
    let bytes = data.get(offset..offset+4).ok_or("truncated property header")?;
    Ok(u32::from_le_bytes(bytes.try_into().unwrap()) as usize)
}

/// Standard bounded LZ4 block decoding; overlapping matches copy one byte at a
/// time, exactly as the TS decoder. No allocation exceeds the property budget.
fn inflate_lz4(src: &[u8], expected: usize) -> Result<Vec<u8>, &'static str> {
    if expected > 65536 || src.len() > 65536 { return Err("LZ4 budget exceeded"); }
    let mut input = Cursor { bytes: src, pos: 0, end: src.len() };
    let mut output = Vec::with_capacity(expected);
    while input.pos < input.end {
        let token = input.byte()?;
        let mut literals = (token >> 4) as usize;
        if literals == 15 { loop { let b = input.byte()? as usize; literals += b; if b != 255 { break; } } }
        if literals > expected - output.len() { return Err("LZ4 literal exceeds output"); }
        output.extend_from_slice(input.take(literals)?);
        if input.pos == input.end { break; }
        let raw_offset = input.take(2)?;
        let offset = u16::from_le_bytes(raw_offset.try_into().unwrap()) as usize;
        if offset == 0 || offset > output.len() { return Err("invalid LZ4 match offset"); }
        let mut count = (token & 15) as usize + 4;
        if token & 15 == 15 { loop { let b = input.byte()? as usize; count += b; if b != 255 { break; } } }
        if count > expected - output.len() { return Err("LZ4 match exceeds output"); }
        for _ in 0..count { output.push(output[output.len()-offset]); }
    }
    if output.len() != expected { return Err("LZ4 output length mismatch"); }
    Ok(output)
}

struct Property { raw: Vec<u8>, offset: usize, length: usize }

pub(super) fn decode(bytes: &[u8], data_offset: usize, data_end: usize, capacity: usize, count: usize)
    -> Result<(Vec<Cell>, IndexedStringStorage), &'static str>
{
    if data_offset >= data_end || data_end > bytes.len() || capacity == 0 || capacity > 65536 || count > capacity {
        return Err("unsupported indexed-string bounds");
    }
    let mut packet = Cursor { bytes, pos: data_offset, end: data_end };
    if packet.byte()? != 4 || packet.read()? != capacity || packet.byte()? != 255 || packet.byte()? != 255
        || packet.read()? != capacity || packet.read()? != 1 || packet.read()? != 2*capacity-1 {
        return Err("unsupported indexed-string segment grammar");
    }
    let mut sources = Vec::with_capacity(capacity);
    for row_index in 0..capacity {
        let offset = packet.pos; let index = packet.read()?;
        sources.push(IndexedStringCellSource { row_index, index, index_source_offset: offset,
            index_source_length: packet.pos-offset, pool_decoded_offset: 0, pool_byte_length: 0 });
    }
    if packet.byte()? != 0xce || packet.byte()? != 0xfa || packet.pos != data_end { return Err("indexed-string packet tail mismatch"); }
    let mut outer = Cursor { bytes, pos: data_end, end: bytes.len() };
    let size = outer.read()?; let start = outer.pos;
    let end = start.checked_add(size).ok_or("property size overflow")?;
    if !(2..=65536).contains(&size) || bytes.get(end) != Some(&10) { return Err("invalid dataset-owned property envelope"); }
    let mut input = Cursor { bytes, pos: start, end };
    if input.byte()? != 1 { return Err("unsupported property version"); }
    let mut found = BTreeMap::new();
    while input.pos < end && bytes[input.pos] != 0 {
        let name_size = input.read()?;
        if name_size & 1 == 0 || name_size > 255 { return Err("unsupported property-name encoding"); }
        let name = std::str::from_utf8(input.take((name_size+1)/2)?).map_err(|_| "invalid UTF8 property name")?;
        if !["_Storage_Cell_Ref_Data_", "_MSER_STRINGS_PSET"].contains(&name) || found.contains_key(name) {
            return Err("unknown or duplicate indexed-string property");
        }
        if input.byte()? != 5 || input.byte()? != 1 { return Err("unsupported binary-property encoding"); }
        let stored_size = input.read()?;
        if !(5..=65536).contains(&stored_size) || input.byte()? != 0 { return Err("invalid compressed-property size/flag"); }
        let expanded = input.u32()?;
        if !(4..=65536).contains(&expanded) { return Err("invalid expanded property size"); }
        let offset = input.pos; let compressed = input.take(stored_size-4)?;
        let raw = inflate_lz4(compressed, expanded)?;
        found.insert(name.to_owned(), Property { raw, offset, length: compressed.len() });
    }
    if input.byte()? != 0 || input.pos != end || found.len() != 2 { return Err("property terminator/count mismatch"); }
    let pool = found.get("_MSER_STRINGS_PSET").ok_or("missing string pool")?;
    let signature = [0x77, 0x11, 0x11, 0x11, 2, 0, 1, 0, 4, 0, 0, 0, 8, 0, 0, 0];
    if pool.raw.len() < 28 || !pool.raw.starts_with(&signature) { return Err("unknown string-pool signature"); }
    let text_size = read_u32(&pool.raw, 16)?; let string_count = read_u32(&pool.raw, 20)?;
    let text_end = 24usize.checked_add(text_size).ok_or("pool size overflow")?;
    if string_count == 0 || string_count > 65536 || text_end.checked_add(4) != Some(pool.raw.len())
        || read_u32(&pool.raw, text_end)? != 0 { return Err("invalid string-pool size/count/footer"); }
    let mut strings = BTreeMap::new(); let mut p = 24;
    while p < text_end {
        let start = p;
        while p < text_end && pool.raw[p] != 0 { p += 1; }
        if p == text_end { return Err("unterminated pooled string"); }
        let value = std::str::from_utf8(&pool.raw[start..p]).map_err(|_| "invalid UTF8 pooled string")?;
        strings.insert(start-23, (value.to_owned(), start, p-start+1)); p += 1;
    }
    if strings.len() != string_count { return Err("string-pool entry count mismatch"); }
    let mut values = Vec::with_capacity(capacity); let mut mapped_references = Vec::new();
    for source in &mut sources {
        let (value, offset, length) = strings.get(&source.index).ok_or("string index is not a declared start")?;
        source.pool_decoded_offset = *offset; source.pool_byte_length = *length;
        if value.starts_with("cell://") { mapped_references.push(source.row_index); }
        values.push(Cell::Text(value.clone()));
    }
    let references = &found.get("_Storage_Cell_Ref_Data_").ok_or("missing reference rows")?.raw;
    if references.len() < 12 { return Err("truncated reference property"); }
    let reference_count = read_u32(references, 4)?;
    if read_u32(references, 0)? != 0 || reference_count > capacity || references.len() != 12+reference_count*24
        || read_u32(references, references.len()-4)? != 0 { return Err("invalid reference property bounds"); }
    let mut reference_rows = Vec::new();
    for i in 0..reference_count {
        let offset = 8+i*24; let row = read_u32(references, offset+8)?; let kind = read_u32(references, offset+12)?;
        if read_u32(references, offset)? != 16 || read_u32(references, offset+4)? != 0x1902 || row >= capacity
            || ![0xfffffc19, 0xfffffc1a].contains(&kind) || reference_rows.contains(&row) { return Err("unsupported reference entry"); }
        reference_rows.push(row);
    }
    let mut ordered = reference_rows.clone(); ordered.sort_unstable();
    if ordered != mapped_references { return Err("indices and explicit reference rows disagree"); }
    sources.truncate(count); reference_rows.retain(|&row| row < count);
    Ok((values, IndexedStringStorage { extension_offset: data_end, extension_end: end+1,
        pool_source_offset: pool.offset, pool_source_length: pool.length, pool_expanded_length: pool.raw.len(),
        reference_rows, cells: sources }))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn varint(mut n: usize) -> Vec<u8> {
        let mut result = Vec::new();
        loop { let b = (n & 127) as u8; n >>= 7; result.push(b | if n > 0 { 128 } else { 0 }); if n == 0 { return result; } }
    }
    fn u32s(values: &[u32]) -> Vec<u8> { values.iter().flat_map(|v| v.to_le_bytes()).collect() }
    fn literal(raw: &[u8]) -> Vec<u8> {
        let mut result = vec![(raw.len().min(15) << 4) as u8];
        if raw.len() >= 15 { let mut n = raw.len()-15; while n >= 255 { result.push(255); n -= 255; } result.push(n as u8); }
        result.extend(raw); result
    }
    fn property(name: &str, raw: &[u8]) -> Vec<u8> {
        let compressed = literal(raw); let mut result = varint(name.len()*2-1);
        result.extend(name.as_bytes()); result.extend([5, 1]); result.extend(varint(compressed.len()+4));
        result.push(0); result.extend((raw.len() as u32).to_le_bytes()); result.extend(compressed); result
    }
    fn fixture(values: &[&str], reference_rows: &[usize], duplicate: bool) -> (Vec<u8>, usize) {
        let mut heap = Vec::new(); let mut starts = BTreeMap::new();
        for value in values.iter().rev() { starts.insert(*value, heap.len()+1); heap.extend(value.as_bytes()); heap.push(0); }
        let mut pool = u32s(&[0x11111177, 0x00010002, 4, 8, heap.len() as u32, values.len() as u32]);
        pool.extend(heap); pool.extend([0;4]);
        let mut refs = u32s(&[0, reference_rows.len() as u32]);
        for &row in reference_rows { refs.extend(u32s(&[16, 0x1902, row as u32, 0xfffffc19, 1875, 0])); }
        refs.extend([0;4]);
        let mut props = vec![1]; props.extend(property("_Storage_Cell_Ref_Data_", &refs));
        props.extend(property("_MSER_STRINGS_PSET", &pool));
        if duplicate { props.extend(property("_MSER_STRINGS_PSET", &pool)); }
        props.push(0);
        let mut bytes = vec![0;5]; bytes.push(4); bytes.extend(varint(values.len())); bytes.extend([255,255]);
        bytes.extend(varint(values.len())); bytes.push(1); bytes.extend(varint(2*values.len()-1));
        for value in values { bytes.extend(varint(starts[value])); }
        bytes.extend([0xce, 0xfa]); let data_end = bytes.len();
        bytes.extend(varint(props.len())); bytes.extend(props); bytes.push(10); (bytes, data_end)
    }
    #[test]
    fn lz4_literals_overlap_and_rejects_damage() {
        assert_eq!(inflate_lz4(&[0x40, b'A', b'B', b'C', b'D', 4, 0], 8).unwrap(), b"ABCDABCD");
        assert!(inflate_lz4(&[0x40, b'A', b'B', b'C', b'D', 0, 0], 8).is_err());
        assert!(inflate_lz4(&[0xf0, 255], 16).is_err());
        assert!(inflate_lz4(&[0x40, b'A'], 4).is_err());
        assert!(inflate_lz4(&literal(b"abc"), 4).is_err());
        assert!(inflate_lz4(&[], 65537).is_err());
    }
    #[test]
    fn indices_not_heap_order_determine_strings_and_raw_links() {
        let values = ["绘图", "cell://[Book3]FitLinear1!Notes.Equation", "斜率"];
        let (bytes, end) = fixture(&values, &[1], false);
        let (cells, storage) = decode(&bytes, 5, end, 3, 3).unwrap();
        assert_eq!(cells, values.iter().map(|v| Cell::Text(v.to_string())).collect::<Vec<_>>());
        assert_eq!(storage.reference_rows, [1]); assert_eq!(storage.cells[2].pool_decoded_offset, 24);
        assert_eq!(storage.extension_end, bytes.len());
        let (_, trimmed) = decode(&bytes, 5, end, 3, 1).unwrap();
        assert_eq!(trimmed.cells.len(), 1); assert!(trimmed.reference_rows.is_empty());
    }
    #[test]
    fn large_property_lengths_and_indices_are_varints() {
        let long = "x".repeat(160); let values = ["绘图", "cell://r", long.as_str()];
        let (bytes, end) = fixture(&values, &[1], false);
        let (cells, storage) = decode(&bytes, 5, end, 3, 3).unwrap();
        assert_eq!(cells[2], Cell::Text(long)); assert!(storage.pool_source_length > 127);
        assert!(storage.cells[0].index_source_length > 1);
    }
    #[test]
    fn rejects_mid_string_indices_and_mismatched_or_duplicate_references() {
        let values = ["绘图", "cell://r", "斜率"];
        let (mut bytes, end) = fixture(&values, &[1], false);
        bytes[12] = 2; // First index in a three-row packet.
        assert!(decode(&bytes, 5, end, 3, 3).is_err());
        for rows in [vec![0], vec![1,1]] {
            let (bytes, end) = fixture(&values, &rows, false);
            assert!(decode(&bytes, 5, end, 3, 3).is_err());
        }
    }
    #[test]
    fn rejects_duplicate_pool_and_nearby_heap_outside_declared_envelope() {
        let values = ["绘图", "cell://r", "斜率"];
        let (bytes, end) = fixture(&values, &[1], true);
        assert!(decode(&bytes, 5, end, 3, 3).is_err());
        let (mut bytes, end) = fixture(&values, &[1], false);
        let tail = bytes[end..].to_vec(); bytes.truncate(end); bytes.extend([2,1,0,10]); bytes.extend(tail);
        assert!(decode(&bytes, 5, end, 3, 3).is_err());
    }
    #[test]
    fn rejects_every_truncation_of_a_valid_attached_pool() {
        let (bytes, end) = fixture(&["绘图", "cell://r", "斜率"], &[1], false);
        for n in 0..bytes.len() { assert!(decode(&bytes[..n], 5, end, 3, 3).is_err(), "accepted truncation at {n}"); }
    }
    #[test]
    fn preserves_bom_text_and_rejects_invalid_utf8() {
        let values = ["\u{feff}绘图", "cell://r", "斜率"];
        let (bytes, end) = fixture(&values, &[1], false);
        assert_eq!(decode(&bytes, 5, end, 3, 3).unwrap().0[0], Cell::Text(values[0].to_string()));
        let mut corrupt = bytes.clone();
        let p = corrupt.windows(3).position(|w| w == [0xe7, 0xbb, 0x98]).unwrap();
        corrupt[p] = 255;
        assert!(decode(&corrupt, 5, end, 3, 3).is_err());
    }
    #[test]
    fn rejects_noncanonical_index_and_capacity_over_budget() {
        let (mut bytes, end) = fixture(&["绘图", "cell://r", "斜率"], &[1], false);
        bytes[12] |= 128; bytes.insert(13, 0);
        assert!(decode(&bytes, 5, end+1, 3, 3).is_err());
        assert!(decode(&bytes, 5, end+1, 65537, 3).is_err());
    }
}
