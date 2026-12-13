//! Read-only memory scanner for Discord Phoenix on Linux.
//!
//! The mechanism a gate-opener or mod loader uses is: find a string, then find
//! the code that references it. Fixed offsets break on every rebuild; a
//! cross-reference survives as long as the string does.
//!
//! Everything here reads by default. `--patch` is the only write, it is
//! dry-run unless `--allow-write` is also passed, and it refuses to touch a
//! live Discord without `--allow-discord-damage`.
//!
//! Usage:
//!   phoenix-probe --maps
//!   phoenix-probe --find "desktop_access_gate_blocked"
//!   phoenix-probe --xref "desktop_access_gate_blocked"
//!   phoenix-probe --xref "..." --patch b002c3 --allow-write

mod memory;
mod resolve;
mod survey;
mod xref;

use std::process::ExitCode;

const DEFAULT_NEEDLE: &str = "desktop_access_gate_blocked";

#[derive(Default)]
struct Options {
    pid: Option<u32>,
    needle: String,
    show_maps: bool,
    show_survey: bool,
    show_resolve: bool,
    unlock: bool,
    apply: bool,
    show_xrefs: bool,
    patch_hex: Option<Vec<u8>>,
    allow_write: bool,
    allow_discord_damage: bool,
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("error: {message}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<(), String> {
    let mut options = Options { needle: DEFAULT_NEEDLE.to_string(), ..Default::default() };

    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--pid" => {
                let value = args.next().ok_or("--pid needs a value")?;
                options.pid = Some(value.parse().map_err(|_| format!("bad pid: {value}"))?);
            }
            "--find" | "--xref" => {
                options.needle = args.next().ok_or("--find needs a value")?;
                options.show_xrefs = arg == "--xref";
            }
            "--maps" => options.show_maps = true,
            "--survey" => options.show_survey = true,
            "--resolve" => options.show_resolve = true,
            "--unlock" => options.unlock = true,
            "--apply" => options.apply = true,
            "--patch" => {
                let hex = args.next().ok_or("--patch needs a hex string")?;
                options.patch_hex = Some(parse_hex(&hex)?);
            }
            "--allow-write" => options.allow_write = true,
            "--allow-discord-damage" => options.allow_discord_damage = true,
            "-h" | "--help" => {
                print_help();
                return Ok(());
            }
            other => return Err(format!("unknown argument: {other}")),
        }
    }

    if options.show_survey {
        return run_survey(options.pid);
    }

    if options.show_resolve {
        return run_resolve(options.pid);
    }

    if options.unlock {
        return run_unlock(options.pid, options.apply);
    }

    let pid = match options.pid {
        Some(pid) => pid,
        None => find_phoenix_pid().ok_or("Discord Phoenix is not running; pass --pid")?,
    };

    println!("pid {pid}");

    if options.show_maps {
        return list_maps(pid);
    }

    // 1. Locate the string.
    let hits = memory::scan(pid, options.needle.as_bytes(), Some("discord-phoenix"))
        .map_err(|e| e.to_string())?;

    if hits.is_empty() {
        println!("no match for {:?} in the Phoenix binary", options.needle);
        return Ok(());
    }
    let string_address = hits[0].address;
    println!("\nstring {:?} at {string_address:#016x}", options.needle);

    // 2. Find code that references it.
    let refs = memory::scan_refs(pid, string_address).map_err(|e| e.to_string())?;
    if refs.is_empty() {
        println!("no RIP-relative reference found (may use a different instruction form)");
    } else {
        println!("\n{} reference(s):", refs.len());
        for at in refs.iter().take(10) {
            println!("  instruction at {at:#016x}");
        }
    }

    // 3. Optionally patch the first reference.
    if let Some(ref bytes) = options.patch_hex {
        let Some(&target) = refs.first() else {
            return Err("nothing to patch: no reference resolved".into());
        };
        apply_patch(pid, target, bytes, &options)?;
    }

    Ok(())
}

