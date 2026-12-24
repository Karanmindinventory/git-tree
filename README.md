# gittree-local

> Fast, 100% local, read-only Git commit tree, inline diff viewer, branch comparison, working tree inspector, and contributor insights in your browser — with zero runtime dependencies.

## Quick Start

Run directly inside any Git repository:

```bash
npx gittree-local
```

Or install globally:

```bash
npm install -g gittree-local
cd /path/to/your-repo
gittree
```

Then open **http://localhost:9999** in your browser.

---

## Features

- **Interactive Commit Tree**: Smooth virtualized graph with automatic infinite scroll pagination (`200+` commits per batch), sliding viewport windowing for huge histories, and special merge indicators for `main`, `master`, `production`, `release`, and `development` branches.
- **Inline Code Diff Viewer**: Click any commit or changed file to expand color-coded unified diffs with old/new line numbers, virtualized for multi-thousand-line diffs, supporting renamed files, binary files, and non-English UTF-8 paths.
- **Compare Branches & Commits**: Compare any two branches, tags, or commit hashes in split-diff (`A...B`) or direct-diff (`A..B`) mode with unique commit lists, expandable file diffs, and live graph highlighting.
- **Live Working Tree Node**: Automatically shows staged, unstaged, and untracked changes above `HEAD` with expandable staged/unstaged inline diffs, disappearing automatically when your tree is clean.
- **Repository Insights (Stats)**: Interactive 26-week commit activity bar chart (click any week bar to filter contributors & the graph), sortable contributor leaderboard (`Commits`, `+Lines`, `−Lines`, `Impact`, `Name`), and an interactive User Spotlight card.
- **Virtualized Sidebar, Copy & Export**: Collapsible **Local**, **Remote**, and **Tags** groups with instant filtering, one-click command copy (`git checkout`, `git cherry-pick`, `git diff`), Markdown changelog export, and full-graph **SVG / PNG** export.
- **Light, Dark & System Themes**: Clean glassmorphic UI that follows your system or switches between Light, Dark, and System modes.

---

## Controls & Shortcuts

| Action | Control |
| --- | --- |
| Pan up / down | Mouse wheel / trackpad scroll |
| Pan left / right | `Shift` + scroll |
| Zoom in / out | `Ctrl` + scroll (or trackpad pinch) |
| Focus commit search | `/` |
| Step through commits | `↑` / `↓` |
| Close drawer or modal | `Esc` |

---

## CLI Options

```bash
gittree --port 3000 --limit 200 --repo /path/to/repo
```

- `--port <number>` — Local port to listen on (default: `9999`, bound strictly to `127.0.0.1`)
- `--limit <number>` — Initial commit page size (default: `200`)
- `--repo <path>` — Path to a Git repository (defaults to current working directory)
- `--mcp` — Run as a read-only `stdio` MCP server for AI agents

---

## MCP Server Mode (For AI Agents)

`gittree-local` includes a zero-dependency `stdio` MCP server exposing 5 read-only tools (`get_git_tree`, `get_commit_diff`, `compare_refs`, `get_working_tree_status`, and `get_repo_stats`).

Add to your MCP client config (Antigravity, Claude Desktop, Claude Code, Cursor, VS Code):

```json
{
  "mcpServers": {
    "gittree": {
      "command": "npx",
      "args": ["-y", "gittree-local", "--mcp", "--repo", "/path/to/your/repo"]
    }
  }
}
```

Or if installed globally (`npm install -g gittree-local`), use `"command": "gittree-mcp"`.

---

## Requirements

- **Node.js** `>= 18`
- **Git** `>= 2.31`

---

## Security & Privacy

- **100% read-only**: Uses `git --no-optional-locks` and never modifies your repository or invokes a shell.
- **Strict local isolation**: Binds only to `127.0.0.1` with `Host` header DNS-rebinding protection and a strict `Content-Security-Policy`.
- **Zero external requests**: No CDNs, no external fonts, and no telemetry.

---

## Build from Source

```bash
git clone https://github.com/Karanmindinventory/git-tree.git
cd git-tree
npm install
npm run build
npm install -g .
```

## License

MIT © Karan Gohel
