//! Compact evidence output without an additional JSON dependency.
use opju_core::parse_opju_bytes;
fn main() {
    let path = std::env::args().nth(1).expect("usage: inspect input.opju");
    let parsed = parse_opju_bytes(&std::fs::read(path).expect("read input"));
    let mut hash = 0xcbf29ce484222325u64;
    let mut numeric = 0;
    for dataset in &parsed.datasets {
        for value in dataset.values.iter().flatten() {
            numeric += 1;
            for byte in value.to_le_bytes() { hash = (hash ^ byte as u64).wrapping_mul(0x100000001b3); }
        }
    }
    println!("columns={} numeric={} text={} unresolved={} fpc_blocks={} numeric_fnv1a64={:016x}",
        parsed.datasets.len(), numeric,
        parsed.datasets.iter().map(|d| d.text_values.len()).sum::<usize>(),
        parsed.datasets.iter().map(|d| d.unresolved_rows.len()).sum::<usize>(),
        parsed.datasets.iter().map(|d| d.fpc_blocks).sum::<usize>(), hash);
}