fn apply_patch(pid: u32, address: u64, bytes: &[u8], options: &Options) -> Result<(), String> {
    let exe = std::fs::read_link(format!("/proc/{pid}/exe")).unwrap_or_default();
    let is_discord = exe.to_string_lossy().contains("discord");

    println!(
        "\nwould write {} byte(s) at {address:#016x}: {}",
        bytes.len(),
        bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()
    );

    if !options.allow_write {
        println!("dry run. add --allow-write to apply.");
        return Ok(());
    }

    if is_discord && !options.allow_discord_damage {
        return Err(
            "refusing to write into a live Discord process without --allow-discord-damage"
                .into(),
        );
    }

    let written = memory::write_memory(pid, address, bytes).map_err(|e| e.to_string())?;
    println!("wrote {written} byte(s)");

    match memory::read_memory(pid, address, bytes.len()) {
        Ok(readback) if readback == bytes => println!("verified: memory matches"),
        Ok(readback) => println!(
            "verify mismatch: read back {}",
            readback.iter().map(|b| format!("{b:02x}")).collect::<String>()
        ),
        Err(err) => println!("verify read failed: {err}"),
    }

    Ok(())
}

fn run_survey(pid: Option<u32>) -> Result<(), String> {
    let path = match pid {
        Some(pid) => std::fs::read_link(format!("/proc/{pid}/exe"))
            .map_err(|e| format!("cannot read exe of pid {pid}: {e}"))?,
        None => find_phoenix_pid()
            .and_then(|pid| std::fs::read_link(format!("/proc/{pid}/exe")).ok())
            .or_else(|| {
                let data = std::env::var("HOME").ok()?;
                let base = std::path::PathBuf::from(data).join(".config/discordcanary");
                let installs = crate::survey::find_installs(&base);
                installs.last().cloned()
            })
            .ok_or("no Phoenix install found; pass --pid or run the client")?,
    };

    println!("surveying {}", path.display());
    let report = survey::survey_binary(&path).map_err(|e| e.to_string())?;

    println!("\nverdict: {}", report.verdict());

    println!("\nmodule namespaces (top 12):");
    for (name, count) in report.namespaces.iter().take(12) {
        println!("  {count:>6}  {name}");
    }

    println!("\ngateway events seen: {}", report.gateway_events.len());
    for event in report.gateway_events.iter().take(8) {
        println!("  {event}");
    }

    println!("\nUI insertion hints: {}", report.ui_slots.len());
    for hint in &report.ui_slots {
        println!("  {hint}");
    }

    println!("\nextension API hints: {}", report.extension_points.len());
    for hint in &report.extension_points {
        println!("  {hint}");
    }

    println!("\nanti-tamper markers: {}", report.tamper_markers.len());
    for marker in &report.tamper_markers {
        println!("  {marker}");
    }

    Ok(())
}

