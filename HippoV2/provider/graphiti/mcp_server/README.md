> **Modification notice:** HippoV2 modifications to getzep/graphiti upstream commit ff7e29ccd127d8d9721b5cbb2163a6407ef915fe (Apache-2.0 Section 4(b)).

# Vendored Graphiti MCP provider

This directory contains only the standalone MCP server from [getzep/graphiti](https://github.com/getzep/graphiti), based on commit `ff7e29ccd127d8d9721b5cbb2163a6407ef915fe`. The local ignored `graphiti/` checkout is not needed to build this image. See `../../INVENTORY.md` for the upstream comparison and local changes.

The original Graphiti files are Apache-2.0 licensed. See `LICENSE` in this directory. The server code, config, dependency inputs and tests here include local Hippo changes documented in the inventory. `graphiti-core` is installed from PyPI, not vendored from the ignored checkout.

Build from the repository Compose file. For native work, copy `.env.example` to `.env`, set your own credentials, then use `uv sync` and `uv run main.py` here. Never commit `.env`.
