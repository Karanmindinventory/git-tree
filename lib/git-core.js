const zlib = require('zlib');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);
const zlibGzip = promisify(zlib.gzip);

class CoreError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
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

async function checkGitVersion(cwd = process.cwd()) {
  let verOut = '';
  try {
    const { stdout } = await execFileAsync('git', ['--version'], {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
    });
    verOut = stdout;
  } catch {
    throw new Error('Git is not installed or not in PATH.');
  }
  const m = verOut.match(/(\d+)\.(\d+)/);
  if (!m || Number(m[1]) < 2 || (Number(m[1]) === 2 && Number(m[2]) < 31)) {
    throw new Error(`Git 2.31 or newer is required (found: ${verOut.trim()}).`);
  }
}

function createGitCore(repoDir = process.cwd()) {
  // Async, read-only, no shell, no optional locks, no path quoting
  async function git(args, maxBuffer = 64 * 1024 * 1024) {
    const { stdout } = await execFileAsync(
      'git',
      ['--no-optional-locks', '-c', 'core.quotePath=false', ...args],
      { cwd: repoDir, encoding: 'utf8', maxBuffer, windowsHide: true }
    );
    return stdout;
  }

  async function checkRepo() {
    try {
      await git(['rev-parse', '--git-dir']);
    } catch {
      throw new CoreError(400, `Not a Git repository: ${repoDir}`);
    }
  }

  // Per-repository in-memory caches keyed by ref signature
  let cachedRefsSig = '';
  let cachedRefsData = null;
  const treeCache = new Map();
  const treeInFlight = new Map();
  const treeStatsCache = new Map();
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
    waiters: [],
  };
  const commitFilesCache = new Map();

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
      waiters: [],
    };

    return { sig, ...cachedRefsData };
  }

  async function getTreePage(offset = 0, limit = 200, untilHash = '') {
    const snap = await getRefSnapshot();
    const safeUntil = isHash(untilHash) ? untilHash : '';
    const key = `${snap.sig}:${offset}:${limit}:${safeUntil}`;

    if (treeCache.has(key)) return treeCache.get(key);
    if (treeInFlight.has(key)) return treeInFlight.get(key);

    const task = (async () => {
      if (!snap.headHash && snap.branches.length === 0 && snap.tags.length === 0) {
        const data = {
          sig: snap.sig,
          headHash: '',
          commits: [],
          branches: [],
          tags: [],
          base: '',
          offset: 0,
          hasMore: false,
          empty: true,
        };
        const json = JSON.stringify(data);
        const gz = await zlibGzip(json);
        const entry = { data, json, gz, etag: `"${snap.sig}-empty"` };
        treeCache.set(key, entry);
        return entry;
      }

      let fetchCount = limit + 1;
      if (safeUntil && offset === 0) {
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

      const args = [
        'log',
        '--branches',
        '--remotes',
        '--tags',
        'HEAD',
        '--date-order',
        '--use-mailmap',
        `--skip=${offset}`,
        `-n${fetchCount}`,
        '--format=%x1e%H%x1f%P%x1f%aN%x1f%aI%x1f%D%x1f%s',
      ];

      let out = '';
      try {
        out = await git(args);
      } catch (err) {
        if (/does not have any commits yet|bad default revision/i.test(err.stderr || err.message)) {
          const data = {
            sig: snap.sig,
            headHash: '',
            commits: [],
            branches: snap.branches,
            tags: snap.tags,
            base: snap.base,
            offset: 0,
            hasMore: false,
            empty: true,
          };
          const json = JSON.stringify(data);
          const gz = await zlibGzip(json);
          const entry = { data, json, gz, etag: `"${snap.sig}-empty"` };
          treeCache.set(key, entry);
          return entry;
        }
        throw err;
      }

      const parsed = parseLogCommits(out);
      const actualLimit = fetchCount - 1;
      const hasMore = parsed.length > actualLimit;
      const commits = hasMore ? parsed.slice(0, actualLimit) : parsed;

      const data = {
        sig: snap.sig,
        headHash: snap.headHash,
        commits,
        branches: snap.branches,
        tags: snap.tags,
        base: snap.base,
        offset,
        nextOffset: offset + commits.length,
        hasMore,
        empty: false,
      };
      const json = JSON.stringify(data);
      const gz = await zlibGzip(json);
      const etag = '"' + crypto.createHash('sha1').update(key + json.length).digest('hex').slice(0, 16) + '"';
      const entry = { data, json, gz, etag };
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

  async function getTreeStats(offset = 0, limit = 200) {
    const snap = await getRefSnapshot();
    const key = `${snap.sig}:${offset}:${limit}`;
    if (treeStatsCache.has(key)) return treeStatsCache.get(key);

    if (!snap.headHash && snap.branches.length === 0) {
      const data = { sig: snap.sig, stats: {} };
      const json = JSON.stringify(data);
      return { data, json, gz: await zlibGzip(json) };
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
    const data = { sig: snap.sig, stats };
    const json = JSON.stringify(data);
    const gz = await zlibGzip(json);
    const entry = { data, json, gz };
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

    const data = { sig: snap.sig, base: snap.base, ahead };
    const json = JSON.stringify(data);
    const gz = await zlibGzip(json);
    aheadCache = { sig: snap.sig, payload: { data, json, gz } };
    return aheadCache.payload;
  }

  async function getCommitDetail(hash) {
    if (!isHash(hash)) throw new CoreError(400, 'Invalid commit hash');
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

  async function getCommitDiff(hash, file) {
    if (!isHash(hash) || !file) throw new CoreError(400, 'Invalid parameters');
    const detail = await getCommitDetail(hash);
    const match = detail.files.find((f) => f.path === file);
    if (!match) throw new CoreError(403, 'File not in commit');
    if (match.binary) return { binary: true, diff: '' };
    const pathArgs = match.renamed && match.oldPath ? [match.oldPath, match.path] : [match.path];
    const diff = await git([
      'show',
      '-m',
      '--first-parent',
      '-M',
      '--no-ext-diff',
      '--no-textconv',
      '--format=',
      hash,
      '--',
      ...pathArgs,
    ]);
    const isBin = /Binary files .* differ|GIT binary patch/m.test(diff);
    return { binary: isBin, diff: isBin ? '' : diff };
  }

  function validateRefOrHash(val, snap) {
    if (typeof val !== 'string' || !val || val.startsWith('-')) return null;
    if (isHash(val) || snap.knownRefs.has(val)) return val;
    return null;
  }

  async function compareRefs(refA, refB, modeParam = 'triple') {
    const snap = await getRefSnapshot();
    const a = validateRefOrHash(refA, snap);
    const b = validateRefOrHash(refB, snap);
    const mode = modeParam === 'double' ? 'double' : 'triple';
    if (!a || !b) throw new CoreError(400, 'Invalid ref or hash');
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
    return {
      a,
      b,
      mode,
      commits: parseLogCommits(logOut),
      files: parseNumstatZ(numstatOut),
    };
  }

  async function compareDiff(refA, refB, modeParam = 'triple', file = '') {
    const snap = await getRefSnapshot();
    const a = validateRefOrHash(refA, snap);
    const b = validateRefOrHash(refB, snap);
    const mode = modeParam === 'double' ? 'double' : 'triple';
    if (!a || !b || !file) throw new CoreError(400, 'Invalid parameters');
    const diffRange = mode === 'triple' ? `${a}...${b}` : `${a}..${b}`;
    const numstatOut = await git(['diff', '--numstat', '-z', '-M', '--no-ext-diff', '--no-textconv', '--end-of-options', diffRange]);
    const match = parseNumstatZ(numstatOut).find((f) => f.path === file);
    if (!match) throw new CoreError(403, 'File not in diff');
    if (match.binary) return { binary: true, diff: '' };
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
    const isBin = /Binary files .* differ|GIT binary patch/m.test(diff);
    return { binary: isBin, diff: isBin ? '' : diff };
  }

  async function getStatus() {
    const raw = await git(['status', '--porcelain=v2', '-z']);
    return parseStatusZ(raw);
  }

  async function getStatusDiff(kindParam = 'unstaged', file = '') {
    const kind = kindParam === 'staged' ? 'staged' : 'unstaged';
    if (!file) throw new CoreError(400, 'Missing file');
    const status = await getStatus();
    const match = status.files.find((f) => f.path === file && (kind === 'staged' ? f.staged : f.unstaged));
    if (!match) throw new CoreError(403, 'File not in status');
    const args =
      kind === 'staged'
        ? ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--', file]
        : ['diff', '--no-ext-diff', '--no-textconv', '--', file];
    const diff = await git(args);
    const binary = /Binary files .* differ|GIT binary patch/m.test(diff);
    return { binary, diff: binary ? '' : diff };
  }

  async function getQuickContributorStats(snap) {
    if (statsCache.sig === snap.sig && statsCache.quickPayload) return statsCache.quickPayload;

    if (!snap.headHash && snap.branches.length === 0) {
      const data = { sig: snap.sig, done: true, processed: 0, totalCommits: 0, contributors: [], weekly: [] };
      const json = JSON.stringify(data);
      const gz = await zlibGzip(json);
      return { data, json, gz };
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

    const data = {
      sig: snap.sig,
      done: false,
      processed: 0,
      totalCommits,
      contributors,
      weekly,
    };
    const json = JSON.stringify(data);
    const gz = await zlibGzip(json);
    statsCache.sig = snap.sig;
    statsCache.totalCommits = totalCommits;
    if (!statsCache.contributors.length) {
      statsCache.contributors = contributors;
      statsCache.weekly = weekly;
    }
    statsCache.quickPayload = { data, json, gz };
    return statsCache.quickPayload;
  }

  function startBackgroundLineStats(snap) {
    if (statsCache.sig === snap.sig && (statsCache.running || statsCache.fullPayload)) return;
    const currentSig = snap.sig;
    statsCache.sig = currentSig;
    statsCache.running = true;
    statsCache.error = '';
    statsCache.processed = 0;
    statsCache.waiters = [];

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
      { cwd: repoDir, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
    );

    let stderrBuf = '';
    const flushSnapshot = () => {
      if (statsCache.sig !== currentSig) return;
      statsCache.processed = totalCommits;
      statsCache.contributors = Array.from(byPerson.values()).sort((a, b) => b.commits - a.commits);
      statsCache.weekly = formatWeeklyList(byWeek);
    };

    const resolveWaiters = (err, payload) => {
      const list = statsCache.waiters.splice(0);
      for (const w of list) {
        if (err) w.reject(err);
        else w.resolve(payload);
      }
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
        const msg = stderrBuf.trim() || 'Could not compute line stats';
        statsCache.error = msg;
        resolveWaiters(new CoreError(500, msg));
        return;
      }
      flushSnapshot();
      const data = {
        sig: currentSig,
        done: true,
        processed: totalCommits,
        totalCommits: Math.max(statsCache.totalCommits, totalCommits),
        contributors: statsCache.contributors,
        weekly: statsCache.weekly,
      };
      const json = JSON.stringify(data);
      const gz = await zlibGzip(json);
      const payload = { data, json, gz };
      if (statsCache.sig === currentSig) {
        statsCache.fullPayload = payload;
      }
      resolveWaiters(null, payload);
    });
  }

  async function getContributorStats(quickOnly = false) {
    const snap = await getRefSnapshot();
    if (statsCache.sig === snap.sig && statsCache.fullPayload) {
      return statsCache.fullPayload;
    }

    if (quickOnly) {
      const q = await getQuickContributorStats(snap);
      if (!q.data.done) startBackgroundLineStats(snap);
      return q;
    }

    if (statsCache.sig !== snap.sig || (!statsCache.running && !statsCache.quickPayload)) {
      await getQuickContributorStats(snap);
    }
    if (!snap.headHash && snap.branches.length === 0) {
      return statsCache.quickPayload;
    }
    startBackgroundLineStats(snap);

    if (statsCache.error) {
      throw new CoreError(500, statsCache.error);
    }

    const data = {
      sig: snap.sig,
      done: false,
      processed: statsCache.processed,
      totalCommits: Math.max(statsCache.totalCommits, statsCache.processed),
      contributors: statsCache.contributors,
      weekly: statsCache.weekly,
    };
    return { data, json: JSON.stringify(data) };
  }

  async function getContributorStatsComplete() {
    const snap = await getRefSnapshot();
    if (statsCache.sig === snap.sig && statsCache.fullPayload) {
      return statsCache.fullPayload.data;
    }
    if (!snap.headHash && snap.branches.length === 0) {
      return { sig: snap.sig, done: true, processed: 0, totalCommits: 0, contributors: [], weekly: [] };
    }
    if (statsCache.sig !== snap.sig || (!statsCache.running && !statsCache.quickPayload)) {
      await getQuickContributorStats(snap);
    }
    if (statsCache.fullPayload) return statsCache.fullPayload.data;
    startBackgroundLineStats(snap);
    if (statsCache.fullPayload) return statsCache.fullPayload.data;
    const payload = await new Promise((resolve, reject) => {
      statsCache.waiters.push({ resolve, reject });
    });
    return payload.data;
  }

  return {
    repoDir,
    checkRepo,
    getTreePage,
    getTreeStats,
    getAheadCounts,
    getCommitDetail,
    getCommitDiff,
    compareRefs,
    compareDiff,
    getStatus,
    getStatusDiff,
    getContributorStats,
    getContributorStatsComplete,
  };
}

module.exports = {
  CoreError,
  checkGitVersion,
  createGitCore,
};