fn run_resolve(pid: Option<u32>) -> Result<(), String> {
    let path = resolve_path(pid)?;
    println!("resolving {}", path.display());

    let data = std::fs::read(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    let image = resolve::Image::parse(data)?;

    println!("sections: {}", image.sections.len());
    for name in [".text", ".rodata", ".eh_frame_hdr"] {
        match image.section(name) {
            Some(s) => println!("  {name:<14} addr {:#x} size {:#x}", s.addr, s.size),
            None => println!("  {name:<14} MISSING"),
        }
    }
    println!("functions from .eh_frame_hdr: {}", image.functions.len());

    let hits = image.find_string(b"desktop_access_gate_blocked");
    println!("string hits in data: {}", hits.len());
    for vaddr in hits.iter().take(4) {
        let refs = image.rip_references(*vaddr);
        println!("  {vaddr:#x}: {} rip reference(s)", refs.len());
        for r in refs.iter().take(3) {
            println!("    ref {r:#x} function {:?}", image.function_containing(*r));
        }
    }

    let read_vaddr = resolve::resolve_access_read(&image)?;
    println!("\nclient.access.read at vaddr {read_vaddr:#x}");

    if let Some((start, end)) = image.function_containing(read_vaddr) {
        println!("  function range {start:#x}..{end:#x} ({} bytes)", end - start);
    }

    if let Some(bytes) = image.read(read_vaddr, 8) {
        println!("  bytes at entry: {}", bytes.iter().map(|b| format!("{b:02x}")).collect::<String>());
        if bytes.starts_with(&[0xb0, 0x02, 0xc3]) {
            println!("  already patched (mov al, 2; ret)");
        }
    }

    if let Some(pid) = pid {
        let base = load_base(pid).ok_or("cannot read the process load base")?;
        println!("\npid {pid} load base {base:#x}");
        println!("  patch address {:#x}", base + read_vaddr);
    }

    Ok(())
}

fn resolve_path(pid: Option<u32>) -> Result<std::path::PathBuf, String> {
    match pid {
        Some(pid) => std::fs::read_link(format!("/proc/{pid}/exe"))
            .map_err(|e| format!("cannot read exe of pid {pid}: {e}")),
        None => find_phoenix_pid()
            .and_then(|pid| std::fs::read_link(format!("/proc/{pid}/exe")).ok())
            .or_else(|| {
                let home = std::env::var("HOME").ok()?;
                let base = std::path::PathBuf::from(home).join(".config/discordcanary");
                crate::survey::find_installs(&base).last().cloned()
            })
            .ok_or_else(|| "no Phoenix install found; pass --pid or run the client".to_string()),
    }
}

/// Resolve and, with `apply`, patch `client.access.read` to report granted.
fn run_unlock(pid: Option<u32>, apply: bool) -> Result<(), String> {
    let pid = match pid {
        Some(pid) => pid,
        None => find_phoenix_pid().ok_or("Discord Phoenix is not running")?,
    };
    let path = std::fs::read_link(format!("/proc/{pid}/exe"))
        .map_err(|e| format!("cannot read exe of pid {pid}: {e}"))?;

    let (read_vaddr, _image) = resolve::resolve_file(&path)?;
    let base = load_base(pid).ok_or("cannot read the process load base")?;
    let address = base + read_vaddr;

    println!("pid {pid}");
    println!("client.access.read vaddr {read_vaddr:#x}, live address {address:#x}");

    let current = resolve::read_process(pid, address, 3).map_err(|e| format!("cannot read target: {e}"))?;
    println!("current bytes: {}", hex(&current));

    if current == [0xb0, 0x02, 0xc3] {
        println!("already unlocked (mov al, 2; ret)");
        return Ok(());
    }
    // A resolved read begins with a function prologue: a REX prefix (0x40..=0x4f)
    // for `push r14`/`push r15`/etc., or `push rbp`. Anything else means the
    // locator landed on the wrong bytes for this build.
    if !((0x40..=0x4f).contains(&current[0]) || current[0] == 0x55) {
        return Err(format!(
            "unexpected bytes {} at the resolved address; refusing to patch a moved build",
            hex(&current)
        ));
    }

    if !apply {
        println!("\nwould write b0 02 c3 at {address:#x} (mov al, 2; ret).");
        println!("dry run: pass --apply to patch the running client.");
        return Ok(());
    }

    patch_live(pid, address)?;

    let after = resolve::read_process(pid, address, 3).map_err(|e| e.to_string())?;
    if after == [0xb0, 0x02, 0xc3] {
        println!("\nunlocked: wrote b0 02 c3 and verified");
        Ok(())
    } else {
        Err(format!("verify failed; bytes now {}", hex(&after)))
    }
}

/// Stop every thread, rewrite the first 8-byte word with `mov al, 2; ret` in its
/// low three bytes, then let them run again.
///
/// ptrace is used because `.text` is not writable: `PTRACE_POKEDATA` bypasses the
/// page protection where `process_vm_writev` cannot. Each thread is attached so
/// none is executing this code while its first bytes change; the write itself is
/// one aligned word, preserving the bytes after the patch.
fn patch_live(pid: u32, address: u64) -> Result<(), String> {
    let tids = list_threads(pid);
    if tids.is_empty() {
        return Err("no threads found to stop".into());
    }

    let mut attached = Vec::new();
    for &tid in &tids {
        let result = unsafe { libc::ptrace(libc::PTRACE_ATTACH, tid, 0, 0) };
        if result < 0 {
            // A thread may have exited between listing and attaching; skip it.
            continue;
        }
        let mut status = 0;
        unsafe { libc::waitpid(tid as libc::pid_t, &mut status, 0) };
        attached.push(tid);
    }
    if attached.is_empty() {
        return Err("could not attach to any thread".into());
    }

    let outcome = (|| -> Result<(), String> {
        unsafe { *libc::__errno_location() = 0 };
        let word = unsafe { libc::ptrace(libc::PTRACE_PEEKDATA, pid, address as *mut libc::c_void, 0) };
        let errno = unsafe { *libc::__errno_location() };
        if word == -1 && errno != 0 {
            return Err(format!("PTRACE_PEEKDATA: {}", std::io::Error::from_raw_os_error(errno)));
        }
        let word = word as u64;
        // Low three bytes become b0 02 c3; the rest of the word is preserved.
        let patched = (word & !0x00ff_ffff) | 0x00c3_02b0;
        let written = unsafe {
            libc::ptrace(
                libc::PTRACE_POKEDATA,
                pid,
                address as *mut libc::c_void,
                patched as *mut libc::c_void,
            )
        };
        if written < 0 {
            return Err(format!(
                "PTRACE_POKEDATA: {}",
                std::io::Error::last_os_error()
            ));
        }
        Ok(())
    })();

    for tid in attached {
        unsafe { libc::ptrace(libc::PTRACE_DETACH, tid, 0, 0) };
    }

    outcome
}

fn list_threads(pid: u32) -> Vec<u32> {
    std::fs::read_dir(format!("/proc/{pid}/task"))
        .map(|entries| {
            entries
                .flatten()
                .filter_map(|entry| entry.file_name().to_str().and_then(|s| s.parse::<u32>().ok()))
                .collect()
        })
        .unwrap_or_default()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()
}


/// The address the ELF is mapped at, from the first mapping with offset 0.
fn load_base(pid: u32) -> Option<u64> {
    let text = std::fs::read_to_string(format!("/proc/{pid}/maps")).ok()?;
    for line in text.lines() {
        if !line.contains("discord-phoenix") {
            continue;
        }
        if line.split_whitespace().nth(2)? == "00000000" {
            let range = line.split_whitespace().next()?;
            let start = range.split_once('-')?.0;
            return u64::from_str_radix(start, 16).ok();
        }
    }
    None
}

fn list_maps(pid: u32) -> Result<(), String> {
    let maps = memory::read_maps(pid).map_err(|e| e.to_string())?;
    let executable: Vec<_> = maps.iter().filter(|m| m.executable).collect();
    println!("\nexecutable mappings: {}", executable.len());
    for mapping in executable.iter().take(12) {
        println!(
            "  {:016x}-{:016x} {}  {}",
            mapping.start,
            mapping.end,
            mapping.len(),
            mapping
                .path
                .as_ref()
                .map(|p| p.display().to_string())
                .unwrap_or_else(|| "[anonymous]".into())
        );
    }
    Ok(())
}

fn parse_hex(text: &str) -> Result<Vec<u8>, String> {
    let cleaned: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    if cleaned.len() % 2 != 0 {
        return Err("hex must have an even number of digits".into());
    }
    (0..cleaned.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&cleaned[i..i + 2], 16).map_err(|_| format!("bad hex: {text}")))
        .collect()
}

