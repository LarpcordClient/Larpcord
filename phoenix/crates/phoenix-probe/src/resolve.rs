//! Locate Discord Phoenix's `client.access.read` in the ELF and patch it open.
//!
//! This is the Linux port of the locator used by the Windows gate opener, which
//! exists only because a fixed offset does not survive a Phoenix update. It
//! resolves the same way the original does:
//!
//! 1. `client.access.page` is the function that references the
//!    `desktop_access_gate_blocked` string.
//! 2. That page makes two calls in a row: a small stub, then the access read.
//!    The stub is `signed_in && access(..) != 2`; its own first call is the read.
//! 3. The read is patched to `mov al, 2; ret`, so it reports "granted".
//!
//! Exact function boundaries come from `.eh_frame_hdr`, which is the ELF
//! counterpart of the PE unwind data the Windows scanner relies on. Everything
//! here is read-only until [`patch_live`] is called explicitly.

use std::fs;
use std::io;

const GATE_STRING: &[u8] = b"desktop_access_gate_blocked";

/// A section of the ELF we care about.
#[derive(Debug, Clone)]
pub struct Section {
    pub name: String,
    pub addr: u64,
    pub offset: u64,
    pub size: u64,
    pub executable: bool,
}

/// A parsed ELF image plus its function table, enough to run the locator.
pub struct Image {
    pub data: Vec<u8>,
    pub sections: Vec<Section>,
    /// (start, end) pairs, sorted by start.
    pub functions: Vec<(u64, u64)>,
}

fn rd_u16(b: &[u8], at: usize) -> Option<u16> {
    b.get(at..at + 2)?.try_into().ok().map(u16::from_le_bytes)
}
fn rd_u32(b: &[u8], at: usize) -> Option<u32> {
    b.get(at..at + 4)?.try_into().ok().map(u32::from_le_bytes)
}
fn rd_u64(b: &[u8], at: usize) -> Option<u64> {
    b.get(at..at + 8)?.try_into().ok().map(u64::from_le_bytes)
}

impl Image {
    /// Parse an ELF64 little-endian executable.
    pub fn parse(data: Vec<u8>) -> Result<Self, String> {
        if data.get(..4) != Some(b"\x7fELF") {
            return Err("not an ELF file".into());
        }
        if data.get(4) != Some(&2) {
            return Err("not a 64-bit ELF".into());
        }
        if data.get(5) != Some(&1) {
            return Err("not a little-endian ELF".into());
        }

        let shoff = rd_u64(&data, 0x28).ok_or("truncated ELF header")? as usize;
        let shentsize = rd_u16(&data, 0x3a).ok_or("truncated ELF header")? as usize;
        let shnum = rd_u16(&data, 0x3c).ok_or("truncated ELF header")? as usize;
        let shstrndx = rd_u16(&data, 0x3e).ok_or("truncated ELF header")? as usize;

        let sh = |index: usize| -> Option<usize> { Some(shoff + index * shentsize) };
        let strtab_off = {
            let at = sh(shstrndx).ok_or("truncated section table")?;
            rd_u64(&data, at + 0x18).ok_or("truncated section header")? as usize
        };

        let mut sections = Vec::with_capacity(shnum);
        for index in 0..shnum {
            let at = match sh(index) {
                Some(at) => at,
                None => break,
            };
            let name_off = rd_u32(&data, at).ok_or("truncated section header")? as usize;
            let flags = rd_u64(&data, at + 0x8).ok_or("truncated section header")?;
            let addr = rd_u64(&data, at + 0x10).ok_or("truncated section header")?;
            let offset = rd_u64(&data, at + 0x18).ok_or("truncated section header")?;
            let size = rd_u64(&data, at + 0x20).ok_or("truncated section header")?;

            let name = read_cstr(&data, strtab_off + name_off).unwrap_or_default();
            sections.push(Section {
                name,
                addr,
                offset,
                size,
                // SHF_EXECINSTR
                executable: flags & 0x4 != 0,
            });
        }

        let mut image = Image { data, sections, functions: Vec::new() };
        image.functions = image.parse_eh_frame_hdr();
        Ok(image)
    }

    pub fn section(&self, name: &str) -> Option<&Section> {
        self.sections.iter().find(|s| s.name == name)
    }

    fn section_containing(&self, vaddr: u64) -> Option<&Section> {
        self.sections
            .iter()
            .find(|s| vaddr >= s.addr && vaddr < s.addr.saturating_add(s.size))
    }

