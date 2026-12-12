//! Conservative native OPJU subset. No vendor code, fabricated values or write support.
//! Algorithm/evidence references and reproducible fixture details: docs/opju-parser-evidence.md.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
mod indexed_strings;
pub use indexed_strings::{IndexedStringCellSource, IndexedStringStorage};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParsedDataset {
    pub book: String,
    pub col_name: String,
    pub raw_name: String,
    pub sheet_index: usize,
    pub offset: usize,
    pub data_offset: usize,
    pub data_end: usize,
    pub capacity: usize,
    pub count: usize,
    pub first_row: usize,
    /// Numeric view retained for existing native consumers. Text is in text_values.
    pub values: Vec<Option<f64>>,
    pub text_values: BTreeMap<usize, String>,
    pub unresolved_rows: Vec<usize>,
    pub fpc_blocks: usize,
    pub warnings: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub indexed_string_storage: Option<IndexedStringStorage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpjuParseSummary {
    pub magic_header: String,
    pub file_size: usize,
    pub datasets: Vec<ParsedDataset>,
    pub warnings: Vec<String>,
}

fn read_uleb128(data: &[u8], start: usize) -> Option<(usize, usize)> {
    let mut val: usize = 0;
    let mut shift: u32 = 0;
    let mut pos = start;
    for _ in 0..8 {
        let b = *data.get(pos)?;
        pos += 1;
        val |= ((b & 0x7f) as usize) << shift;
        if (b & 0x80) == 0 {
            return Some((val, pos));
        }
        shift += 7;
    }
    None
}

/// Burtscher-Ratanaworabhan FPC 64-bit IEEE-754 double-precision lossless decompression.
pub fn decompress_fpc_doubles(
    data: &[u8],
    start: usize,
    count: usize,
) -> Option<(Vec<Option<f64>>, usize)> {
    if start >= data.len() || count == 0 || count > 2_000_000 {
        return None;
    }
    let mut pos = start;
    let p_log2 = *data.get(pos)?;
    pos += 1;
    if !(1..=20).contains(&p_log2) {
        return None;
    }

    let size = 1usize << p_log2;
    let mask = size - 1;
    let mut fcm = vec![0u64; size];
    let mut dfcm = vec![0u64; size];
    let mut fcm_hash: usize = 0;
    let mut dfcm_hash: usize = 0;
    let mut last_val: u64 = 0;

    let mut out = Vec::with_capacity(count);
    let mut i = 0usize;

    while i < count {
        let code_byte = *data.get(pos)?;
        pos += 1;
        let nibbles = [code_byte & 0x0f, (code_byte >> 4) & 0x0f];

        for nib in nibbles {
            if i >= count {
                break;
            }
            let mut bcount = (nib & 0x07) as usize;
            if bcount >= 4 {
                bcount += 1;
            }
            if pos + bcount > data.len() {
                return None;
            }

            let mut raw: u64 = 0;
            for k in 0..bcount {
                raw |= (data[pos + k] as u64) << (8 * k);
            }
            pos += bcount;

            let pred = if (nib & 0x08) != 0 {
                dfcm[dfcm_hash].wrapping_add(last_val)
            } else {
                fcm[fcm_hash]
            };
            let val = pred ^ raw;

            fcm[fcm_hash] = val;
            fcm_hash = ((fcm_hash << 6) ^ ((val >> 48) as usize)) & mask;

            let diff = val.wrapping_sub(last_val);
            dfcm[dfcm_hash] = diff;
            dfcm_hash = ((dfcm_hash << 2) ^ ((diff >> 40) as usize)) & mask;
            last_val = val;

            let num = f64::from_le_bytes(val.to_le_bytes());
            if !num.is_finite() || num == -1.23456789e-300 {
                out.push(None);
            } else {
                out.push(Some(num));
            }
            i += 1;
        }
    }

    Some((out, pos))
}

/// Only the independently verified short zero-run subset; extensions fail closed.
fn decode_short_zero_run(src: &[u8], expected: usize) -> Option<Vec<u8>> {
    if expected > 65_536 { return None; }
    let mut out = Vec::with_capacity(expected);
    let mut p = 0;
    while p < src.len() {
        let token = src[p]; p += 1;
        if token == 0 || token >= 0xc0 { return None; }
        let n = if token < 128 { token as usize } else { (token as usize & 127) + 3 };
        if out.len() + n > expected { return None; }
        if token < 128 {
            out.extend_from_slice(src.get(p..p+n)?); p += n;
        } else { out.resize(out.len()+n, 0); }
    }
    (out.len() == expected).then_some(out)
}

fn u64_le(data: &[u8], p: usize) -> Option<u64> {
    Some(u64::from_le_bytes(data.get(p..p+8)?.try_into().ok()?))
}
fn i32_le(data: &[u8], p: usize) -> Option<i32> {
    Some(i32::from_le_bytes(data.get(p..p+4)?.try_into().ok()?))
}
fn split_name(name: &str) -> Option<(String, String, usize)> {
    let (book, rest) = name.rsplit_once('_')?;
    if book.is_empty() || rest.is_empty() || name.chars().any(char::is_control) { return None; }
    let (column, sheet) = match rest.rsplit_once('@') {
        Some((c, index)) => (c, index.parse::<usize>().ok()?),
        None => (rest, 1),
    };
    if column.is_empty() || sheet == 0 { return None; }
    Some((book.to_owned(), column.to_owned(), sheet))
}

#[derive(Clone, Debug, PartialEq)]
enum Cell { Number(f64), Text(String), Empty }
struct Packet<'a> { data: &'a [u8], p: usize }
impl Packet<'_> {
    fn read(&mut self) -> Result<usize, &'static str> {
        let (n, p) = read_uleb128(self.data, self.p).ok_or("truncated ULEB128")?;
        self.p = p; Ok(n)
    }
    fn scalar(&mut self) -> Result<Cell, &'static str> {
        let tag = *self.data.get(self.p).ok_or("truncated scalar")?; self.p += 1;
        let width = match tag { 0x50 => 8, 0x64 | 0x65 => 0, 0x1a => 2, 0x2c => 4, _ => return Err("unsupported scalar") };
        let raw = self.data.get(self.p..self.p+width).ok_or("truncated scalar payload")?;
        self.p += width;
        if tag == 0x64 { return Ok(Cell::Number(0.0)); }
        if tag == 0x65 { return Ok(Cell::Empty); }
        // 1a/2c/50 carry the high 2/4/8 bytes of a little-endian double.
        // The omitted low bytes are zero, not the bytes of an f32.
        let mut bits = [0u8; 8];
        bits[8-width..].copy_from_slice(raw);
        let value = f64::from_le_bytes(bits);
        Ok(if value.is_finite() && value != -1.23456789e-300 { Cell::Number(value) } else { Cell::Empty })
    }
    fn text(&mut self) -> Result<Cell, &'static str> {
        let length = self.read()?;
        // A zero-length value in the text branch is typed empty text, not a
        // numeric missing marker. Preserve that storage distinction.
        if length == 0 { return Ok(Cell::Text(String::new())); }
        let end = self.p.checked_add(length).ok_or("text length overflow")?;
        let raw = self.data.get(self.p..end).ok_or("text crosses packet boundary")?;
        let value = std::str::from_utf8(raw).map_err(|_| "invalid UTF-8 cell")?;
        self.p = end; Ok(Cell::Text(value.to_owned()))
    }
}

