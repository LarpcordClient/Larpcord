//! Read-only memory scanner for Discord Phoenix on Linux.
//!
//! This is the Linux counterpart of the trick a Windows gate-opener uses: find a
//! function by a string it references, rather than by a fixed offset, so a
//! rebuild does not break the locator. This tool only *reads*, so it is safe to
//! run against a live, logged-in client.
//!
//! Usage:
//!   phoenix-probe --pid <pid> --maps
//!   phoenix-probe --pid <pid> --find "desktop_access_gate_blocked"
//!   phoenix-probe --find "desktop_access_gate_blocked"   (auto-detects the pid)

mod memory;

use std::process::ExitCode;

const DEFAULT_NEEDLE: &str = "desktop_access_gate_blocked";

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
    let mut pid: Option<u32> = None;
    let mut needle = DEFAULT_NEEDLE.to_string();
    let mut show_maps = false;

    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--pid" => {
                let value = args.next().ok_or("--pid needs a value")?;
                pid = Some(value.parse().map_err(|_| format!("bad pid: {value}"))?);
            }
            "--find" => needle = args.next().ok_or("--find needs a value")?,
            "--maps" => show_maps = true,
            "-h" | "--help" => {
                print_help();
                return Ok(());
            }
            other => return Err(format!("unknown argument: {other}")),
        }
    }

    let pid = match pid {
        Some(pid) => pid,
        None => find_phoenix_pid().ok_or("Discord Phoenix is not running; pass --pid")?,
    };

    println!("pid {pid}");

    if show_maps {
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
        return Ok(());
    }

    // Restrict to the client's own binary, so we do not scan every shared library.
    let hits = memory::scan(pid, needle.as_bytes(), Some("discord-phoenix"))
        .map_err(|e| e.to_string())?;

    if hits.is_empty() {
        println!("no match for {needle:?} in the Phoenix binary");
        return Ok(());
    }

    println!("\nfound {} match(es) for {needle:?}:", hits.len());
    for hit in hits.iter().take(10) {
        println!(
            "  {:016x}  {}",
            hit.address,
            hit.mapping_path
                .as_ref()
                .map(|p| p.display().to_string())
                .unwrap_or_default()
        );
    }

    // Show a little context around the first hit so the surrounding data can be
    // inspected without dumping memory.
    if let Some(first) = hits.first() {
        if let Ok(context) = memory::read_memory(pid, first.address.saturating_sub(32), 96) {
            let printable: String = context
                .iter()
                .map(|&b| if (0x20..0x7f).contains(&b) { b as char } else { '.' })
                .collect();
            println!("\ncontext around first hit:\n  {printable}");
        }
    }

    Ok(())
}

fn print_help() {
    println!("phoenix-probe — read-only memory scanner for Discord Phoenix (Linux)");
    println!();
    println!("  --pid <pid>     scan a specific process");
    println!("  --find <text>   string to locate (default: {DEFAULT_NEEDLE})");
    println!("  --maps          list executable mappings instead of scanning");
    println!();
    println!("Reads via process_vm_readv. Never writes.");
}

/// Find a running Phoenix by its executable path.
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