    pub fn vaddr_to_off(&self, vaddr: u64) -> Option<usize> {
        let section = self.section_containing(vaddr)?;
        Some((section.offset + (vaddr - section.addr)) as usize)
    }

    pub fn read(&self, vaddr: u64, len: usize) -> Option<&[u8]> {
        let off = self.vaddr_to_off(vaddr)?;
        self.data.get(off..off + len)
    }

    /// Function boundaries from `.eh_frame_hdr`'s binary-search table.
    ///
    /// The header is `version, eh_frame_ptr_enc, fde_count_enc, table_enc` then a
    /// sorted array of `(initial_location, fde_address)`, both usually
    /// `datarel|sdata4` (0x3b). Only the initial-location column is needed: a
    /// function runs from its start to the next function's start.
    fn parse_eh_frame_hdr(&self) -> Vec<(u64, u64)> {
        let Some(hdr) = self.section(".eh_frame_hdr") else { return Vec::new() };
        let base = hdr.addr;
        let Some(off) = self.vaddr_to_off(base) else { return Vec::new() };
        let Some(bytes) = self.data.get(off..off + hdr.size as usize) else { return Vec::new() };
        if bytes.len() < 12 {
            return Vec::new();
        }

        let fde_count_enc = bytes[2];
        let table_enc = bytes[3];

        // The pointer and count are encoded inline; for a standard build the
        // pointer is pcrel|sdata4 and the count is udata4. Skip the pointer
        // before reading the count.
        let mut cursor = 4usize;
        if decode(&bytes, &mut cursor, bytes[1], base).is_none() {
            return Vec::new();
        }
        let fde_count = match decode(&bytes, &mut cursor, fde_count_enc, base) {
            Some(v) => v as usize,
            None => return Vec::new(),
        };
        if fde_count == 0 || fde_count > 4_000_000 {
            return Vec::new();
        }

        let entry_size = match table_enc & 0x0f {
            0x02 => 4,
            0x03 | 0x0b => 8,
            0x04 | 0x0c => 16,
            _ => return Vec::new(),
        };
        if (cursor as u64) + (fde_count as u64) * (entry_size as u64) > bytes.len() as u64 {
            return Vec::new();
        }

        let mut starts = Vec::with_capacity(fde_count);
        let mut at = cursor;
        for _ in 0..fde_count {
            let Some((loc, _)) = decode_pair(&bytes, at, table_enc, base) else { break };
            starts.push(loc);
            at += entry_size;
        }
        starts.sort_unstable();
        starts.dedup();

        // end(n) = start(n+1); the last function gets a modest tail.
        let mut functions = Vec::with_capacity(starts.len());
        for index in 0..starts.len() {
            let start = starts[index];
            let end = starts.get(index + 1).copied().unwrap_or(start + 0x1000);
            if end > start {
                functions.push((start, end));
            }
        }
        functions
    }

    /// The function containing `vaddr`, if `.eh_frame_hdr` covers it.
    pub fn function_containing(&self, vaddr: u64) -> Option<(u64, u64)> {
        let index = self.functions.partition_point(|&(start, _)| start <= vaddr);
        if index == 0 {
            return None;
        }
        let (start, end) = self.functions[index - 1];
        if vaddr >= start && vaddr < end {
            Some((start, end))
        } else {
            None
        }
    }

    /// RVAs where `text` bytes appear in a read-only, non-executable section.
    pub fn find_string(&self, text: &[u8]) -> Vec<u64> {
        let mut found = Vec::new();
        for section in self.sections.iter().filter(|s| !s.executable && s.size > 0) {
            let start = section.offset as usize;
            let end = (section.offset + section.size) as usize;
            let Some(bytes) = self.data.get(start..end.min(self.data.len())) else { continue };
            let mut from = 0usize;
            while let Some(at) = bytes[from..].windows(text.len()).position(|w| w == text) {
                let absolute = from + at;
                found.push(section.addr + absolute as u64);
                from = absolute + 1;
            }
        }
        found
    }