fn decode_packet(data: &[u8], capacity: usize) -> Result<(Vec<Cell>, usize), &'static str> {
    let (cells, blocks, consumed) = decode_packet_prefix(data, capacity, usize::MAX)?;
    if consumed != data.len() { return Err("packet length mismatch"); }
    Ok((cells, blocks))
}

/// Consume exactly the declared capacity, including inactive rows. Inline
/// packets have no byte count and can contain CE FA inside an FPC residual,
/// so the trailer is checked only at the cursor derived from the run grammar.
fn decode_packet_prefix(data: &[u8], capacity: usize, mut repeat_budget: usize)
    -> Result<(Vec<Cell>, usize, usize), &'static str>
{
    if data.len() < 4 { return Err("truncated packet"); }
    let mut input = Packet { data: &data[..data.len()-2], p: 0 };
    if input.data.first() != Some(&5) { return Err("compact integer/index encoding not supported"); }
    input.p = 1;
    if input.read()? != capacity { return Err("header and packet capacity mismatch"); }
    let mut cells = Vec::with_capacity(capacity);
    let mut blocks = 0;
    while cells.len() < capacity {
        let marker = input.data.get(input.p..input.p+2).ok_or("truncated segment marker")?;
        input.p += 2;
        if marker == [0, 0] { cells.push(input.scalar()?); continue; }
        if marker != [255, 255] { return Err("unknown segment marker"); }
        let count = input.read()?;
        let kind = input.read()?;
        if count == 0 || count > capacity-cells.len() || kind > 1 { return Err("invalid segment count/type"); }
        let end_row = cells.len()+count;
        while cells.len() < end_row {
            let descriptor = input.read()?;
            let run = descriptor / 2 + descriptor % 2;
            if run == 0 || run > end_row-cells.len() { return Err("run crosses declared segment"); }
            if descriptor % 2 == 1 && kind == 0 {
                let (values, end) = decompress_fpc_doubles(input.data, input.p, run).ok_or("invalid or truncated FPC block")?;
                input.p = end; blocks += 1;
                cells.extend(values.into_iter().map(|v| v.map_or(Cell::Empty, Cell::Number)));
            } else if descriptor % 2 == 1 {
                for _ in 0..run { cells.push(input.text()?); }
            } else {
                let value = if kind == 1 { input.text()? } else { input.scalar()? };
                if let Cell::Text(text) = &value {
                    let copies = text.len().checked_mul(run-1).ok_or("text size overflow")?;
                    repeat_budget = repeat_budget.checked_sub(copies).ok_or("repeated text exceeds packet budget")?;
                }
                cells.extend(std::iter::repeat(value).take(run));
            }
        }
    }
    if data[input.p..input.p+2] != [0xce, 0xfa] { return Err("invalid packet ending"); }
    Ok((cells, blocks, input.p+2))
}

