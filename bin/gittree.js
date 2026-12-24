#!/usr/bin/env node
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { promisify } = require('util');
const { CoreError, checkGitVersion, createGitCore } = require('../lib/git-core');

const zlibGzip = promisify(zlib.gzip);

const argNum = (n, d) => {
  const i = process.argv.indexOf(n);
  return i > 0 ? Number(process.argv[i + 1]) || d : d;
};
const argStr = (n, d) => {
  const i = process.argv.indexOf(n);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d;
};

const isMcpMode =
  process.argv.includes('--mcp') ||
  path.basename(process.argv[1] || '').toLowerCase().includes('mcp');
const repoDir = path.resolve(argStr('--repo', process.cwd()));

if (isMcpMode) {
  const { startMcpServer } = require('../lib/mcp');
  startMcpServer(repoDir).catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
} else {
  const port = argNum('--port', 9999);
  const defaultPageLimit = argNum('--limit', 200);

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

  async function startHttpServer() {
    const core = createGitCore(repoDir);
    try {
      await checkGitVersion(repoDir);
      await core.checkRepo();
    } catch (err) {
      console.error(err.message || 'Run gittree inside a Git repository.');
      process.exit(1);
    }
    await loadStaticAssets();

    const server = http.createServer(async (req, res) => {
      // Block external sites from reading repo via DNS rebinding
      if (![`localhost:${port}`, `127.0.0.1:${port}`].includes(req.headers.host)) {
        return sendCompressed(req, res, 403, 'text/plain; charset=utf-8', 'Forbidden');
      }

      try {
        const u = new URL(req.url, 'http://localhost');
        const p = u.pathname;

        if (staticCache.has(p)) {
          const asset = staticCache.get(p);
          return sendCompressed(req, res, 200, asset.mime, asset, { 'Cache-Control': 'no-cache' });
        }

        if (p === '/api/tree') {
          const offset = Math.max(0, Number(u.searchParams.get('offset')) || 0);
          const limit = Math.min(5000, Math.max(1, Number(u.searchParams.get('limit')) || defaultPageLimit));
          const until = u.searchParams.get('until') || '';
          const entry = await core.getTreePage(offset, limit, until);
          return sendCompressed(req, res, 200, 'application/json; charset=utf-8', entry, {
            'Cache-Control': 'no-cache',
          });
        }

        if (p === '/api/tree-stats') {
          const offset = Math.max(0, Number(u.searchParams.get('offset')) || 0);
          const limit = Math.min(5000, Math.max(1, Number(u.searchParams.get('limit')) || defaultPageLimit));
          const entry = await core.getTreeStats(offset, limit);
          return sendCompressed(req, res, 200, 'application/json; charset=utf-8', entry);
        }

        if (p === '/api/ahead') {
          const entry = await core.getAheadCounts();
          return sendCompressed(req, res, 200, 'application/json; charset=utf-8', entry);
        }

        if (p === '/api/commit') {
          const detail = await core.getCommitDetail(u.searchParams.get('hash') || '');
          return sendCompressed(req, res, 200, 'application/json; charset=utf-8', detail);
        }

        if (p === '/api/diff') {
          const resDiff = await core.getCommitDiff(
            u.searchParams.get('hash') || '',
            u.searchParams.get('file') || ''
          );
          return sendCompressed(req, res, 200, 'application/json; charset=utf-8', resDiff);
        }

        if (p === '/api/compare') {
          const resCmp = await core.compareRefs(
            u.searchParams.get('a'),
            u.searchParams.get('b'),
            u.searchParams.get('mode')
          );
          return sendCompressed(req, res, 200, 'application/json; charset=utf-8', resCmp);
        }

        if (p === '/api/compare-diff') {
          const resDiff = await core.compareDiff(
            u.searchParams.get('a'),
            u.searchParams.get('b'),
            u.searchParams.get('mode'),
            u.searchParams.get('file') || ''
          );
          return sendCompressed(req, res, 200, 'application/json; charset=utf-8', resDiff);
        }

        if (p === '/api/status') {
          const status = await core.getStatus();
          return sendCompressed(req, res, 200, 'application/json; charset=utf-8', status);
        }

        if (p === '/api/status-diff') {
          const resDiff = await core.getStatusDiff(
            u.searchParams.get('kind'),
            u.searchParams.get('file') || ''
          );
          return sendCompressed(req, res, 200, 'application/json; charset=utf-8', resDiff);
        }

        if (p === '/api/stats') {
          const quick = u.searchParams.get('quick') === '1';
          const entry = await core.getContributorStats(quick);
          return sendCompressed(req, res, 200, 'application/json; charset=utf-8', entry);
        }

        return sendCompressed(req, res, 404, 'text/plain; charset=utf-8', 'Not found');
      } catch (err) {
        const status = err instanceof CoreError ? err.status : 500;
        return sendCompressed(req, res, status, 'application/json; charset=utf-8', {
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

  startHttpServer();
}
