#!/usr/bin/env node
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);
const zlibGzip = promisify(zlib.gzip);

const arg = (n, d) => {
  const i = process.argv.indexOf(n);
  return i > 0 ? Number(process.argv[i + 1]) || d : d;
};
const port = arg('--port', 9999);
const defaultPageLimit = arg('--limit', 200);

// Async, read-only, no shell, no optional locks, no path quoting
async function git(args, maxBuffer = 64 * 1024 * 1024) {
  const { stdout } = await execFileAsync(
    'git',
    ['--no-optional-locks', '-c', 'core.quotePath=false', ...args],
    { encoding: 'utf8', maxBuffer, windowsHide: true }
  );
  return stdout;
}

const isHash = (s) => typeof s === 'string' && /^[0-9a-f]{40,64}$/.test(s);

function splitNthSpace(str, n) {
  let idx = -1;
  for (let i = 0; i < n; i++) {
    idx = str.indexOf(' ', idx + 1);
    if (idx < 0) return [str, ''];
  }
  return [str.slice(0, idx), str.slice(idx + 1)];
}

function parseNumstatZ(raw) {
  const parts = raw.split('\0');
  const files = [];
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i].replace(/^\r?\n/, '');
    if (!line) continue;
    const m = line.match(/^(\d+|-)\t(\d+|-)\t(.*)$/);
    if (!m) continue;
    const [, a, r, p] = m;
    const binary = a === '-' || r === '-';
    const added = binary ? 0 : Number(a) || 0;
    const removed = binary ? 0 : Number(r) || 0;
    if (p === '') {
      const oldPath = parts[++i] || '';
      const newPath = parts[++i] || '';
      if (newPath) {
        files.push({ path: newPath, oldPath, renamed: true, binary, added, removed });
      }
    } else {
      files.push({ path: p, oldPath: null, renamed: false, binary, added, removed });
    }
  }
  return files;
}

function parseStatusZ(raw) {
  const parts = raw.split('\0');
  const files = [];
  let stagedCount = 0;
  let unstagedCount = 0;
  let untrackedCount = 0;

  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i];
    if (!rec) continue;
    const code = rec[0];
    if (code === '?') {
      const p = rec.slice(2);
      if (p) {
        untrackedCount++;
        files.push({ path: p, oldPath: null, xy: '??', staged: false, unstaged: false, untracked: true });
      }
    } else if (code === '1') {
      const [meta, p] = splitNthSpace(rec, 8);
      const xy = meta.split(' ')[1] || '..';
      const staged = xy[0] !== '.';
      const unstaged = xy[1] !== '.';
      if (staged) stagedCount++;
      if (unstaged) unstagedCount++;
      if (p) files.push({ path: p, oldPath: null, xy, staged, unstaged, untracked: false });
    } else if (code === '2') {
      const [meta, p] = splitNthSpace(rec, 9);
      const oldPath = parts[++i] || null;
      const xy = meta.split(' ')[1] || '..';
      const staged = xy[0] !== '.';
      const unstaged = xy[1] !== '.';
      if (staged) stagedCount++;
      if (unstaged) unstagedCount++;
      if (p) files.push({ path: p, oldPath, xy, staged, unstaged, untracked: false });
    } else if (code === 'u') {
      const [meta, p] = splitNthSpace(rec, 10);
      const xy = meta.split(' ')[1] || 'UU';
      unstagedCount++;
      if (p) files.push({ path: p, oldPath: null, xy, staged: false, unstaged: true, untracked: false });
    }
  }
  return { stagedCount, unstagedCount, untrackedCount, files };
}

// Static assets loaded into memory on startup
const publicDir = path.resolve(__dirname, '../public');
const staticCache = new Map();

async function loadStaticAssets() {
  const addFile = async (urlPath, filePath, mime) => {
    const raw = fs.readFileSync(filePath);
    const gz = await zlibGzip(raw);
    const etag = '"' + crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16) + '"';
    staticCache.set(urlPath, { raw, gz, mime, etag });
  };
  await addFile('/', path.join(publicDir, 'index.html'), 'text/html; charset=utf-8');
  await addFile('/app.css', path.join(publicDir, 'app.css'), 'text/css; charset=utf-8');
  await addFile('/logo.svg', path.join(publicDir, 'logo.svg'), 'image/svg+xml; charset=utf-8');
  const distDir = path.join(publicDir, 'dist');
  if (fs.existsSync(distDir)) {
    for (const f of fs.readdirSync(distDir)) {
      if (f.endsWith('.js')) {
        await addFile('/dist/' + f, path.join(distDir, f), 'text/javascript; charset=utf-8');
      }
    }
  }
}