struct DatasetHeader {
    end: usize,
    raw_name: String,
    book: String,
    col_name: String,
    sheet_index: usize,
    capacity: usize,
    first: usize,
    count: usize,
    data_type: u16,
    element_width: u8,
}

/// Validate the header independently of its packet. A damaged next column
/// still sets a hard limit for the preceding inline column.
fn dataset_header(data: &[u8], start: usize) -> Option<DatasetHeader> {
    if data.get(start) != Some(&0x80) { return None; }
    let size = *data.get(start+1)? as usize;
    if !(1..128).contains(&size) { return None; }
    let end = start+2+size;
    let header = decode_short_zero_run(data.get(start+2..end)?, 147)?;
    let raw = &header[88..113];
    let raw = &raw[..raw.iter().position(|&b| b == 0).unwrap_or(raw.len())];
    let name = std::str::from_utf8(raw).ok()?;
    let (book, col_name, sheet_index) = split_name(name)?;
    let capacity = usize::try_from(i32_le(&header, 25)?).ok()?;
    let first = usize::try_from(i32_le(&header, 29)?).ok()?;
    let count = usize::try_from(i32_le(&header, 33)?).ok()?;
    if capacity > 2_000_000 || count < first || count > capacity { return None; }
    let data_type = u16::from_le_bytes([header[22], header[23]]);
    Some(DatasetHeader { end, raw_name: name.to_owned(), book, col_name, sheet_index,
        capacity, first, count, data_type, element_width: header[0x3d] })
}

