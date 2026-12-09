//! Report the Phoenix installs found under the current user's Discord data dir.

use std::path::PathBuf;

fn main() {
    let data = std::env::var("DISCORD_DATA_DIR").map(PathBuf::from).unwrap_or_else(|_| {
        let home = std::env::var("HOME").unwrap_or_default();
        PathBuf::from(home).join(".config").join("discordcanary")
    });

    println!("scanning: {}", data.display());

    let installs = larpcord_phoenix::find_installs(&data);
    if installs.is_empty() {
        println!("no Phoenix installs found");
        return;
    }

    for install in &installs {
        println!(
            "  version {:<16} runnable={:<5} {}",
            install.version,
            install.is_runnable(),
            install.root.display()
        );
    }

    let newest = installs.last().expect("non-empty");
    println!("\nnewest: {} at {}", newest.version, newest.root.display());
}