// In-memory caches keyed by ref signature
let cachedRefsSig = '';
let cachedRefsData = null;
const treeCache = new Map(); // key: `${sig}:${offset}:${limit}:${until}` -> { json, gz, etag }
const treeInFlight = new Map();
const treeStatsCache = new Map(); // key: `${sig}:${offset}:${limit}` -> { json, gz }
let aheadCache = { sig: '', payload: null };
let statsCache = {
  sig: '',
  quickPayload: null,
  fullPayload: null,
  running: false,
  processed: 0,
  totalCommits: 0,
  contributors: [],
  weekly: [],
  error: '',
};
const commitFilesCache = new Map(); // hash -> { message, files }

async function getRefSnapshot() {
  let showRefOut = '';
  let headHash = '';
  try {
    showRefOut = await git(['show-ref']);
  } catch {
    showRefOut = '';
  }
  try {
    headHash = (await git(['rev-parse', '--verify', 'HEAD'])).trim();
  } catch {
    headHash = '';
  }
  const sig = crypto.createHash('sha1').update(showRefOut + '\n' + headHash).digest('hex');

  if (sig === cachedRefsSig && cachedRefsData) {
    return { sig, ...cachedRefsData };
  }

  // Single git for-each-ref call for all local branches, remote branches, and tags
  let refsOut = '';
  try {
    refsOut = await git([
      'for-each-ref',
      '--sort=-committerdate',
      '--format=%(refname)\t%(refname:short)\t%(objectname)\t%(*objectname)',
      'refs/heads',
      'refs/remotes',
      'refs/tags',
    ]);
  } catch {
    refsOut = '';
  }

  const branches = [];
  const tags = [];
  const knownRefs = new Set();

  for (const line of refsOut.split('\n')) {
    if (!line) continue;
    const [full, short, obj, peeled] = line.split('\t');
    const tip = peeled || obj;
    if (!full || !short || !tip) continue;

    if (full.startsWith('refs/heads/')) {
      knownRefs.add(short);
      knownRefs.add(full);
      branches.push({ name: short, full, tip, remote: false });
    } else if (full.startsWith('refs/remotes/')) {
      if (short.endsWith('/HEAD')) continue;
      knownRefs.add(short);
      knownRefs.add(full);
      branches.push({ name: short, full, tip, remote: true });
    } else if (full.startsWith('refs/tags/')) {
      knownRefs.add(short);
      knownRefs.add(full);
      tags.push({ name: short, full, tip });
    }
  }

  const localNames = branches.filter((b) => !b.remote).map((b) => b.name);
  const base =
    ['main', 'master'].find((b) => localNames.includes(b)) ||
    localNames[0] ||
    branches[0]?.name ||
    '';

  cachedRefsSig = sig;
  cachedRefsData = { headHash, branches, tags, base, knownRefs };
  treeCache.clear();
  treeStatsCache.clear();
  aheadCache = { sig: '', payload: null };
  statsCache = {
    sig: '',
    quickPayload: null,
    fullPayload: null,
    running: false,
    processed: 0,
    totalCommits: 0,
    contributors: [],
    weekly: [],
    error: '',
  };

  return { sig, ...cachedRefsData };
}

function parseLogCommits(out) {
  if (!out) return [];
  return out
    .split('\x1e')
    .slice(1)
    .map((r) => {
      const [hash, p, author, date, refs, subject = ''] = r.split('\x1f');
      return {
        hash,
        parents: p ? p.split(' ') : [],
        author,
        date,
        refs: refs ? refs.split(', ') : [],
        subject: subject.replace(/\r?\n$/, ''),
        files: null,
        added: null,
        removed: null,
      };
    });
}