// Independent format reference, section 3.5 (record framing and storage class):
// https://github.com/pquarterman17/quantized/blob/main/docs/origin_project_format.md
fn supports_inline_records(magic_header: &str) -> bool {
    let Some(version) = magic_header.strip_prefix("CPYUA 4.") else { return false };
    let build = version.split(char::is_whitespace).next().unwrap_or("");
    let digits = build.as_bytes();
    !digits.is_empty() && digits.iter().all(u8::is_ascii_digit)
        && (digits[0], digits.get(1).copied().unwrap_or(b'0')) < (b'3', b'3')
}

pub fn parse_opju_bytes(data: &[u8]) -> OpjuParseSummary {
    let first_nl = data.iter().take(80).position(|&b| b == b'\n').unwrap_or(32.min(data.len()));
    let mut summary = OpjuParseSummary {
        magic_header: String::from_utf8_lossy(&data[..first_nl]).trim().to_owned(),
        file_size: data.len(), datasets: Vec::new(),
        warnings: vec!["Partial OPJU recovery; original sheets names, folders, graph objects, designations, metadata and computed references are not restored. No semantic save support.".into()],
    };
    if !data.starts_with(b"CPYUA ") {
        summary.warnings.push("Unsupported file signature; no heuristic data fabricated".into());
        return summary;
    }
    let mut offset = 0usize;
    let mut budget = 0usize;
    let mut attempts = 0;
    let allow_inline = supports_inline_records(&summary.magic_header);
    while offset < data.len() {
        let start = offset; offset += 1;
        let Some(DatasetHeader { end, raw_name, book, col_name, sheet_index, capacity, first, count, data_type, element_width })
            = dataset_header(data, start) else { continue };
        offset = end;
        let inline = matches!(data.get(end..end+2), Some([0 | 10, 5]));
        let (data_offset, data_end) = if inline {
            if !allow_inline || data_type & 0x0100 == 0 || element_width != 10 { continue; }
            let limit = (end+2..data.len()).find(|&p| dataset_header(data, p).is_some()).unwrap_or(data.len());
            (end+1, limit)
        } else {
            if end+26 > data.len() || data[end] != 0x18 || u64_le(data, end+1) != Some(24) || data[end+25] != 10 { continue; }
            let Some(length) = u64_le(data, end+9).and_then(|v| usize::try_from(v).ok()) else { continue };
            let data_offset = end+26;
            if length < 4 || length > data.len()-data_offset { continue; }
            let data_end = data_offset+length;
            if data[data_end-2..data_end] != [0xce, 0xfa] { continue; }
            (data_offset, data_end)
        };
        attempts += 1;
        if budget+capacity > 5_000_000 || attempts > 10_000 {
            summary.warnings.push("Recovery stopped at resource budget (5 million capacity slots / 10000 columns)".into()); break;
        }
        budget += capacity;
        let mut record = ParsedDataset { book, col_name, raw_name, sheet_index,
            offset: start, data_offset, data_end, capacity, count, first_row: first,
            values: Vec::with_capacity(count), text_values: BTreeMap::new(), unresolved_rows: Vec::new(), fpc_blocks: 0, warnings: Vec::new(),
            indexed_string_storage: None };
        let decoded = if first != 0 {
            Err("nonzero firstRow alignment is not independently verified")
        } else if inline {
            decode_packet_prefix(&data[data_offset..data_end], capacity, 64 * 1024 * 1024)
                .map(|(cells, blocks, consumed)| {
                    record.data_end = data_offset + consumed;
                    (cells, blocks)
                })
        } else if data[data_offset] == 4 && data_type == 0x4121 {
            match indexed_strings::decode(data, data_offset, data_end, capacity, count) {
                Ok((cells, storage)) => { record.indexed_string_storage = Some(storage); Ok((cells, 0)) },
                Err(error) => Err(error),
            }
        } else {
            decode_packet(&data[data_offset..data_end], capacity)
        };
        match decoded {
            Ok((cells, blocks)) => {
                record.fpc_blocks = blocks;
                for (row, cell) in cells.into_iter().take(count).enumerate() {
                    match cell {
                        Cell::Number(value) => record.values.push(Some(value)),
                        Cell::Text(value) => { record.values.push(None); record.text_values.insert(row, value); },
                        Cell::Empty => record.values.push(None),
                    }
                }
                if record.text_values.values().any(|v| v.starts_with("cell://")) { record.warnings.push("Raw cell:// references retained, not evaluated".into()); }
            },
            Err(message) if inline => {
                // No outer length to rely on after a malformed packet. Discard
                // this candidate and resume at the independently verified header.
                summary.warnings.push(format!("Skipped invalid inline packet for {}: {message}", record.raw_name));
                offset = data_end;
                continue;
            }
            Err(message) => {
                record.values.resize(count, None);
                record.unresolved_rows.extend(0..count);
                record.warnings.push(message.into());
            },
        }
        offset = record.indexed_string_storage.as_ref().map_or(record.data_end, |storage| storage.extension_end);
        summary.datasets.push(record);
    }
    summary
}