    /// Instruction addresses in executable sections that reference `target`
    /// RIP-relatively (lea, mov, movups, movaps).
    pub fn rip_references(&self, target: u64) -> Vec<u64> {
        let mut found = Vec::new();
        for section in self.sections.iter().filter(|s| s.executable && s.size > 0) {
            let start = section.offset as usize;
            let end = (section.offset + section.size) as usize;
            let Some(bytes) = self.data.get(start..end.min(self.data.len())) else { continue };
            for at in 2..bytes.len().saturating_sub(3) {
                // `bytes[at..at+4]` is the displacement; the ModRM byte precedes it.
                if bytes[at - 1] & 0xc7 != 0x05 {
                    continue;
                }
                let disp = i32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]) as i64;
                let next = section.addr as i64 + at as i64 + 4;
                if next.wrapping_add(disp) as u64 != target {
                    continue;
                }
                if let Some(opcode_len) = opcode_before(bytes, at - 1) {
                    let mut instr = at - 1 - opcode_len;
                    // Optional REX prefix.
                    if instr > 0 && (0x40..=0x4f).contains(&bytes[instr - 1]) {
                        instr -= 1;
                    }
                    found.push(section.addr + instr as u64);
                }
            }
        }
        found
    }

    /// Direct `call rel32` targets made inside `[start, end)`, in order.
    pub fn direct_calls(&self, start: u64, end: u64) -> Vec<u64> {
        let mut calls = Vec::new();
        let Some(bytes) = self.read(start, (end - start) as usize) else { return calls };
        for at in 0..bytes.len().saturating_sub(4) {
            if bytes[at] != 0xe8 {
                continue;
            }
            let rel = i32::from_le_bytes([bytes[at + 1], bytes[at + 2], bytes[at + 3], bytes[at + 4]]) as i64;
            let target = start as i64 + at as i64 + 5 + rel;
            if target < 0 {
                continue;
            }
            calls.push(self.through_thunks(target as u64));
        }
        calls
    }

    /// Follow `jmp rel32` thunks to the real target.
    fn through_thunks(&self, mut vaddr: u64) -> u64 {
        for _ in 0..8 {
            match self.read(vaddr, 5) {
                Some([0xe9, a, b, c, d]) => {
                    let rel = i32::from_le_bytes([*a, *b, *c, *d]) as i64;
                    vaddr = (vaddr as i64 + 5 + rel) as u64;
                }
                _ => break,
            }
        }
        vaddr
    }
}

/// Resolve `client.access.read`'s virtual address in an image.
pub fn resolve_access_read(image: &Image) -> Result<u64, String> {
    // The page is the function that references the gate string. The Windows
    // scanner narrows this with a length-immediate check, but Phoenix encodes
    // the length as `push imm8` here, so match on the reference alone: the
    // string is unique and referenced once.
    let mut pages = Vec::new();
    for vaddr in image.find_string(GATE_STRING) {
        for reference in image.rip_references(vaddr) {
            if let Some((start, _)) = image.function_containing(reference) {
                if !pages.contains(&start) {
                    pages.push(start);
                }
            }
        }
    }
    if pages.is_empty() {
        return Err("no function references the access gate string".into());
    }

    let mut reads = Vec::new();
    for &page in &pages {
        let Some((start, end)) = image.function_containing(page) else { continue };
        let calls = image.direct_calls(start, end);

        // Two consecutive calls: a small stub, then the read the stub itself calls.
        for pair in calls.windows(2) {
            let (stub, read) = (pair[0], pair[1]);
            if stub == read {
                continue;
            }
            let Some((sstart, send)) = image.function_containing(stub) else { continue };
            if send - sstart > 64 {
                continue;
            }
            let stub_calls = image.direct_calls(sstart, send);
            if stub_calls.first() == Some(&read) && !reads.contains(&read) {
                reads.push(read);
            }
        }
    }

    // Newer builds inline the stub: the page calls the same read twice back to
    // back and compares the byte it returns to 2. Only used when the stub/read
    // pair above found nothing, so older builds keep resolving exactly as before.
    if reads.is_empty() {
        for &page in &pages {
            let Some((start, end)) = image.function_containing(page) else { continue };
            let calls = image.direct_calls(start, end);
            for pair in calls.windows(2) {
                if pair[0] == pair[1] && !reads.contains(&pair[0]) {
                    reads.push(pair[0]);
                }
            }
        }
    }

    match reads.len() {
        0 => Err("no stub/read pair found in the access page".into()),
        1 => Ok(reads[0]),
        n => Err(format!("{n} candidate reads: refusing to guess")),
    }
}

