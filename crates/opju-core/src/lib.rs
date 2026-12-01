use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParsedDataset {
    pub book: String,
    pub col_name: String,
    pub offset: usize,
    pub capacity: usize,
    pub count: usize,
    pub values: Vec<Option<f64>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpjuParseSummary {
    pub magic_header: String,
    pub file_size: usize,
    pub datasets: Vec<ParsedDataset>,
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
    if p_log2 > 20 {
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
            if !num.is_finite() || (num < -1e-299 && num > -1.24e-300) {
                out.push(None);
            } else {
                out.push(Some(num));
            }
            i += 1;
        }
    }

    Some((out, pos))
}

fn extract_ascii_name_before(data: &[u8], pos: usize) -> Option<String> {
    let start = pos.saturating_sub(96);
    for p in (start + 1..pos).rev() {
        let len = data[p - 1] as usize;
        if (2..=48).contains(&len) && p + len <= pos {
            let slice = &data[p..p + len];
            if slice.iter().all(|&b| {
                b.is_ascii_alphanumeric() || b == b'_' || b == b'.' || b == b'-'
            }) {
                return String::from_utf8(slice.to_vec()).ok();
            }
        }
    }
    None
}

pub fn parse_opju_bytes(data: &[u8]) -> OpjuParseSummary {
    let first_nl = data.iter().position(|&b| b == b'\n').unwrap_or(32.min(data.len()));
    let magic_header = String::from_utf8_lossy(&data[..first_nl]).trim().to_string();

    let mut datasets = Vec::new();
    let mut i = 0x40usize.min(data.len());
    let mut seen_offsets = std::collections::HashSet::new();

    while i + 12 < data.len() {
        if data[i] == 0xff && data[i + 1] == 0xff {
            let mut found_header = None;
            for back in 2..=5 {
                if i >= back {
                    let h_start = i - back;
                    if data[h_start] == 0x05 {
                        if let Some((cap, next)) = read_uleb128(data, h_start + 1) {
                            if next == i && (1..=2_000_000).contains(&cap) {
                                found_header = Some((h_start, cap));
                                break;
                            }
                        }
                    }
                }
            }

            if let Some((h_start, cap)) = found_header {
                if !seen_offsets.contains(&h_start) {
                    if let Some((cnt, p1)) = read_uleb128(data, i + 2) {
                        if cnt >= 1 && cnt <= cap + 1024 {
                            if let Some((_, p2)) = read_uleb128(data, p1) {
                                if let Some((_, p3)) = read_uleb128(data, p2) {
                                    if let Some((values, end_pos)) =
                                        decompress_fpc_doubles(data, p3, cnt)
                                    {
                                        seen_offsets.insert(h_start);
                                        let raw_name = extract_ascii_name_before(data, h_start)
                                            .unwrap_or_else(|| format!("Book1_Col{}", datasets.len() + 1));
                                        let (book, col_name) = match raw_name.rsplit_once('_') {
                                            Some((b, c)) if !b.is_empty() && !c.is_empty() => {
                                                (b.to_string(), c.to_string())
                                            }
                                            _ => ("Book1".to_string(), raw_name),
                                        };
                                        datasets.push(ParsedDataset {
                                            book,
                                            col_name,
                                            offset: h_start,
                                            capacity: cap,
                                            count: cnt,
                                            values,
                                        });
                                        i = end_pos.saturating_sub(1);
                                        continue;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        i += 1;
    }

    OpjuParseSummary {
        magic_header,
        file_size: data.len(),
        datasets,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn test_parse_real_opju_samples_if_present() {
        let sample_path = Path::new("/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/5d5948c2-7139-4d9a-9641-6ed083147ef8/scratch/opju_samples/Extended_Data_Fig_6.opju");
        if sample_path.exists() {
            let bytes = std::fs::read(sample_path).expect("read sample");
            let summary = parse_opju_bytes(&bytes);
            assert!(summary.magic_header.starts_with("CPYU"));
            assert!(!summary.datasets.is_empty(), "should extract FPC datasets");
            let first = &summary.datasets[0];
            assert_eq!(first.book, "SE");
            assert_eq!(first.col_name, "A");
            assert_eq!(first.values[0], Some(0.5));
            assert_eq!(first.values[1], Some(1.0));
        }
    }

    #[test]
    fn test_parse_eis_opju_sample_if_present() {
        let sample_path = Path::new("/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/5d5948c2-7139-4d9a-9641-6ed083147ef8/scratch/opju_samples/2019-06-27_pp_rh_EIS.opju");
        if sample_path.exists() {
            let bytes = std::fs::read(sample_path).expect("read EIS sample");
            let summary = parse_opju_bytes(&bytes);
            assert!(summary.magic_header.starts_with("CPYU"));
            assert!(!summary.datasets.is_empty());
        }
    }
}