#[cfg(test)]
mod tests {
    use super::*;
    const GOLDEN: &[u8] = &[12, 0xe7, 0x7b, 0x14, 0xae, 0x47, 0xe1, 0x7a, 0x84, 0x3f, 0xfc, 0xca, 0x4c, 0xa6, 0xdc, 0x7d, 2];
    #[test]
    fn recorded_fpc_pair_and_truncation() {
        assert_eq!(decompress_fpc_doubles(GOLDEN, 0, 2), Some((vec![Some(0.01), Some(0.010756)], GOLDEN.len())));
        for n in 0..GOLDEN.len() { assert!(decompress_fpc_doubles(&GOLDEN[..n], 0, 2).is_none()); }
        assert!(decompress_fpc_doubles(&[21, 0], 0, 1).is_none());
    }
    #[test]
    fn exact_missing_sentinel_preserves_nearby_numbers() {
        for value in [-1.23456789e-300_f64, -2e-300] {
            let mut data = vec![12, 7]; data.extend(value.to_le_bytes());
            let expected = if value == -2e-300 { Some(value) } else { None };
            assert_eq!(decompress_fpc_doubles(&data, 0, 1).unwrap().0, [expected]);
        }
    }
    #[test]
    fn zero_run_rejects_extensions_truncation_and_wrong_size() {
        assert_eq!(decode_short_zero_run(&[1, 65, 128], 4), Some(vec![65, 0, 0, 0]));
        assert!(decode_short_zero_run(&[192], 67).is_none());
        assert!(decode_short_zero_run(&[2, 65], 2).is_none());
        assert!(decode_short_zero_run(&[128], 2).is_none());
    }
    #[test]
    fn grouped_runs_preserve_verified_zero_positions() {
        let mut packet = vec![5, 4, 255, 255, 4, 0, 2, 100, 3]; packet.extend(GOLDEN);
        packet.extend([2, 100, 206, 250]);
        let (cells, blocks) = decode_packet(&packet, 4).unwrap();
        assert_eq!(blocks, 1); assert!(matches!(cells[0], Cell::Number(v) if v == 0.0));
        assert!(matches!(cells[1], Cell::Number(v) if v == 0.01));
        assert!(matches!(cells[3], Cell::Number(v) if v == 0.0));
        packet[8] = 11; assert!(decode_packet(&packet, 4).is_err());
    }
    #[test]
    fn verified_scalars_preserve_bits_and_expand_high_four_bytes() {
        for (raw, expected) in [
            (vec![0x64], Cell::Number(0.0)), (vec![0x65], Cell::Empty),
            (vec![0x1a, 0xf0, 0x3f], Cell::Number(1.0)),
            (vec![0x1a, 0x00, 0x80], Cell::Number(-0.0)),
            (vec![0x2c, 0xf0, 0x30, 0xfb, 0x40], Cell::Number(111375.0)),
            (vec![0x2c, 0xc0, 0x5c, 0x15, 0x41], Cell::Number(350000.0)),
            (vec![0x2c, 0, 0, 0xf0, 0xff], Cell::Empty),
        ] {
            let mut reader = Packet { data: &raw, p: 0 };
            let result = reader.scalar().unwrap();
            match (result, expected) {
                (Cell::Number(a), Cell::Number(b)) => assert_eq!(a.to_bits(), b.to_bits()),
                (a, b) => assert_eq!(a, b),
            }
            assert_eq!(reader.p, raw.len());
        }
        let mut truncated = Packet { data: &[0x1a, 0xf0], p: 0 };
        assert!(truncated.scalar().is_err());
        let mut truncated = Packet { data: &[0x2c, 0xf0, 0x30, 0xfb], p: 0 };
        assert!(truncated.scalar().is_err());
        let mut unsupported = Packet { data: &[0x11, 0x40], p: 0 };
        assert!(unsupported.scalar().is_err());
    }
    #[test]
    fn mixed_cells_are_not_coerced_or_evaluated() {
        let mut packet = vec![5, 4, 255, 255, 2, 0, 3]; packet.extend(GOLDEN);
        packet.extend([255, 255, 2, 1, 3, 6]); packet.extend("中文".as_bytes()); packet.extend([0, 206, 250]);
        let (cells, _) = decode_packet(&packet, 4).unwrap();
        assert!(matches!(&cells[2], Cell::Text(v) if v == "中文"));
        assert!(matches!(&cells[3], Cell::Text(v) if v.is_empty()));
        assert_eq!(split_name("实验_A@10"), Some(("实验".into(), "A".into(), 10)));
    }
    #[test]
    fn invalid_signature_never_fabricates_rows() {
        assert!(parse_opju_bytes(b"unrecognized input").datasets.is_empty());
        assert!(parse_opju_bytes(b"CPYUA 4.3683 132\n").datasets.is_empty());
    }

