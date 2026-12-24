const path = require('path');
const { CoreError, checkGitVersion, createGitCore } = require('./git-core');
const pkg = require('../package.json');

const TOOLS = [
  {
    name: 'get_git_tree',
    description:
      'Read repository commit graph, local/remote branches, tags, and optional branch ahead counts or commit line stats.',
    annotations: { readOnlyHint: true, destructiveHint: false },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        repoPath: { type: 'string', description: 'Optional path to Git repository (defaults to server cwd/--repo).' },
        offset: { type: 'integer', minimum: 0, default: 0, description: 'Number of commits to skip.' },
        limit: { type: 'integer', minimum: 1, maximum: 2000, default: 100, description: 'Max commits to return.' },
        until: { type: 'string', description: 'Optional full commit hash to ensure branch tip is included.' },
        includeStats: { type: 'boolean', default: false, description: 'Include per-commit file/added/removed counts.' },
        includeAhead: { type: 'boolean', default: false, description: 'Include ahead counts relative to base branch.' },
      },
    },
  },
  {
    name: 'get_commit_diff',
    description:
      'Inspect a specific commit message and changed files (including renames and binary flags), and optionally retrieve the unified diff for one file.',
    annotations: { readOnlyHint: true, destructiveHint: false },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['hash'],
      properties: {
        repoPath: { type: 'string', description: 'Optional path to Git repository.' },
        hash: { type: 'string', description: 'Full 40-64 hex character commit hash.' },
        file: { type: 'string', description: 'Optional file path within the commit to fetch its unified diff.' },
      },
    },
  },
  {
    name: 'compare_refs',
    description:
      'Compare two branches, tags, or full commit hashes. Defaults to split diff (A...B); set mode="double" for direct diff (A..B). Optionally pass file to fetch its unified diff.',
    annotations: { readOnlyHint: true, destructiveHint: false },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['a', 'b'],
      properties: {
        repoPath: { type: 'string', description: 'Optional path to Git repository.' },
        a: { type: 'string', description: 'Base branch, tag, or full commit hash.' },
        b: { type: 'string', description: 'Target branch, tag, or full commit hash.' },
        mode: { type: 'string', enum: ['triple', 'double'], default: 'triple', description: 'triple (A...B) or double (A..B).' },
        file: { type: 'string', description: 'Optional changed file path to fetch its unified diff.' },
      },
    },
  },
  {
    name: 'get_working_tree_status',
    description:
      'Inspect uncommitted staged, unstaged, and untracked files in the working tree. Optionally pass file + kind ("staged" or "unstaged") to fetch its live diff.',
    annotations: { readOnlyHint: true, destructiveHint: false },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        repoPath: { type: 'string', description: 'Optional path to Git repository.' },
        file: { type: 'string', description: 'Optional file path from status to fetch its diff.' },
        kind: { type: 'string', enum: ['staged', 'unstaged'], default: 'unstaged', description: 'Diff kind when file is specified.' },
      },
    },
  },
  {
    name: 'get_repo_stats',
    description:
      'Get repository contributor leaderboard (commits, lines added/removed, merged via .mailmap) and 26-week commit activity breakdown.',
    annotations: { readOnlyHint: true, destructiveHint: false },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        repoPath: { type: 'string', description: 'Optional path to Git repository.' },
        quick: { type: 'boolean', default: false, description: 'If true, skip per-commit line counts for instant commit/weekly summary.' },
      },
    },
  },
];

async function startMcpServer(defaultRepoDir = process.cwd()) {
  await checkGitVersion(defaultRepoDir);

  const cores = new Map();
  async function getCore(repoPath) {
    const resolved = path.resolve(repoPath || defaultRepoDir);
    let core = cores.get(resolved);
    if (!core) {
      core = createGitCore(resolved);
      await core.checkRepo();
      cores.set(resolved, core);
    }
    return core;
  }

  function send(msg) {
    process.stdout.write(JSON.stringify(msg) + '\n');
  }

  async function callTool(name, args = {}) {
    const core = await getCore(args.repoPath);

    if (name === 'get_git_tree') {
      const offset = Math.max(0, Number(args.offset) || 0);
      const limit = Math.min(2000, Math.max(1, Number(args.limit) || 100));
      const until = typeof args.until === 'string' ? args.until : '';
      const entry = await core.getTreePage(offset, limit, until);
      const result = {
        ...entry.data,
        commits: entry.data.commits.map((c) => ({ ...c })),
      };
      if (args.includeStats) {
        const st = await core.getTreeStats(offset, result.commits.length || limit);
        for (const c of result.commits) {
          const s = st.data.stats[c.hash];
          if (s) {
            c.files = s.files;
            c.added = s.added;
            c.removed = s.removed;
          }
        }
      }
      if (args.includeAhead) {
        const ah = await core.getAheadCounts();
        result.ahead = ah.data.ahead;
      }
      return result;
    }

    if (name === 'get_commit_diff') {
      const hash = args.hash || '';
      const detail = await core.getCommitDetail(hash);
      if (args.file) {
        const diffRes = await core.getCommitDiff(hash, args.file);
        return { hash, file: args.file, ...diffRes };
      }
      return { hash, ...detail };
    }

    if (name === 'compare_refs') {
      const a = args.a || '';
      const b = args.b || '';
      const mode = args.mode === 'double' ? 'double' : 'triple';
      if (args.file) {
        const diffRes = await core.compareDiff(a, b, mode, args.file);
        return { a, b, mode, file: args.file, ...diffRes };
      }
      return await core.compareRefs(a, b, mode);
    }

    if (name === 'get_working_tree_status') {
      if (args.file) {
        const kind = args.kind === 'staged' ? 'staged' : 'unstaged';
        const diffRes = await core.getStatusDiff(kind, args.file);
        return { file: args.file, kind, ...diffRes };
      }
      return await core.getStatus();
    }

    if (name === 'get_repo_stats') {
      if (args.quick) {
        const q = await core.getContributorStats(true);
        return q.data;
      }
      return await core.getContributorStatsComplete();
    }

    throw new CoreError(404, `Unknown tool: ${name}`);
  }

  async function handleMessage(req) {
    if (!req || typeof req !== 'object') return;
    const { id, method, params } = req;
    const isNotification = id === undefined || id === null;

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return;
    }

    try {
      if (method === 'initialize') {
        const clientProto = params?.protocolVersion || '2024-11-05';
        return send({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: clientProto,
            capabilities: { tools: {} },
            serverInfo: { name: pkg.name, version: pkg.version },
          },
        });
      }

      if (method === 'ping') {
        return send({ jsonrpc: '2.0', id, result: {} });
      }

      if (method === 'tools/list') {
        return send({
          jsonrpc: '2.0',
          id,
          result: { tools: TOOLS },
        });
      }

      if (method === 'tools/call') {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        try {
          const data = await callTool(toolName, toolArgs);
          return send({
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
              structuredContent: data,
            },
          });
        } catch (err) {
          return send({
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: err.stderr?.trim() || err.message || 'Tool execution failed' }],
            },
          });
        }
      }

      if (!isNotification) {
        return send({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Method not found: ${method}` },
        });
      }
    } catch (err) {
      if (!isNotification) {
        return send({
          jsonrpc: '2.0',
          id,
          error: { code: -32603, message: err.message || 'Internal error' },
        });
      }
    }
  }

  let buffer = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let nlIdx;
    while ((nlIdx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nlIdx).trim();
      buffer = buffer.slice(nlIdx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        handleMessage(msg);
      } catch {
        send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      }
    }
  });
  process.stdin.on('end', () => process.exit(0));
}

module.exports = { startMcpServer, TOOLS };
