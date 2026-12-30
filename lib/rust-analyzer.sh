#!/bin/bash
# lib/rust-analyzer.sh — the rust-analyzer rustup component, shared by every
# platform's package layer.
#
# Sourced, not executed. Same shape as lib/tmux-plugins.sh.
#
# For a tool that runs `rust-analyzer` from PATH, such as Claude Code's optional
# rust-analyzer-lsp plugin. Both package layers install rustup (Brewfile,
# arch/packages.sh) but not this component, and rustup still puts its
# rust-analyzer proxy on PATH, which then only prints "`rust-analyzer` is
# unavailable for the active toolchain". nvim uses its own copy from mason.
#
# The component belongs to one toolchain. A project that pins another in
# rust-toolchain.toml needs `components = ["rust-analyzer"]` there.
#
# RUSTUP_AUTO_INSTALL=0: with no toolchain yet (a fresh brew rustup) this has
# to warn, not download a whole toolchain as a side effect of the deploy.

if ! declare -F warn >/dev/null 2>&1; then
    warn() { echo "⚠ $1"; }
fi

ensure_rust_analyzer() {
    command -v rustup >/dev/null 2>&1 || { echo "rustup not installed — skip rust-analyzer"; return 0; }
    if RUSTUP_AUTO_INSTALL=0 rustup component add rust-analyzer >/dev/null 2>&1; then
        echo "rust-analyzer component present"
    else
        warn "rustup component add rust-analyzer failed — no toolchain yet? run 'rustup default stable', then bootstrap again"
    fi
}