    fn inline_header(column: u8, capacity: u8, used: u8) -> Vec<u8> {
        // Independent synthetic header: 91 literal bytes and 56 trailing zeros.
        let mut header = [0u8; 91];
        header[0x17] = 1;
        header[0x19] = capacity;
        header[0x21] = used;
        header[0x3d] = 10;
        header[0x58..].copy_from_slice(&[b'Q', b'_', column]);
        let mut bytes = vec![0x80, 93, 91];
        bytes.extend(header);
        bytes.push(0x80 + 56 - 3);
        bytes
    }

    const LEGACY: &[u8] = b"CPYUA 4.3268 195\n";
    const ONE_ZERO: &[u8] = &[0, 5, 1, 0, 0, 0x64, 0xce, 0xfa];

    #[test]
    fn inline_fpc_residual_is_not_a_packet_trailer() {
        let mut bytes = LEGACY.to_vec();
        bytes.extend(inline_header(b'X', 4, 3));
        let start = bytes.len() + 1;
        bytes.extend([10, 5, 4, 255, 255, 3, 0, 1, 1, 7]);
        bytes.extend(0x3ff0_0000_0000_face_u64.to_le_bytes());
        bytes.extend([4, 0x2c, 0xc0, 0x5c, 0x15, 0x41]);
        bytes.extend([255, 255, 1, 1, 2, 0, 0xce, 0xfa]);
        let end = bytes.len();
        for length in 0..end {
            assert!(parse_opju_bytes(&bytes[..length]).datasets.is_empty(), "truncation at {length}");
        }
        bytes.extend([0x14, 1, 0x0b, 0xce, 0xfa, 0]);
        bytes.extend(inline_header(b'Y', 1, 1));
        bytes.extend(ONE_ZERO);
        let parsed = parse_opju_bytes(&bytes);
        assert_eq!(parsed.datasets.len(), 2);
        let x = &parsed.datasets[0];
        assert_eq!((x.data_offset, x.data_end, x.capacity, x.count, x.fpc_blocks), (start, end, 4, 3, 1));
        assert_eq!(x.values[0].unwrap().to_bits(), 0x3ff0_0000_0000_face);
        assert_eq!(&x.values[1..], &[Some(350000.0); 2]);
        assert_eq!(parsed.datasets[1].values, [Some(0.0)]);
        assert_eq!(parsed.datasets[1].data_end, bytes.len());
    }