/// Decode one `.eh_frame_hdr` pointer.
fn decode(bytes: &[u8], cursor: &mut usize, enc: u8, base: u64) -> Option<u64> {
    let format = enc & 0x0f;
    let application = enc & 0x70;
    let (value, size) = match format {
        0x03 => (rd_u32(bytes, *cursor)? as u64, 4),
        0x0b => (rd_u32(bytes, *cursor)? as i32 as i64 as u64, 4),
        0x04 => (rd_u64(bytes, *cursor)?, 8),
        0x0c => (rd_u64(bytes, *cursor)?, 8),
        _ => return None,
    };
    *cursor += size;
    Some(match application {
        // pcrel: relative to the field's own address, which is the section base
        // plus the cursor before it advanced.
        0x10 => base.wrapping_add((*cursor - size) as u64).wrapping_add(value),
        0x30 => base.wrapping_add(value),
        _ => value,
    })
}

/// Decode a `(initial_location, fde_address)` table entry.
fn decode_pair(bytes: &[u8], at: usize, enc: u8, base: u64) -> Option<(u64, u64)> {
    let format = enc & 0x0f;
    let size = match format {
        0x02 => 2,
        0x03 | 0x0b => 4,
        0x04 | 0x0c => 8,
        _ => return None,
    };
    let read_one = |offset: usize| -> Option<u64> {
        match format {
            0x02 => Some(rd_u16(bytes, offset)? as u64),
            0x03 => Some(rd_u32(bytes, offset)? as u64),
            0x0b => Some(rd_u32(bytes, offset)? as i32 as i64 as u64),
            0x04 | 0x0c => rd_u64(bytes, offset),
            _ => None,
        }
    };
    let location = read_one(at)?;
    let _fde = read_one(at + size)?;
    let location = if enc & 0x70 == 0x30 { base.wrapping_add(location) } else { location };
    Some((location, _fde))
}

/// Match the opcode (0x8d, 0x8b, 0x89, 0x0f 0x10/0x11/0x28) ending at `modrm`.
fn opcode_before(bytes: &[u8], modrm: usize) -> Option<usize> {
    if modrm == 0 {
        return None;
    }
    let prev = bytes[modrm - 1];
    match prev {
        0x8d | 0x8b | 0x89 => Some(1),
        0x10 | 0x11 | 0x28 => {
            if modrm >= 2 && bytes[modrm - 2] == 0x0f {
                Some(2)
            } else {
                None
            }
        }
        _ => None,
    }
}

fn read_cstr(data: &[u8], at: usize) -> Option<String> {
    let end = data[at..].iter().position(|&b| b == 0)?;
    std::str::from_utf8(&data[at..at + end]).ok().map(str::to_owned)
}

/// Read a binary from disk and resolve the access read.
pub fn resolve_file(path: &std::path::Path) -> Result<(u64, Image), String> {
    let data = fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let image = Image::parse(data)?;
    let read = resolve_access_read(&image)?;
    Ok((read, image))
}

/// Read `len` bytes at `address` in `pid`.
#[allow(dead_code)]
pub fn read_process(pid: u32, address: u64, len: usize) -> io::Result<Vec<u8>> {
    let mut buffer = vec![0u8; len];
    let local = libc::iovec { iov_base: buffer.as_mut_ptr() as *mut libc::c_void, iov_len: len };
    let remote = libc::iovec { iov_base: address as *mut libc::c_void, iov_len: len };
    let read = unsafe { libc::process_vm_readv(pid as libc::pid_t, &local, 1, &remote, 1, 0) };
    if read < 0 {
        return Err(io::Error::last_os_error());
    }
    buffer.truncate(read as usize);
    Ok(buffer)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_non_elf() {
        assert!(Image::parse(b"hello".to_vec()).is_err());
    }

    #[test]
    fn decode_pcrel_and_datarel() {
        let bytes = [0x10, 0x00, 0x00, 0x00];
        let mut cursor = 0;
        // datarel 0x30, value 0x10, base 0x1000 => 0x1010
        assert_eq!(decode(&bytes, &mut cursor, 0x3b, 0x1000), Some(0x1010));
    }

    #[test]
    fn function_lookup_is_exact_at_boundaries() {
        let image = Image {
            data: Vec::new(),
            sections: Vec::new(),
            functions: vec![(0x100, 0x200), (0x200, 0x300)],
        };
        assert_eq!(image.function_containing(0x150), Some((0x100, 0x200)));
        assert_eq!(image.function_containing(0x200), Some((0x200, 0x300)));
        assert_eq!(image.function_containing(0x300), None);
    }

    #[test]
    fn opcode_before_matches() {
        assert_eq!(opcode_before(&[0x48, 0x8d, 0x05], 2), Some(1));
        assert_eq!(opcode_before(&[0x0f, 0x10, 0x05], 2), Some(2));
        assert_eq!(opcode_before(&[0x90, 0x90], 1), None);
    }
}
