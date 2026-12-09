//! Find code that references a given address.
//!
//! The locator trick both gate-openers and mod loaders rely on is: find a string,
//! then find the function that references it. Fixed offsets break on every
//! rebuild; a cross-reference survives as long as the string does.
//!
//! This resolves the narrow, common case — an `lea reg, [rip + disp32]` pointing
//! at the target. That is how compiled Rust and C++ load a string address, so it
//! covers the overwhelming majority of string references without pulling in a
//! full disassembler.
//!
//! It does not handle: references through a register, references stored in a
//! vtable, or a string reached only via a different instruction form. Those
//! would need real decoding, and this module says so rather than pretending.

/// `lea r64, [rip + disp32]` is `REX.W 8D modrm disp32` with `modrm.rm == 101`
/// (RIP-relative) and `mod == 00` (no base, no index).
///
/// `modrm` therefore takes one of these eight values depending on the
/// destination register; REX.R extends them to r8–r15 with the same low bits.
const MODRM_RIP_LEA: [u8; 8] = [0x05, 0x0D, 0x15, 0x1D, 0x25, 0x2D, 0x35, 0x3D];

/// Length of the instruction we recognise.
pub const INSN_LEN: usize = 7;

/// A reference found in code.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Xref {
    /// Address of the instruction itself.
    pub instruction: u64,
    /// The address it loads — should equal the target that was searched for.
    pub target: u64,
}

/// True when `code[at..]` looks like a RIP-relative `lea`.
fn is_rip_lea(code: &[u8], at: usize) -> bool {
    let Some(&rex) = code.get(at) else { return false };
    let Some(&opcode) = code.get(at + 1) else { return false };
    let Some(&modrm) = code.get(at + 2) else { return false };

    // REX.W (0x48) with the W bit set; 0x48..=0x4F also allows R/B/X/R bits.
    let rex_w = (0x48..=0x4F).contains(&rex);
    let opcode_8d = opcode == 0x8D;
    let rip_relative = MODRM_RIP_LEA.contains(&modrm);

    rex_w && opcode_8d && rip_relative
}

/// Scan `code`, which was loaded at `code_base`, for `lea` instructions that
/// resolve to `target`.
pub fn find_refs_to(code: &[u8], code_base: u64, target: u64) -> Vec<Xref> {
    let mut hits = Vec::new();

    if code.len() < INSN_LEN {
        return hits;
    }

    for at in 0..=(code.len() - INSN_LEN) {
        if !is_rip_lea(code, at) {
            continue;
        }

        let disp = i32::from_le_bytes([
            code[at + 3],
            code[at + 4],
            code[at + 5],
            code[at + 6],
        ]) as i64;

        // RIP points at the end of the instruction.
        let instruction = code_base + at as u64;
        let resolved = (instruction as i64).wrapping_add(INSN_LEN as i64).wrapping_add(disp) as u64;

        if resolved == target {
            hits.push(Xref { instruction, target: resolved });
        }
    }

    hits
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Build `lea rax, [rip + offset_to(target)]` at `at`.
    fn lea_to(at: u64, target: u64) -> [u8; INSN_LEN] {
        let next = at + INSN_LEN as u64;
        let disp = (target as i64 - next as i64) as i32;
        let d = disp.to_le_bytes();
        [0x48, 0x8D, 0x05, d[0], d[1], d[2], d[3]]
    }

    #[test]
    fn finds_a_forward_reference() {
        let base = 0x1000u64;
        let target = 0x2000u64; // inside the code buffer's notional range

        let mut code = vec![0x90u8; 64]; // nop padding
        // The displacement is relative to where the instruction actually sits.
        let insn = lea_to(base + 16, target);
        code[16..16 + INSN_LEN].copy_from_slice(&insn);

        let hits = find_refs_to(&code, base, target);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].instruction, base + 16);
        assert_eq!(hits[0].target, target);
    }

    #[test]
    fn finds_a_backward_reference() {
        let base = 0x4000u64;
        let target = 0x1000u64;

        let mut code = vec![0x90u8; 64];
        let insn = lea_to(base + 32, target);
        code[32..32 + INSN_LEN].copy_from_slice(&insn);

        let hits = find_refs_to(&code, base, target);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].instruction, base + 32);
    }

    #[test]
    fn ignores_references_to_other_addresses() {
        let base = 0x1000u64;
        let mut code = vec![0x90u8; 64];
        let other = lea_to(base, 0x9999);
        code[0..INSN_LEN].copy_from_slice(&other);

        assert!(find_refs_to(&code, base, 0x2000).is_empty());
    }

    #[test]
    fn rejects_non_lea_instructions() {
        // 0x48 0x8B 0x05 is `mov rax, [rip + disp]`, not a lea.
        let mut code = vec![0x48u8, 0x8B, 0x05, 0, 0, 0, 0];
        code.extend_from_slice(&[0x90; 16]);
        assert!(find_refs_to(&code, 0x1000, 0x1007).is_empty());
    }

    #[test]
    fn handles_a_short_buffer() {
        assert!(find_refs_to(&[], 0, 0).is_empty());
        assert!(find_refs_to(&[0x48, 0x8D], 0, 0).is_empty());
    }

    #[test]
    fn recognises_every_destination_register() {
        let base = 0x1000u64;
        for &modrm in &MODRM_RIP_LEA {
            let target = 0x5000u64;
            let next = base + INSN_LEN as u64;
            let disp = ((target as i64) - (next as i64)) as i32;
            let d = disp.to_le_bytes();
            let mut code = vec![0x90u8; 32];
            code[0..7].copy_from_slice(&[0x48, 0x8D, modrm, d[0], d[1], d[2], d[3]]);

            let hits = find_refs_to(&code, base, target);
            assert_eq!(hits.len(), 1, "modrm {modrm:#04x} should match");
        }
    }
}
