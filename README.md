# gittree-local

Visualize any local Git repository as an interactive commit tree in your browser — 100% local, read-only, and zero runtime dependencies.

## Features

- **Interactive Commit Graph**: Smooth pan & scroll (`Shift + Scroll` horizontal, `Ctrl + Scroll` zoom), special merge indicators for `main`/`production`/`development` branches, infinite scroll loading, and sliding viewport windowing for large repos.
- **Inline Code Diff Viewer**: Click any commit or changed file to view color-coded unified diffs with line numbers, virtualized for large diffs, with full support for renames, binary files, and non-English file paths.
- **Compare Branches & Commits**: Split (`A...B`) and direct (`A..B`) diffs with commit lists, expandable file diffs, and graph highlighting.
- **Working Tree Status**: Live uncommitted staged, unstaged, and untracked file node above `HEAD` with inline diffs.
- **Repository Insights**: Weekly commit bar chart (click any bar to filter), sortable contributor leaderboard, and author spotlight.
- **Sidebar, Copy & Export**: Virtualized Local / Remote / Tags groups, one-click command copy (`checkout`, `cherry-pick`, `diff`), Markdown changelog copy, and full-graph `SVG` / `PNG` export.

## Requirements

- **Node.js** `>= 18`
- **Git** `>= 2.31`

## Install & Run

```bash
# Run directly with npx inside any Git repository
npx gittree-local

# Or install globally
npm install -g gittree-local
cd /path/to/your-repo
gittree
```

Open `http://localhost:9999` in your browser.

### Build from source

```bash
git clone https://github.com/Karanmindinventory/git-tree.git
cd git-tree
npm install
npm run build
npm install -g .
```

### CLI Options

- `--port <number>` — Port to listen on (default: `9999`, bound strictly to `127.0.0.1`)
- `--limit <number>` — Initial commit page size (default: `200`)

## Security & Privacy

- Read-only Git inspection only (`--no-optional-locks`, no shell execution).
- Listens exclusively on `127.0.0.1` with `Host` header validation and strict `Content-Security-Policy`.
- Zero telemetry, zero external requests.

## License

MIT