async function getTreePage(offset, limit, untilHash) {
  const snap = await getRefSnapshot();
  const safeUntil = isHash(untilHash) ? untilHash : '';
  const key = `${snap.sig}:${offset}:${limit}:${safeUntil}`;

  if (treeCache.has(key)) return treeCache.get(key);
  if (treeInFlight.has(key)) return treeInFlight.get(key);

  const task = (async () => {
    // Empty repository check
    if (!snap.headHash && snap.branches.length === 0 && snap.tags.length === 0) {
      const payload = JSON.stringify({
        sig: snap.sig,
        headHash: '',
        commits: [],
        branches: [],
        tags: [],
        base: '',
        offset: 0,
        hasMore: false,
        empty: true,
      });
      const gz = await zlibGzip(payload);
      const entry = { json: payload, gz, etag: `"${snap.sig}-empty"` };
      treeCache.set(key, entry);
      return entry;
    }

    let fetchCount = limit + 1;
    let effectiveOffset = offset;

    // If jumping to a branch tip beyond current window, compute how many commits are needed
    if (safeUntil && effectiveOffset === 0) {
      try {
        const listOut = await git([
          'log',
          '--branches',
          '--remotes',
          '--tags',
          'HEAD',
          '--date-order',
          '--format=%H',
        ]);
        const hashes = listOut.trim().split('\n');
        const idx = hashes.indexOf(safeUntil);
        if (idx >= 0 && idx + 50 > fetchCount) {
          fetchCount = Math.min(hashes.length, idx + 50) + 1;
        }
      } catch {}
    }

    // Fast log without --shortstat
    const args = [
      'log',
      '--branches',
      '--remotes',
      '--tags',
      'HEAD',
      '--date-order',
      '--use-mailmap',
      `--skip=${effectiveOffset}`,
      `-n${fetchCount}`,
      '--format=%x1e%H%x1f%P%x1f%aN%x1f%aI%x1f%D%x1f%s',
    ];

    let out = '';
    try {
      out = await git(args);
    } catch (err) {
      // Distinguish unborn branch from genuine git error
      if (/does not have any commits yet|bad default revision/i.test(err.stderr || err.message)) {
        const payload = JSON.stringify({
          sig: snap.sig,
          headHash: '',
          commits: [],
          branches: snap.branches,
          tags: snap.tags,
          base: snap.base,
          offset: 0,
          hasMore: false,
          empty: true,
        });
        const gz = await zlibGzip(payload);
        const entry = { json: payload, gz, etag: `"${snap.sig}-empty"` };
        treeCache.set(key, entry);
        return entry;
      }
      throw err;
    }

    const parsed = parseLogCommits(out);
    const actualLimit = fetchCount - 1;
    const hasMore = parsed.length > actualLimit;
    const commits = hasMore ? parsed.slice(0, actualLimit) : parsed;

    const payload = JSON.stringify({
      sig: snap.sig,
      headHash: snap.headHash,
      commits,
      branches: snap.branches,
      tags: snap.tags,
      base: snap.base,
      offset: effectiveOffset,
      nextOffset: effectiveOffset + commits.length,
      hasMore,
      empty: false,
    });
    const gz = await zlibGzip(payload);
    const etag = '"' + crypto.createHash('sha1').update(key + payload.length).digest('hex').slice(0, 16) + '"';
    const entry = { json: payload, gz, etag };
    treeCache.set(key, entry);
    return entry;
  })();

  treeInFlight.set(key, task);
  try {
    return await task;
  } finally {
    treeInFlight.delete(key);
  }
}

async function getTreeStats(offset, limit) {
  const snap = await getRefSnapshot();
  const key = `${snap.sig}:${offset}:${limit}`;
  if (treeStatsCache.has(key)) return treeStatsCache.get(key);

  if (!snap.headHash && snap.branches.length === 0) {
    return { json: '{"stats":{}}', gz: await zlibGzip('{"stats":{}}') };
  }

  const out = await git([
    'log',
    '--branches',
    '--remotes',
    '--tags',
    'HEAD',
    '--date-order',
    '--diff-merges=first-parent',
    '--shortstat',
    `--skip=${offset}`,
    `-n${limit}`,
    '--format=%x1e%H%x1f',
  ]);

  const stats = {};
  const n = (s, re) => Number((s.match(re) || [])[1] || 0);
  for (const r of out.split('\x1e').slice(1)) {
    const [hash, stat = ''] = r.split('\x1f');
    if (hash) {
      stats[hash] = {
        files: n(stat, /(\d+) file/),
        added: n(stat, /(\d+) insertion/),
        removed: n(stat, /(\d+) deletion/),
      };
    }
  }
  const json = JSON.stringify({ sig: snap.sig, stats });
  const gz = await zlibGzip(json);
  const entry = { json, gz };
  treeStatsCache.set(key, entry);
  return entry;
}