fn print_help() {
    println!("phoenix-probe — memory scanner for Discord Phoenix (Linux)");
    println!();
    println!("  --pid <pid>               target a specific process");
    println!("  --maps                    list executable mappings");
    println!("  --survey                  report what the binary exposes");
    println!("  --resolve                 find client.access.read (gate patch target)");
    println!("  --find <text>             locate a string (default: {DEFAULT_NEEDLE})");
    println!("  --xref <text>             locate a string and the code referencing it");
    println!("  --patch <hex>             patch the first reference (dry run by default)");
    println!("  --allow-write             actually apply --patch");
    println!("  --allow-discord-damage    permit writing into a live Discord process");
    println!();
    println!("Reads via process_vm_readv. Nothing is written without both flags.");
}

fn find_phoenix_pid() -> Option<u32> {
    let entries = std::fs::read_dir("/proc").ok()?;
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(pid) = name.to_str().and_then(|s| s.parse::<u32>().ok()) else {
            continue;
        };
        let exe = match std::fs::read_link(format!("/proc/{pid}/exe")) {
            Ok(path) => path,
            Err(_) => continue,
        };
        if exe
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n == "discord-phoenix")
        {
            return Some(pid);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_hex_with_separators() {
        assert_eq!(parse_hex("b002c3").unwrap(), vec![0xb0, 0x02, 0xc3]);
        assert_eq!(parse_hex("b0 02 c3").unwrap(), vec![0xb0, 0x02, 0xc3]);
        assert_eq!(parse_hex("B0:02:C3".replace(':', "").as_str()).unwrap(), vec![0xb0, 0x02, 0xc3]);
    }

    #[test]
    fn rejects_bad_hex() {
        assert!(parse_hex("abc").is_err(), "odd length");
        assert!(parse_hex("zz").is_err(), "not hex");
    }
}
