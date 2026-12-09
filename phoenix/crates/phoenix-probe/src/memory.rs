//! Read a live process's memory without ptrace.
//!
//! On Linux, `process_vm_readv` lets a process read another process it is
//! allowed to trace — same user, and `kernel.yama.ptrace_scope` permissive
//! enough. That is simpler and less invasive than attaching with ptrace: no
//! stop-the-world, no signal, no debugger state.
//!
//! This module is read-only by construction. There is deliberately no write
//! path here.

use std::fs;
use std::io;
use std::path::PathBuf;

/// One line of `/proc/<pid>/maps`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mapping {
    pub start: u64,
    pub end: u64,
    pub readable: bool,
    pub writable: bool,
    pub executable: bool,
    /// False for anonymous mappings (no backing file).
    pub path: Option<PathBuf>,
}

impl Mapping {
    pub fn len(&self) -> u64 {
        self.end.saturating_sub(self.start)
    }

    pub fn is_empty(&self) -> bool {
        self.end <= self.start
    }
}

/// Parse one `/proc/<pid>/maps` line.
///
/// Format: `start-end perms offset dev inode [path]`
pub fn parse_maps_line(line: &str) -> Option<Mapping> {
    let mut fields = line.split_whitespace();

    let range = fields.next()?;
    let perms = fields.next()?;
    let _offset = fields.next()?;
    let _device = fields.next()?;
    let _inode = fields.next()?;

    let (start, end) = range.split_once('-')?;
    let start = u64::from_str_radix(start, 16).ok()?;
    let end = u64::from_str_radix(end, 16).ok()?;

    let bytes = perms.as_bytes();
    if bytes.len() < 4 {
        return None;
    }

    // The path may contain spaces, so take the rest of the line from the field
    // after inode rather than trusting `next()`.
    let path = line
        .split_whitespace()
        .nth(5)
        .map(PathBuf::from)
        .filter(|p| !p.as_os_str().is_empty());

    Some(Mapping {
        start,
        end,
        readable: bytes[0] == b'r',
        writable: bytes[1] == b'w',
        executable: bytes[2] == b'x',
        path,
    })
}

/// Every mapping of a process.
pub fn read_maps(pid: u32) -> io::Result<Vec<Mapping>> {
    let text = fs::read_to_string(format!("/proc/{pid}/maps"))?;
    Ok(text.lines().filter_map(parse_maps_line).collect())
}

/// Read `len` bytes at `address` in `pid`.
pub fn read_memory(pid: u32, address: u64, len: usize) -> io::Result<Vec<u8>> {
    if len == 0 {
        return Ok(Vec::new());
    }

    let mut buffer = vec![0u8; len];
    let local = libc::iovec {
        iov_base: buffer.as_mut_ptr() as *mut libc::c_void,
        iov_len: len,
    };
    let remote = libc::iovec {
        iov_base: address as *mut libc::c_void,
        iov_len: len,
    };

    let read = unsafe {
        libc::process_vm_readv(
            pid as libc::pid_t,
            &local,
            1,
            &remote,
            1,
            0,
        )
    };

    if read < 0 {
        return Err(io::Error::last_os_error());
    }

    buffer.truncate(read as usize);
    Ok(buffer)
}

/// Find every offset of `needle` in `haystack`.
pub fn find_all(haystack: &[u8], needle: &[u8]) -> Vec<usize> {
    if needle.is_empty() || needle.len() > haystack.len() {
        return Vec::new();
    }

    let mut hits = Vec::new();
    let mut from = 0usize;
    while let Some(found) = haystack[from..].windows(needle.len()).position(|w| w == needle) {
        let at = from + found;
        hits.push(at);
        from = at + 1;
    }
    hits
}

/// A string hit, resolved to a virtual address.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hit {
    pub address: u64,
    pub mapping_path: Option<PathBuf>,
}

/// Scan readable mappings for `needle`, returning virtual addresses.
///
/// `only_path_containing` restricts the scan to mappings backed by a file whose
/// path contains that substring, which keeps a scan of a large process to the
/// binary we care about.
pub fn scan(
    pid: u32,
    needle: &[u8],
    only_path_containing: Option<&str>,
) -> io::Result<Vec<Hit>> {
    let mut hits = Vec::new();

    for mapping in read_maps(pid)? {
        if !mapping.readable || mapping.is_empty() {
            continue;
        }
        if let Some(filter) = only_path_containing {
            match &mapping.path {
                Some(path) if path.to_string_lossy().contains(filter) => {}
                _ => continue,
            }
        }

        // Read in windows so one enormous mapping cannot allocate the world.
        const CHUNK: usize = 8 * 1024 * 1024;
        let mut offset = 0u64;
        while offset < mapping.len() {
            let want = ((mapping.len() - offset) as usize).min(CHUNK);
            match read_memory(pid, mapping.start + offset, want) {
                Ok(bytes) => {
                    for found in find_all(&bytes, needle) {
                        hits.push(Hit {
                            address: mapping.start + offset + found as u64,
                            mapping_path: mapping.path.clone(),
                        });
                    }
                }
                // A mapping can vanish or be unreadable mid-scan; skip it.
                Err(_) => break,
            }
            offset += want as u64;
        }
    }

    Ok(hits)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_a_normal_maps_line() {
        let line = "7f1234000000-7f1234120000 r-xp 00001000 08:02 1234567 /opt/app/bin/discord-phoenix";
        let mapping = parse_maps_line(line).unwrap();

        assert_eq!(mapping.start, 0x7f1234000000);
        assert_eq!(mapping.end, 0x7f1234120000);
        assert!(mapping.readable);
        assert!(!mapping.writable);
        assert!(mapping.executable);
        assert_eq!(
            mapping.path.as_deref(),
            Some(std::path::Path::new("/opt/app/bin/discord-phoenix"))
        );
    }

    #[test]
    fn parses_an_anonymous_mapping() {
        let mapping = parse_maps_line("55d0-5600 rw-p 00000000 00:00 0").unwrap();
        assert!(mapping.readable && mapping.writable && !mapping.executable);
        assert_eq!(mapping.path, None);
    }

    #[test]
    fn rejects_garbage() {
        assert!(parse_maps_line("").is_none());
        assert!(parse_maps_line("not-a-mapping").is_none());
        assert!(parse_maps_line("zz-99 r-xp 0 0 0").is_none());
    }

    #[test]
    fn mapping_len_is_right() {
        let mapping = parse_maps_line("1000-2000 r--p 0 0 0").unwrap();
        assert_eq!(mapping.len(), 0x1000);
        assert!(!mapping.is_empty());
    }

    #[test]
    fn finds_all_occurrences() {
        assert_eq!(find_all(b"abcabcabc", b"abc"), vec![0, 3, 6]);
        assert_eq!(find_all(b"aaaa", b"aa"), vec![0, 1, 2]);
        assert_eq!(find_all(b"abc", b"zzz"), Vec::<usize>::new());
        assert_eq!(find_all(b"", b"a"), Vec::<usize>::new());
        assert_eq!(find_all(b"abc", b""), Vec::<usize>::new());
    }

    #[test]
    fn can_read_our_own_memory() {
        // Self-scan: the needle below is in this binary's rodata.
        let pid = std::process::id();
        let needle = b"larpcord-scan-self-test-marker";
        let hits = scan(pid, needle, None).unwrap();
        assert!(!hits.is_empty(), "should find our own marker");
    }
}