async function getAheadCounts() {
  const snap = await getRefSnapshot();
  if (aheadCache.sig === snap.sig && aheadCache.payload) return aheadCache.payload;

  const baseBranch = snap.branches.find((b) => b.name === snap.base);
  const ahead = {};

  if (baseBranch) {
    const others = snap.branches.filter((b) => b.name !== snap.base);
    // Run in bounded batches of 12 so we never overwhelm OS descriptors
    for (let i = 0; i < others.length; i += 12) {
      const batch = others.slice(i, i + 12);
      await Promise.all(
        batch.map(async (b) => {
          try {
            const c = await git(['rev-list', '--count', `${baseBranch.tip}..${b.tip}`]);
            ahead[b.name] = Number(c.trim()) || 0;
          } catch {
            ahead[b.name] = 0;
          }
        })
      );
    }
  }

  const json = JSON.stringify({ sig: snap.sig, base: snap.base, ahead });
  const gz = await zlibGzip(json);
  aheadCache = { sig: snap.sig, payload: { json, gz } };
  return aheadCache.payload;
}

async function getCommitDetail(hash) {
  if (commitFilesCache.has(hash)) return commitFilesCache.get(hash);
  const raw = await git(['show', '-m', '--first-parent', '--numstat', '-z', '-M', '--format=%B%x00', hash, '--']);
  const nulIdx = raw.indexOf('\0');
  const message = (nulIdx >= 0 ? raw.slice(0, nulIdx) : raw).trim();
  const statRaw = nulIdx >= 0 ? raw.slice(nulIdx + 1) : '';
  const files = parseNumstatZ(statRaw);
  const detail = { message, files };
  if (commitFilesCache.size > 500) {
    const firstKey = commitFilesCache.keys().next().value;
    commitFilesCache.delete(firstKey);
  }
  commitFilesCache.set(hash, detail);
  return detail;
}

function validateRefOrHash(val, snap) {
  if (typeof val !== 'string' || !val || val.startsWith('-')) return null;
  if (isHash(val) || snap.knownRefs.has(val)) return val;
  return null;
}

function aggregateCommitRecord(chunk, byPerson, byWeek) {
  const [name = 'Unknown', email = '', date = '', rest = ''] = chunk.split('\x1f');
  const key = `${name} <${email.toLowerCase()}>`;
  let person = byPerson.get(key);
  if (!person) {
    person = { name, email, commits: 0, added: 0, removed: 0 };
    byPerson.set(key, person);
  }
  person.commits++;

  let commitAdded = 0;
  let commitRemoved = 0;
  if (rest) {
    for (const f of parseNumstatZ(rest)) {
      commitAdded += f.added;
      commitRemoved += f.removed;
    }
    person.added += commitAdded;
    person.removed += commitRemoved;
  }

  if (date) {
    const d = new Date(date);
    if (!Number.isNaN(d.getTime())) {
      const day = (d.getUTCDay() + 6) % 7;
      d.setUTCDate(d.getUTCDate() - day);
      const weekKey = d.toISOString().slice(0, 10);
      let wk = byWeek.get(weekKey);
      if (!wk) {
        wk = { week: weekKey, count: 0, added: 0, removed: 0, users: new Map() };
        byWeek.set(weekKey, wk);
      }
      wk.count++;
      wk.added += commitAdded;
      wk.removed += commitRemoved;
      let wu = wk.users.get(key);
      if (!wu) {
        wu = { name, email, commits: 0, added: 0, removed: 0 };
        wk.users.set(key, wu);
      }
      wu.commits++;
      wu.added += commitAdded;
      wu.removed += commitRemoved;
    }
  }
}