    #[test]
    fn inline_rejects_wrong_layout_and_invalid_packet() {
        let header = inline_header(b'X', 1, 1);
        for version in ["4.33", "4.3300", "4.3683", "5.1", "4.32x", "4."] {
            let mut bytes = format!("CPYUA {version} 195\n").into_bytes();
            bytes.extend(&header);
            bytes.extend(ONE_ZERO);
            assert!(parse_opju_bytes(&bytes).datasets.is_empty(), "unexpected version {version}");
        }
        for (index, value) in [(3+0x17, 2), (3+0x3d, 8), (3+0x1d, 1), (3+0x21, 2)] {
            let mut damaged = header.clone();
            damaged[index] = value;
            assert!(parse_opju_bytes(&[LEGACY, &damaged, ONE_ZERO].concat()).datasets.is_empty());
        }
        for (index, value) in [(0, 1), (1, 4), (2, 2), (3, 1), (5, 0x12), (7, 0)] {
            let mut packet = ONE_ZERO.to_vec();
            packet[index] = value;
            let bytes = [LEGACY, &header, &packet, &[0xce, 0xfa]].concat();
            assert!(parse_opju_bytes(&bytes).datasets.is_empty());
        }
        assert!(decode_packet(&[5, 1, 0, 0, 0x64, 0xce, 0xfa, 0xce, 0xfa], 1).is_err());
    }

    #[test]
    fn inline_must_not_borrow_bytes_from_the_next_header() {
        let mut next = inline_header(b'B', 1, 1);
        // A truncated full-width scalar would consume the first eight bytes
        // of the next header and find a convincing CE FA immediately after.
        next[8..10].copy_from_slice(&[0xce, 0xfa]);
        let bytes = [LEGACY, &inline_header(b'A', 1, 1), &[0, 5, 1, 0, 0, 0x50], &next, ONE_ZERO].concat();
        let parsed = parse_opju_bytes(&bytes);
        assert_eq!(parsed.datasets.len(), 1);
        assert!(parsed.warnings.iter().any(|w| w.contains("Q_A")));
        assert_eq!(parsed.datasets[0].raw_name, "Q_B");
        assert_eq!(parsed.datasets[0].values, [Some(0.0)]);
    }