function formatWeeklyList(byWeek) {
  return Array.from(byWeek.values())
    .sort((a, b) => a.week.localeCompare(b.week))
    .slice(-26)
    .map((wk) => ({
      week: wk.week,
      count: wk.count,
      added: wk.added,
      removed: wk.removed,
      contributors: Array.from(wk.users.values()).sort((a, b) => b.commits - a.commits),
    }));
}

async function getQuickContributorStats(snap) {
  if (statsCache.sig === snap.sig && statsCache.quickPayload) return statsCache.quickPayload;

  if (!snap.headHash && snap.branches.length === 0) {
    const json = JSON.stringify({ sig: snap.sig, done: true, contributors: [], weekly: [], totalCommits: 0 });
    const gz = await zlibGzip(json);
    return { json, gz };
  }

  const out = await git(
    [
      'log',
      '--branches',
      '--remotes',
      '--tags',
      'HEAD',
      '--use-mailmap',
      '--format=%x1e%aN%x1f%aE%x1f%aI',
    ],
    128 * 1024 * 1024
  );

  const byPerson = new Map();
  const byWeek = new Map();
  let totalCommits = 0;

  for (const chunk of out.split('\x1e').slice(1)) {
    totalCommits++;
    aggregateCommitRecord(chunk.replace(/\r?\n$/, ''), byPerson, byWeek);
  }

  const contributors = Array.from(byPerson.values())
    .map((p) => ({ ...p, added: null, removed: null }))
    .sort((a, b) => b.commits - a.commits);
  const weekly = formatWeeklyList(byWeek);

  const json = JSON.stringify({
    sig: snap.sig,
    done: false,
    processed: 0,
    totalCommits,
    contributors,
    weekly,
  });
  const gz = await zlibGzip(json);
  statsCache.sig = snap.sig;
  statsCache.totalCommits = totalCommits;
  if (!statsCache.contributors.length) {
    statsCache.contributors = contributors;
    statsCache.weekly = weekly;
  }
  statsCache.quickPayload = { json, gz };
  return statsCache.quickPayload;
}

function startBackgroundLineStats(snap) {
  if (statsCache.sig === snap.sig && (statsCache.running || statsCache.fullPayload)) return;
  const currentSig = snap.sig;
  statsCache.sig = currentSig;
  statsCache.running = true;
  statsCache.error = '';
  statsCache.processed = 0;

  const byPerson = new Map();
  const byWeek = new Map();
  let totalCommits = 0;
  let leftover = '';

  const child = spawn(
    'git',
    [
      '--no-optional-locks',
      '-c',
      'core.quotePath=false',
      'log',
      '--branches',
      '--remotes',
      '--tags',
      'HEAD',
      '--use-mailmap',
      '--numstat',
      '-z',
      '--format=%x1e%aN%x1f%aE%x1f%aI%x1f',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
  );

  let stderrBuf = '';
  const flushSnapshot = () => {
    if (statsCache.sig !== currentSig) return;
    statsCache.processed = totalCommits;
    statsCache.contributors = Array.from(byPerson.values()).sort((a, b) => b.commits - a.commits);
    statsCache.weekly = formatWeeklyList(byWeek);
  };

  child.stdout.on('data', (buf) => {
    if (statsCache.sig !== currentSig) {
      child.kill();
      return;
    }
    const text = leftover + buf.toString('utf8');
    const parts = text.split('\x1e');
    leftover = parts.pop() || '';
    for (const chunk of parts) {
      if (!chunk) continue;
      totalCommits++;
      aggregateCommitRecord(chunk, byPerson, byWeek);
    }
    if (totalCommits % 100 === 0) flushSnapshot();
  });

  child.stderr.on('data', (d) => {
    stderrBuf += d.toString('utf8');
  });

  child.on('close', async (code) => {
    if (statsCache.sig !== currentSig) return;
    if (leftover) {
      totalCommits++;
      aggregateCommitRecord(leftover, byPerson, byWeek);
      leftover = '';
    }
    statsCache.running = false;
    if (code !== 0 && totalCommits === 0) {
      statsCache.error = stderrBuf.trim() || 'Could not compute line stats';
      return;
    }
    flushSnapshot();
    const json = JSON.stringify({
      sig: currentSig,
      done: true,
      processed: totalCommits,
      totalCommits: Math.max(statsCache.totalCommits, totalCommits),
      contributors: statsCache.contributors,
      weekly: statsCache.weekly,
    });
    const gz = await zlibGzip(json);
    if (statsCache.sig === currentSig) {
      statsCache.fullPayload = { json, gz };
    }
  });
}

async function getContributorStats(quickOnly) {
  const snap = await getRefSnapshot();
  if (statsCache.sig === snap.sig && statsCache.fullPayload) {
    return statsCache.fullPayload;
  }

  if (quickOnly) {
    const q = await getQuickContributorStats(snap);
    startBackgroundLineStats(snap);
    return q;
  }

  if (statsCache.sig !== snap.sig || (!statsCache.running && !statsCache.quickPayload)) {
    await getQuickContributorStats(snap);
  }
  startBackgroundLineStats(snap);

  if (statsCache.error) {
    return { json: JSON.stringify({ error: statsCache.error }), status: 500 };
  }

  return {
    json: JSON.stringify({
      sig: snap.sig,
      done: false,
      processed: statsCache.processed,
      totalCommits: Math.max(statsCache.totalCommits, statsCache.processed),
      contributors: statsCache.contributors,
      weekly: statsCache.weekly,
    }),
  };
}

async function sendCompressed(req, res, code, contentType, bodyOrCacheEntry, extraHeaders = {}) {
  const acceptsGzip = (req.headers['accept-encoding'] || '').includes('gzip');
  const headers = {
    'Content-Type': contentType,
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:",
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  };

  if (bodyOrCacheEntry && typeof bodyOrCacheEntry === 'object' && 'raw' in bodyOrCacheEntry) {
    if (bodyOrCacheEntry.etag && req.headers['if-none-match'] === bodyOrCacheEntry.etag) {
      res.writeHead(304, { ETag: bodyOrCacheEntry.etag });
      return res.end();
    }
    if (bodyOrCacheEntry.etag) headers.ETag = bodyOrCacheEntry.etag;
    if (acceptsGzip && bodyOrCacheEntry.gz) {
      headers['Content-Encoding'] = 'gzip';
      res.writeHead(code, headers);
      return res.end(bodyOrCacheEntry.gz);
    }
    res.writeHead(code, headers);
    return res.end(bodyOrCacheEntry.raw);
  }

  if (bodyOrCacheEntry && typeof bodyOrCacheEntry === 'object' && 'json' in bodyOrCacheEntry) {
    if (bodyOrCacheEntry.etag && req.headers['if-none-match'] === bodyOrCacheEntry.etag) {
      res.writeHead(304, { ETag: bodyOrCacheEntry.etag });
      return res.end();
    }
    if (bodyOrCacheEntry.etag) headers.ETag = bodyOrCacheEntry.etag;
    if (acceptsGzip && bodyOrCacheEntry.gz) {
      headers['Content-Encoding'] = 'gzip';
      res.writeHead(code, headers);
      return res.end(bodyOrCacheEntry.gz);
    }
    res.writeHead(code, headers);
    return res.end(bodyOrCacheEntry.json);
  }

  const str = typeof bodyOrCacheEntry === 'string' ? bodyOrCacheEntry : JSON.stringify(bodyOrCacheEntry);
  if (acceptsGzip && str.length > 512) {
    const gz = await zlibGzip(str);
    headers['Content-Encoding'] = 'gzip';
    res.writeHead(code, headers);
    return res.end(gz);
  }
  res.writeHead(code, headers);
  return res.end(str);
}

async function checkStartup() {
  let verOut = '';
  try {
    verOut = await git(['--version']);
  } catch {
    console.error('Git is not installed or not in PATH.');
    process.exit(1);
  }
  const m = verOut.match(/(\d+)\.(\d+)/);
  if (!m || Number(m[1]) < 2 || (Number(m[1]) === 2 && Number(m[2]) < 31)) {
    console.error(`Git 2.31 or newer is required (found: ${verOut.trim()}).`);
    process.exit(1);
  }
  try {
    await git(['rev-parse', '--git-dir']);
  } catch {
    console.error('Run gittree inside a Git repository.');
    process.exit(1);
  }
}

async function start() {
  await checkStartup();
  await loadStaticAssets();

  const server = http.createServer(async (req, res) => {
    // Block external sites from reading repo via DNS rebinding
    if (![`localhost:${port}`, `127.0.0.1:${port}`].includes(req.headers.host)) {
      return sendCompressed(req, res, 403, 'text/plain; charset=utf-8', 'Forbidden');
    }

    try {
      const u = new URL(req.url, 'http://localhost');
      const p = u.pathname;

      // Static built files only (cached in memory)
      if (staticCache.has(p)) {
        const asset = staticCache.get(p);
        return sendCompressed(req, res, 200, asset.mime, asset, { 'Cache-Control': 'no-cache' });
      }

      if (p === '/api/tree') {
        const offset = Math.max(0, Number(u.searchParams.get('offset')) || 0);
        const limit = Math.min(5000, Math.max(1, Number(u.searchParams.get('limit')) || defaultPageLimit));
        const until = u.searchParams.get('until') || '';
        const entry = await getTreePage(offset, limit, until);
        return sendCompressed(req, res, 200, 'application/json; charset=utf-8', entry, {
          'Cache-Control': 'no-cache',
        });
      }

      if (p === '/api/tree-stats') {
        const offset = Math.max(0, Number(u.searchParams.get('offset')) || 0);
        const limit = Math.min(5000, Math.max(1, Number(u.searchParams.get('limit')) || defaultPageLimit));
        const entry = await getTreeStats(offset, limit);
        return sendCompressed(req, res, 200, 'application/json; charset=utf-8', entry);
      }

      if (p === '/api/ahead') {
        const entry = await getAheadCounts();
        return sendCompressed(req, res, 200, 'application/json; charset=utf-8', entry);
      }

      if (p === '/api/commit') {
        const h = u.searchParams.get('hash') || '';
        if (!isHash(h)) {
          return sendCompressed(req, res, 400, 'application/json; charset=utf-8', { error: 'Invalid commit hash' });
        }
        const detail = await getCommitDetail(h);
        return sendCompressed(req, res, 200, 'application/json; charset=utf-8', detail);
      }

      if (p === '/api/diff') {
        const h = u.searchParams.get('hash') || '';
        const file = u.searchParams.get('file') || '';
        if (!isHash(h) || !file) {
          return sendCompressed(req, res, 400, 'application/json; charset=utf-8', { error: 'Invalid parameters' });
        }
        const detail = await getCommitDetail(h);
        const match = detail.files.find((f) => f.path === file);
        if (!match) {
          return sendCompressed(req, res, 403, 'application/json; charset=utf-8', { error: 'File not in commit' });
        }
        if (match.binary) {
          return sendCompressed(req, res, 200, 'application/json; charset=utf-8', { binary: true, diff: '' });
        }
        const pathArgs = match.renamed && match.oldPath ? [match.oldPath, match.path] : [match.path];
        const diff = await git([
          'show',
          '-m',
          '--first-parent',
          '-M',
          '--no-ext-diff',
          '--no-textconv',
          '--format=',
          h,
          '--',
          ...pathArgs,
        ]);
        const isBin = /Binary files .* differ|GIT binary patch/m.test(diff);
        return sendCompressed(req, res, 200, 'application/json; charset=utf-8', {
          binary: isBin,
          diff: isBin ? '' : diff,
        });
      }

      if (p === '/api/compare') {
        const snap = await getRefSnapshot();
        const a = validateRefOrHash(u.searchParams.get('a'), snap);
        const b = validateRefOrHash(u.searchParams.get('b'), snap);
        const mode = u.searchParams.get('mode') === 'double' ? 'double' : 'triple';
        if (!a || !b) {
          return sendCompressed(req, res, 400, 'application/json; charset=utf-8', { error: 'Invalid ref or hash' });
        }
        const diffRange = mode === 'triple' ? `${a}...${b}` : `${a}..${b}`;
        const [logOut, numstatOut] = await Promise.all([
          git([
            'log',
            '--date-order',
            '--use-mailmap',
            '--format=%x1e%H%x1f%P%x1f%aN%x1f%aI%x1f%D%x1f%s',
            '--end-of-options',
            `${a}..${b}`,
          ]).catch(() => ''),
          git(['diff', '--numstat', '-z', '-M', '--no-ext-diff', '--no-textconv', '--end-of-options', diffRange]),
        ]);
        return sendCompressed(req, res, 200, 'application/json; charset=utf-8', {
          a,
          b,
          mode,
          commits: parseLogCommits(logOut),
          files: parseNumstatZ(numstatOut),
        });
      }

      if (p === '/api/compare-diff') {
        const snap = await getRefSnapshot();
        const a = validateRefOrHash(u.searchParams.get('a'), snap);
        const b = validateRefOrHash(u.searchParams.get('b'), snap);
        const mode = u.searchParams.get('mode') === 'double' ? 'double' : 'triple';
        const file = u.searchParams.get('file') || '';
        if (!a || !b || !file) {
          return sendCompressed(req, res, 400, 'application/json; charset=utf-8', { error: 'Invalid parameters' });
        }
        const diffRange = mode === 'triple' ? `${a}...${b}` : `${a}..${b}`;
        const numstatOut = await git(['diff', '--numstat', '-z', '-M', '--no-ext-diff', '--no-textconv', '--end-of-options', diffRange]);
        const match = parseNumstatZ(numstatOut).find((f) => f.path === file);
        if (!match) {
          return sendCompressed(req, res, 403, 'application/json; charset=utf-8', { error: 'File not in diff' });
        }
        if (match.binary) {
          return sendCompressed(req, res, 200, 'application/json; charset=utf-8', { binary: true, diff: '' });
        }
        const pathArgs = match.renamed && match.oldPath ? [match.oldPath, match.path] : [match.path];
        const diff = await git([
          'diff',
          '--no-ext-diff',
          '--no-textconv',
          '--end-of-options',
          diffRange,
          '--',
          ...pathArgs,
        ]);
        return sendCompressed(req, res, 200, 'application/json; charset=utf-8', { binary: false, diff });
      }

      if (p === '/api/status') {
        const raw = await git(['status', '--porcelain=v2', '-z']);
        const status = parseStatusZ(raw);
        return sendCompressed(req, res, 200, 'application/json; charset=utf-8', status);
      }

      if (p === '/api/status-diff') {
        const kind = u.searchParams.get('kind') === 'staged' ? 'staged' : 'unstaged';
        const file = u.searchParams.get('file') || '';
        if (!file) {
          return sendCompressed(req, res, 400, 'application/json; charset=utf-8', { error: 'Missing file' });
        }
        const raw = await git(['status', '--porcelain=v2', '-z']);
        const status = parseStatusZ(raw);
        const match = status.files.find((f) => f.path === file && (kind === 'staged' ? f.staged : f.unstaged));
        if (!match) {
          return sendCompressed(req, res, 403, 'application/json; charset=utf-8', { error: 'File not in status' });
        }
        const args =
          kind === 'staged'
            ? ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--', file]
            : ['diff', '--no-ext-diff', '--no-textconv', '--', file];
        const diff = await git(args);
        const binary = /Binary files .* differ|GIT binary patch/m.test(diff);
        return sendCompressed(req, res, 200, 'application/json; charset=utf-8', { binary, diff: binary ? '' : diff });
      }

      if (p === '/api/stats') {
        const quick = u.searchParams.get('quick') === '1';
        const entry = await getContributorStats(quick);
        return sendCompressed(req, res, entry.status || 200, 'application/json; charset=utf-8', entry);
      }

      return sendCompressed(req, res, 404, 'text/plain; charset=utf-8', 'Not found');
    } catch (err) {
      return sendCompressed(req, res, 500, 'application/json; charset=utf-8', {
        error: err.stderr?.trim() || err.message || 'Git read failed',
      });
    }
  });

  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is busy. Try --port ${port + 1}` : e.message);
    process.exit(1);
  });

  server.listen(port, '127.0.0.1', () => {
    console.log(`Git tree: http://localhost:${port}  (Ctrl+C to stop)`);
  });
}

start();