    #[test]
    fn private_xps_fixture_when_supplied() {
        let Ok(path) = std::env::var("ORIGINMAC_XPS_FIXTURE") else { eprintln!("SKIP private XPS fixture absent"); return; };
        let parsed = parse_opju_bytes(&std::fs::read(path).unwrap());
        let columns = &parsed.datasets;
        assert_eq!(columns.len(), 35);
        assert!(columns.iter().all(|d| d.unresolved_rows.is_empty()));
        assert_eq!(columns.iter().flat_map(|d| &d.values).flatten().count(), 28034);
        assert_eq!(columns.iter().map(|d| d.text_values.len()).sum::<usize>(), 2);
        assert_eq!(columns.iter().map(|d| d.fpc_blocks).sum::<usize>(), 34);
        for (name, count) in [("Book1_A", 401), ("Book1_B", 401), ("Book2_A", 1361), ("Book2_B", 1361)] {
            let column = columns.iter().find(|d| d.raw_name == name).unwrap();
            assert_eq!(column.values.len(), count);
            assert!(column.values[0].is_some() && column.values[count - 1].is_some());
        }
        // Check all numeric values without embedding private spectrum samples.
        let hash = columns.iter().flat_map(|d| &d.values).flatten()
            .flat_map(|v| v.to_le_bytes())
            .fold(0xcbf29ce484222325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x100000001b3));
        assert_eq!(hash, 0xf2dbdc94adddeb56);
    }

    #[test]
    fn private_peba_fixture_when_available() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../validation/fixtures/peba-original.opju");
        if !path.exists() { eprintln!("SKIP private PEBA fixture absent (unit tests still run)"); return; }
        let mut bytes = std::fs::read(path).unwrap();
        let parsed = parse_opju_bytes(&bytes);
        assert_eq!(parsed.datasets.len(), 206);
        assert_eq!(parsed.datasets.iter().map(|d| (&d.book, d.sheet_index)).collect::<std::collections::HashSet<_>>().len(), 24);
        assert_eq!(parsed.datasets.iter().flat_map(|d| &d.values).filter(|v| v.is_some()).count(), 17261);
        assert_eq!(parsed.datasets.iter().map(|d| d.text_values.len()).sum::<usize>(), 160);
        assert_eq!(parsed.datasets.iter().map(|d| d.unresolved_rows.len()).sum::<usize>(), 52);
        assert_eq!(parsed.datasets.iter().map(|d| d.fpc_blocks).sum::<usize>(), 135);
        assert_eq!(parsed.datasets[0].values[100], Some(14.667184));
        assert_eq!(parsed.datasets[0].values[199], Some(20000.0));
        assert_eq!(parsed.datasets[1].values[60], Some(56.049808));
        assert_eq!(parsed.datasets[1].values[61..66], [Some(0.0);5]);
        assert_eq!(parsed.datasets[1].values[66], Some(1.068902));
        bytes[318] = 255;
        let damaged = parse_opju_bytes(&bytes);
        assert_eq!(damaged.datasets.len(), 206);
        assert_eq!(damaged.datasets[0].unresolved_rows.len(), 200);
        assert_eq!(damaged.datasets[1].values[0], Some(0.23067));
    }
    #[test]
    fn private_kinetics_fixture_when_supplied() {
        let Ok(path) = std::env::var("ORIGIN_OPJU_TEST_FILE") else { eprintln!("SKIP kinetics fixture: ORIGIN_OPJU_TEST_FILE absent"); return; };
        let bytes = std::fs::read(path).unwrap();
        let parsed = parse_opju_bytes(&bytes);
        assert_eq!(parsed.datasets.len(), 67);
        let numeric = parsed.datasets.iter().flat_map(|d| &d.values).flatten();
        let mut hash = 0xcbf29ce484222325u64; let mut numeric_count = 0;
        for value in numeric { numeric_count += 1; for b in value.to_le_bytes() { hash = (hash ^ u64::from(b)).wrapping_mul(0x100000001b3); } }
        assert_eq!((numeric_count, hash), (248, 0x400290ba96eccbd7));
        assert_eq!(parsed.datasets.iter().map(|d| d.text_values.len()).sum::<usize>(), 72);
        assert_eq!(parsed.datasets.iter().map(|d| d.unresolved_rows.len()).sum::<usize>(), 0);
        let table = parsed.datasets.iter().filter(|d| d.book == "Table1").collect::<Vec<_>>();
        assert_eq!(table.len(), 2);
        assert_eq!(table.iter().map(|d| d.indexed_string_storage.as_ref().unwrap().reference_rows.len()).sum::<usize>(), 15);
        assert_eq!(table[0].text_values.get(&1).unwrap(), "绘图");
        assert_eq!(table[1].text_values.get(&0).unwrap(), "cell://[Book3]FitLinear1!Notes.Equation");
        let mut damaged = bytes.clone();
        let source = table[0].indexed_string_storage.as_ref().unwrap().cells[0].index_source_offset;
        damaged[source] = 2; // Inside the first pooled UTF-8 string, never its declared start.
        let damaged = parse_opju_bytes(&damaged);
        assert_eq!(damaged.datasets.iter().find(|d| d.raw_name == "Table1_A").unwrap().unresolved_rows, (0..9).collect::<Vec<_>>());
        assert_eq!(damaged.datasets.iter().find(|d| d.raw_name == "Table1_B").unwrap().text_values.len(), 9);
    }
}
