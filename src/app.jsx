import {
  useEffect,
  useState,
  useMemo,
  useRef,
  useCallback,
  memo,
  Component,
  lazy,
  Suspense,
} from 'react';
import { createRoot } from 'react-dom/client';
import { ReactFlow, Background, Controls, MiniMap, Handle, Position } from '@xyflow/react';
import { downloadSvg, downloadPng } from './exportGraph.js';
import Logo from './Logo.jsx';

const DiffViewer = lazy(() => import('./DiffViewer.jsx'));
const CompareDrawer = lazy(() => import('./CompareDrawer.jsx'));
const StatsModal = lazy(() => import('./StatsModal.jsx'));

const COLORS = ['#2f81f7', '#d9480f', '#2b8a3e', '#9c36b5', '#c2255c', '#0b7285'];
const PROD_BRANCH_RE = /^(origin\/)?(main|master|prod|production|release(\/.*)?)$/i;
const DEV_BRANCH_RE = /^(origin\/)?(dev|develop|development|staging|stage)$/i;
const PAGE_SIZE = 200;

class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="state-screen">
          <div className="state-card glass">
            <h2>Something went wrong</h2>
            <p style={{ marginBottom: 14 }}>{this.state.error.message || 'Render error'}</p>
            <button className="copy-btn" onClick={() => window.location.reload()}>
              Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function layout(commits) {
  const lanes = [];
  const pos = {};
  const free = () => {
    const i = lanes.indexOf(null);
    return i < 0 ? lanes.length : i;
  };
  commits.forEach((c, row) => {
    let l = lanes.indexOf(c.hash);
    if (l < 0) l = free();
    lanes.forEach((h, i) => {
      if (h === c.hash) lanes[i] = null;
    });
    pos[c.hash] = { row, lane: l };
    lanes[l] = c.parents[0] || null;
    c.parents.slice(1).forEach((p) => {
      if (!lanes.includes(p)) lanes[free()] = p;
    });
  });
  return pos;
}

function formatRelative(iso) {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return iso.slice(0, 10);
}

function classifyRef(r) {
  if (r.startsWith('HEAD -> ')) return { kind: 'head', label: r.replace('HEAD -> ', 'HEAD · ') };
  if (r === 'HEAD') return { kind: 'head', label: 'HEAD' };
  if (r.startsWith('tag: ')) return { kind: 'tag', label: r.slice(5) };
  if (r.includes('/')) return { kind: 'remote', label: r };
  return { kind: 'branch', label: r };
}

function initials(name = '') {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?';
}

function authorColor(name = '') {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0;
  return COLORS[Math.abs(h) % COLORS.length];
}

function detectMergeTarget(commit, spineTierMap) {
  if (!commit.parents || commit.parents.length < 2) return null;
  const spine = spineTierMap.get(commit.hash);
  if (spine) return spine;

  for (const r of commit.refs) {
    const clean = r.replace(/^HEAD -> /, '').replace(/^tag: /, '');
    if (PROD_BRANCH_RE.test(clean)) return { tier: 'prod', branch: clean };
    if (DEV_BRANCH_RE.test(clean)) return { tier: 'dev', branch: clean };
  }

  const m = commit.subject.match(/\binto\s+([^\s'"]+)/i);
  if (m) {
    const target = m[1];
    if (PROD_BRANCH_RE.test(target)) return { tier: 'prod', branch: target };
    if (DEV_BRANCH_RE.test(target)) return { tier: 'dev', branch: target };
  }

  return { tier: 'generic', branch: '' };
}

const CommitNode = memo(function CommitNode({ data }) {
  if (data.isWorking) {
    const { st, offset, compact } = data;
    return (
      <div className="commit-node is-working">
        <Handle type="target" position={Position.Top} />
        <span className="commit-dot" />
        <Handle type="source" position={Position.Bottom} />
        <div className={`commit-card working-card${compact ? ' compact' : ''}`} style={{ left: offset }}>
          <div className="commit-main">
            <div className="commit-top-line">
              <span className="working-pill">WORKING TREE</span>
              <span className="commit-subject">Uncommitted local changes</span>
            </div>
            {!compact && (
              <div className="commit-meta-line">
                {st.stagedCount > 0 && <span className="diff-add">{st.stagedCount} staged</span>}
                {st.unstagedCount > 0 && <span className="diff-del">{st.unstagedCount} unstaged</span>}
                {st.untrackedCount > 0 && <span>{st.untrackedCount} untracked</span>}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const { c, color, offset, compact, isHead, merge, stat } = data;
  const mergeClass = merge ? ` is-merge${merge.tier !== 'generic' ? ` merge-${merge.tier}` : ''}` : '';
  const added = stat ? stat.added : c.added;
  const removed = stat ? stat.removed : c.removed;

  return (
    <div className={`commit-node${isHead ? ' is-head' : ''}${mergeClass}`}>
      <Handle type="target" position={Position.Top} />
      <span className="commit-dot" style={{ background: color, color }} />
      <Handle type="source" position={Position.Bottom} />
      <div
        className={`commit-card${compact ? ' compact' : ''}${merge && merge.tier !== 'generic' ? ` merge-${merge.tier}` : ''}`}
        style={{ left: offset }}
      >
        <div className="commit-main">
          <div className="commit-top-line">
            {merge && (
              <span className={`merge-pill ${merge.tier}`}>
                {merge.branch ? `MERGE → ${merge.branch}` : 'MERGE'}
              </span>
            )}
            {c.refs.map((r) => {
              const { kind, label } = classifyRef(r);
              return (
                <span key={r} className={`ref-badge ${kind}`}>
                  {label}
                </span>
              );
            })}
            <span className="commit-subject" title={c.subject}>
              {c.subject}
            </span>
          </div>
          {!compact && (
            <div className="commit-meta-line">
              <span className="commit-hash-pill">{c.hash.slice(0, 7)}</span>
              <span>{c.author}</span>
              <span>·</span>
              <span title={new Date(c.date).toLocaleString()}>{formatRelative(c.date)}</span>
              {(added > 0 || removed > 0) && (
                <span className="diff-pill">
                  <span className="diff-add">+{added}</span>
                  <span className="diff-del">−{removed}</span>
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

const nodeTypes = { commit: CommitNode };

function LoadingSkeleton() {
  return (
    <div className="app-shell">
      <div className="skeleton-sidebar glass">
        <div className="skel-box" style={{ height: 28, width: '65%' }} />
        <div className="skel-box" style={{ height: 42 }} />
        <div className="skel-box" style={{ height: 34 }} />
        <div className="skel-box" style={{ height: 26 }} />
        {Array.from({ length: 7 }).map((_, i) => (
          <div key={i} className="skel-box" style={{ height: 38, opacity: 1 - i * 0.1 }} />
        ))}
      </div>
      <div className="skeleton-graph">
        {Array.from({ length: 7 }).map((_, i) => (
          <div key={i} className="skel-box" style={{ height: 52, width: `${55 + ((i * 13) % 30)}%`, opacity: 1 - i * 0.1 }} />
        ))}
      </div>
    </div>
  );
}

function isoToWeekKey(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

function App() {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [statMap, setStatMap] = useState({});
  const [aheadMap, setAheadMap] = useState({});
  const [statusData, setStatusData] = useState(null);

  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [authorFilter, setAuthorFilter] = useState('');
  const [weekFilter, setWeekFilter] = useState('');
  const [refFilter, setRefFilter] = useState('');
  const [groupsOpen, setGroupsOpen] = useState({ local: true, remote: false, tags: false });
  const [showAllRefs, setShowAllRefs] = useState(false);

  const [sel, setSel] = useState(null); // commit object or { workingTree: true }
  const [commitDetail, setCommitDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [expandedFiles, setExpandedFiles] = useState({}); // key -> { loading, diff, binary, error }
  const [openFileKey, setOpenFileKey] = useState(null);

  const [compareState, setCompareState] = useState({ open: false, a: '', b: '' });
  const [compareHighlights, setCompareHighlights] = useState(null);
  const [statsOpen, setStatsOpen] = useState(false);

  const [flow, setFlow] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [widePanel, setWidePanel] = useState(false);
  const [compact, setCompact] = useState(false);
  const [theme, setTheme] = useState(() => localStorage.getItem('gittree-theme') || 'system');
  const [copyToast, setCopyToast] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const searchRef = useRef(null);
  const commitReqRef = useRef(0);
  const initialOpenRef = useRef(false);
  const lastSigRef = useRef('');
  const etagRef = useRef('');
  const statusInFlightRef = useRef(false);
  const loadingMoreRef = useRef(false);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('gittree-theme', theme);
  }, [theme]);

  const showToast = useCallback((label) => {
    setCopyToast(label);
    setTimeout(() => setCopyToast(''), 1600);
  }, []);

  const fetchBackgroundStats = useCallback((offset, limit, sig) => {
    fetch(`/api/tree-stats?offset=${offset}&limit=${limit}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((res) => {
        if (!res?.stats) return;
        setStatMap((prev) => (res.sig === sig ? { ...prev, ...res.stats } : res.stats));
      })
      .catch(() => {});
  }, []);

  const fetchAhead = useCallback(() => {
    fetch('/api/ahead')
      .then((r) => (r.ok ? r.json() : null))
      .then((res) => {
        if (res?.ahead) setAheadMap(res.ahead);
      })
      .catch(() => {});
  }, []);

  const fetchStatus = useCallback(() => {
    if (statusInFlightRef.current) return Promise.resolve(5000);
    statusInFlightRef.current = true;
    const t0 = performance.now();
    return fetch('/api/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((res) => {
        if (res) setStatusData(res);
      })
      .catch(() => {})
      .finally(() => {
        statusInFlightRef.current = false;
      })
      .then(() => {
        const elapsed = performance.now() - t0;
        return Math.min(30000, Math.max(5000, Math.round(elapsed * 4)));
      });
  }, []);

  const loadTree = useCallback(
    (isManual = false, untilHash = '') => {
      if (isManual) setRefreshing(true);
      const headers = {};
      if (!untilHash && etagRef.current) headers['If-None-Match'] = etagRef.current;

      const limit = data?.commits?.length && data.commits.length > PAGE_SIZE ? data.commits.length : PAGE_SIZE;
      const url = untilHash
        ? `/api/tree?offset=0&limit=${limit}&until=${encodeURIComponent(untilHash)}`
        : `/api/tree?offset=0&limit=${limit}`;

      return fetch(url, { headers })
        .then(async (r) => {
          if (r.status === 304) return null;
          const body = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
          const et = r.headers.get('ETag');
          if (et) etagRef.current = et;
          return body;
        })
        .then((res) => {
          if (!res) return null;
          setLoadError('');
          if (res.sig !== lastSigRef.current) {
            setStatMap({});
          }
          lastSigRef.current = res.sig;
          setData(res);
          fetchBackgroundStats(0, res.commits.length || PAGE_SIZE, res.sig);
          fetchAhead();
          return res;
        })
        .catch((err) => {
          if (!data) setLoadError(err.message || 'Failed to read repository.');
          return null;
        })
        .finally(() => {
          if (isManual) setRefreshing(false);
        });
    },
    [data, fetchBackgroundStats, fetchAhead]
  );

  // Initial fast load
  useEffect(() => {
    loadTree(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Visibility-aware non-overlapping working-tree check
  useEffect(() => {
    let timerId = null;
    let disposed = false;

    const scheduleNext = (delay) => {
      if (disposed) return;
      clearTimeout(timerId);
      timerId = setTimeout(runCheck, delay);
    };

    const runCheck = async () => {
      if (disposed) return;
      if (document.visibilityState !== 'visible') {
        scheduleNext(5000);
        return;
      }
      const nextDelay = await fetchStatus();
      scheduleNext(nextDelay);
    };

    runCheck();
    const onVis = () => {
      if (document.visibilityState === 'visible') runCheck();
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      disposed = true;
      clearTimeout(timerId);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [fetchStatus]);

  const loadMoreCommits = useCallback(() => {
    if (!data || !data.hasMore || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    const offset = data.nextOffset || data.commits.length;
    fetch(`/api/tree?offset=${offset}&limit=${PAGE_SIZE}`)
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
        return body;
      })
      .then((res) => {
        setData((prev) => {
          if (!prev || prev.sig !== res.sig) return res;
          const seen = new Set(prev.commits.map((c) => c.hash));
          const merged = [...prev.commits, ...res.commits.filter((c) => !seen.has(c.hash))];
          return {
            ...prev,
            commits: merged,
            nextOffset: res.nextOffset,
            hasMore: res.hasMore,
          };
        });
        fetchBackgroundStats(offset, res.commits.length || PAGE_SIZE, res.sig);
      })
      .catch(() => {})
      .finally(() => {
        loadingMoreRef.current = false;
      });
  }, [data, fetchBackgroundStats]);

  const rowHeight = compact ? 50 : 74;
  const laneWidth = 28;

  const checkNearBottom = useCallback(
    (vp) => {
      if (!vp || !data?.hasMore || loadingMoreRef.current || !data.commits.length) return;
      const visibleBottomY = (window.innerHeight - vp.y) / (vp.zoom || 1);
      // Trigger ~5 commits before the end of the loaded slice (e.g., ~195, ~395, ~595)
      const thresholdY = Math.max(0, data.commits.length - 6) * rowHeight;
      if (visibleBottomY >= thresholdY) {
        loadMoreCommits();
      }
    },
    [data, rowHeight, loadMoreCommits]
  );

  const handleViewportMove = useCallback(
    (_, vp) => checkNearBottom(vp),
    [checkNearBottom]
  );

  // Re-check after each new batch loads in case viewport is zoomed out or scrolled past threshold
  useEffect(() => {
    if (flow && data?.hasMore) {
      checkNearBottom(flow.getViewport());
    }
  }, [flow, data, checkNearBottom]);

  const hasWorkingChanges = Boolean(
    statusData &&
      statusData.stagedCount + statusData.unstagedCount + statusData.untrackedCount > 0
  );

  // Heavy topology memoized only when commits / compact / working tree presence changes
  const graphBase = useMemo(() => {
    if (!data) {
      return {
        pos: {},
        cardOffsetBase: 36,
        headCommit: null,
        commitMap: new Map(),
        mergeMap: new Map(),
      };
    }
    const posMap = layout(data.commits);
    const maxLane = Math.max(0, ...Object.values(posMap).map((p) => p.lane));
    const cardOffsetBase = maxLane * laneWidth + 36;
    const commitMap = new Map(data.commits.map((c) => [c.hash, c]));

    const spineTierMap = new Map();
    const traceSpine = (tip, tier, branch) => {
      let cur = tip;
      const seen = new Set();
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        if (!spineTierMap.has(cur)) spineTierMap.set(cur, { tier, branch });
        cur = commitMap.get(cur)?.parents?.[0] || null;
      }
    };

    data.branches.forEach((b) => {
      if (PROD_BRANCH_RE.test(b.name)) traceSpine(b.tip, 'prod', b.name);
    });
    data.branches.forEach((b) => {
      if (DEV_BRANCH_RE.test(b.name)) traceSpine(b.tip, 'dev', b.name);
    });

    const mergeMap = new Map();
    data.commits.forEach((c) => {
      const m = detectMergeTarget(c, spineTierMap);
      if (m) mergeMap.set(c.hash, m);
    });

    const headCommit =
      data.commits.find((c) => c.hash === data.headHash) ||
      data.commits.find((c) => c.refs.some((r) => r === 'HEAD' || r.startsWith('HEAD -> '))) ||
      data.commits[0] ||
      null;

    return { pos: posMap, cardOffsetBase, headCommit, commitMap, mergeMap };
  }, [data]);

  const { nodes, edges, pos, matchCount, headCommit, commitMap, mergeMap } = useMemo(() => {
    if (!data) {
      return {
        nodes: [],
        edges: [],
        pos: {},
        matchCount: 0,
        headCommit: null,
        commitMap: new Map(),
        mergeMap: new Map(),
      };
    }
    const { pos: posMap, cardOffsetBase, headCommit: headC, commitMap: cMap, mergeMap: mMap } = graphBase;
    const s = q.trim().toLowerCase();
    let matches = 0;

    const commitNodes = data.commits.map((c) => {
      const { row, lane } = posMap[c.hash];
      const matchesText =
        !s ||
        (c.hash + ' ' + c.subject + ' ' + c.author + ' ' + c.refs.join(' '))
          .toLowerCase()
          .includes(s);
      const matchesType =
        filter === 'all' ||
        (filter === 'branches' && c.refs.some((r) => !r.startsWith('tag: '))) ||
        (filter === 'merges' && c.parents.length > 1) ||
        (filter === 'tags' && c.refs.some((r) => r.startsWith('tag: ')));
      const matchesAuthor = !authorFilter || c.author === authorFilter;
      const matchesWeek = !weekFilter || isoToWeekKey(c.date) === weekFilter;
      const matchesCompare = !compareHighlights || compareHighlights.has(c.hash);
      const isMatch = matchesText && matchesType && matchesAuthor && matchesWeek && matchesCompare;
      if (isMatch) matches++;

      return {
        id: c.hash,
        type: 'commit',
        position: { x: lane * laneWidth, y: row * rowHeight },
        width: 16,
        height: 16,
        data: {
          c,
          color: COLORS[lane % COLORS.length],
          offset: cardOffsetBase - lane * laneWidth,
          compact,
          isHead: headC?.hash === c.hash,
          merge: mMap.get(c.hash) || null,
          stat: statMap[c.hash] || null,
        },
        style: {
          opacity: isMatch ? 1 : 0.18,
        },
      };
    });

    const commitEdges = data.commits.flatMap((c) =>
      c.parents
        .map((p, i) => {
          if (!posMap[p]) return null;
          const isMergeInEdge = i > 0;
          return {
            id: `${c.hash}-${p}`,
            source: c.hash,
            target: p,
            type: 'smoothstep',
            style: {
              stroke: COLORS[posMap[i ? p : c.hash].lane % COLORS.length],
              strokeWidth: isMergeInEdge ? 2.2 : 2,
              strokeDasharray: isMergeInEdge ? '5 4' : undefined,
              opacity: 0.84,
            },
          };
        })
        .filter(Boolean)
    );

    if (hasWorkingChanges && headC && posMap[headC.hash]) {
      const hp = posMap[headC.hash];
      commitNodes.unshift({
        id: '__working_tree__',
        type: 'commit',
        position: { x: hp.lane * laneWidth, y: -rowHeight },
        width: 16,
        height: 16,
        data: {
          isWorking: true,
          st: statusData,
          color: '#e3b341',
          offset: cardOffsetBase - hp.lane * laneWidth,
          compact,
        },
      });
      commitEdges.unshift({
        id: '__working_tree__-head',
        source: '__working_tree__',
        target: headC.hash,
        type: 'smoothstep',
        animated: true,
        style: {
          stroke: '#e3b341',
          strokeWidth: 2.4,
          strokeDasharray: '5 4',
        },
      });
    }

    return {
      nodes: commitNodes,
      edges: commitEdges,
      pos: posMap,
      matchCount: matches,
      headCommit: headC,
      commitMap: cMap,
      mergeMap: mMap,
    };
  }, [
    data,
    graphBase,
    statMap,
    hasWorkingChanges,
    statusData,
    q,
    filter,
    authorFilter,
    weekFilter,
    compareHighlights,
    compact,
    rowHeight,
  ]);

  const openCommit = useCallback(
    (hash, pan = false) => {
      if (hash === '__working_tree__') {
        setCompareState((prev) => ({ ...prev, open: false }));
        setSel({ workingTree: true });
        setOpenFileKey(null);
        setExpandedFiles({});
        if (pan && flow && headCommit && pos[headCommit.hash]) {
          const hp = pos[headCommit.hash];
          flow.setCenter(hp.lane * laneWidth + 240, -rowHeight, { zoom: 1, duration: 320 });
        }
        return;
      }

      const c = commitMap.get(hash);
      if (!c) return;
      const reqId = ++commitReqRef.current;
      setCompareState((prev) => ({ ...prev, open: false }));
      setSel(c);
      setDetailLoading(true);
      setDetailError('');
      setCommitDetail(null);
      setOpenFileKey(null);
      setExpandedFiles({});

      if (pan && flow && pos[hash]) {
        const p = pos[hash];
        flow.setCenter(p.lane * laneWidth + 240, p.row * rowHeight, { zoom: 1, duration: 320 });
      }

      fetch('/api/commit?hash=' + encodeURIComponent(hash))
        .then(async (r) => {
          const body = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
          return body;
        })
        .then((d) => {
          if (commitReqRef.current !== reqId) return;
          setCommitDetail(d);
          // Auto-expand the first non-binary changed file so code changes are immediately visible
          const first = d?.files?.find((f) => !f.binary) || d?.files?.[0];
          if (first) {
            const fKey = `${hash}:${first.path}`;
            setOpenFileKey(fKey);
            setExpandedFiles({ [fKey]: { loading: true } });
            fetch(`/api/diff?hash=${encodeURIComponent(hash)}&file=${encodeURIComponent(first.path)}`)
              .then(async (r) => {
                const body = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
                return body;
              })
              .then((diffRes) => {
                if (commitReqRef.current !== reqId) return;
                setExpandedFiles({ [fKey]: { loading: false, ...diffRes } });
              })
              .catch((err) => {
                if (commitReqRef.current !== reqId) return;
                setExpandedFiles({ [fKey]: { loading: false, error: err.message } });
              });
          }
        })
        .catch((err) => {
          if (commitReqRef.current !== reqId) return;
          setDetailError(err.message || 'Could not read this commit.');
        })
        .finally(() => {
          if (commitReqRef.current === reqId) setDetailLoading(false);
        });
    },
    [commitMap, flow, pos, rowHeight, headCommit]
  );

  // Jump to branch/tag tip; load older commits on demand if not in current slice
  const jumpToRefTip = useCallback(
    async (tipHash) => {
      if (commitMap.has(tipHash)) {
        openCommit(tipHash, true);
        return;
      }
      const res = await loadTree(true, tipHash);
      if (res && res.commits.some((c) => c.hash === tipHash)) {
        setTimeout(() => {
          setSel(res.commits.find((c) => c.hash === tipHash));
          openCommit(tipHash, false);
        }, 60);
      }
    },
    [commitMap, loadTree, openCommit]
  );

  // Auto-open HEAD commit on initial load
  useEffect(() => {
    if (!initialOpenRef.current && headCommit) {
      initialOpenRef.current = true;
      openCommit(headCommit.hash, false);
    }
  }, [headCommit, openCommit]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e) => {
      const tag = document.activeElement?.tagName;
      const inInput = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
      if (e.key === '/' && !inInput) {
        e.preventDefault();
        setSidebarOpen(true);
        setTimeout(() => searchRef.current?.focus(), 20);
      } else if (e.key === 'Escape') {
        if (statsOpen) setStatsOpen(false);
        else if (inInput) document.activeElement.blur();
        else if (compareState.open) setCompareState((p) => ({ ...p, open: false }));
        else if (sel) setSel(null);
      } else if (!inInput && data?.commits?.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        const idx = sel && !sel.workingTree ? data.commits.findIndex((c) => c.hash === sel.hash) : -1;
        const nextIdx =
          e.key === 'ArrowDown'
            ? Math.min(data.commits.length - 1, idx + 1)
            : Math.max(0, idx <= 0 ? 0 : idx - 1);
        openCommit(data.commits[nextIdx].hash, true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [data, sel, openCommit, statsOpen, compareState.open]);

  const toggleCommitFileDiff = useCallback(
    (file) => {
      if (!sel || sel.workingTree) return;
      const key = `${sel.hash}:${file.path}`;
      if (openFileKey === key) {
        setOpenFileKey(null);
        return;
      }
      setOpenFileKey(key);
      if (expandedFiles[key]) return;
      setExpandedFiles((prev) => ({ ...prev, [key]: { loading: true } }));

      fetch(`/api/diff?hash=${encodeURIComponent(sel.hash)}&file=${encodeURIComponent(file.path)}`)
        .then(async (r) => {
          const body = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
          return body;
        })
        .then((res) => {
          setExpandedFiles((prev) => ({ ...prev, [key]: { loading: false, ...res } }));
        })
        .catch((err) => {
          setExpandedFiles((prev) => ({ ...prev, [key]: { loading: false, error: err.message } }));
        });
    },
    [sel, openFileKey, expandedFiles]
  );

  const toggleStatusFileDiff = useCallback(
    (file, kind) => {
      const key = `status:${kind}:${file.path}`;
      if (openFileKey === key) {
        setOpenFileKey(null);
        return;
      }
      setOpenFileKey(key);
      if (expandedFiles[key]) return;
      setExpandedFiles((prev) => ({ ...prev, [key]: { loading: true } }));

      fetch(`/api/status-diff?kind=${kind}&file=${encodeURIComponent(file.path)}`)
        .then(async (r) => {
          const body = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
          return body;
        })
        .then((res) => {
          setExpandedFiles((prev) => ({ ...prev, [key]: { loading: false, ...res } }));
        })
        .catch((err) => {
          setExpandedFiles((prev) => ({ ...prev, [key]: { loading: false, error: err.message } }));
        });
    },
    [openFileKey, expandedFiles]
  );

  const copyText = useCallback(
    (text, label = 'Copied!') => {
      navigator.clipboard?.writeText(text).then(() => showToast(label));
    },
    [showToast]
  );

  const copyBranchChangelog = useCallback(
    async (branchName) => {
      if (!data?.base || branchName === data.base) return;
      try {
        const r = await fetch(
          `/api/compare?a=${encodeURIComponent(data.base)}&b=${encodeURIComponent(branchName)}&mode=triple`
        );
        const body = await r.json();
        const lines = (body.commits || []).map(
          (c) => `- ${c.subject} (\`${c.hash.slice(0, 7)}\`, ${c.author})`
        );
        const md = `## ${branchName} (since ${data.base})\n\n${lines.length ? lines.join('\n') : '_No unique commits_'}`;
        copyText(md, `Changelog copied (${lines.length})`);
      } catch {
        showToast('Could not copy changelog');
      }
    },
    [data, copyText, showToast]
  );

  const { localBranches, remoteBranches, tagList } = useMemo(() => {
    if (!data) return { localBranches: [], remoteBranches: [], tagList: [] };
    const rf = refFilter.trim().toLowerCase();
    const match = (item) => !rf || item.name.toLowerCase().includes(rf);
    return {
      localBranches: data.branches.filter((b) => !b.remote && match(b)),
      remoteBranches: data.branches.filter((b) => b.remote && match(b)),
      tagList: (data.tags || []).filter(match),
    };
  }, [data, refFilter]);

  const flowColorMode = theme === 'system' ? 'system' : theme;
  const isDarkTheme =
    flowColorMode === 'dark' ||
    (flowColorMode === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);

  const handleNodeClick = useCallback((_, n) => openCommit(n.id), [openCommit]);

  if (loadError && !data) {
    return (
      <div className="state-screen">
        <div className="state-card glass">
          <Logo className="state-logo" />
          <h2>Could not read repository</h2>
          <p style={{ marginBottom: 14 }}>{loadError}</p>
          <button className="copy-btn" onClick={() => loadTree(true)}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!data) {
    return <LoadingSkeleton />;
  }

  if (data.empty || !data.commits.length) {
    return (
      <div className="state-screen">
        <div className="state-card glass">
          <Logo className="state-logo" />
          <h2>No commits yet</h2>
          <p style={{ marginBottom: 14 }}>
            This repository does not have any commits yet. Make a commit and click Refresh.
          </p>
          <button className="copy-btn" onClick={() => loadTree(true)}>
            Refresh
          </button>
        </div>
      </div>
    );
  }

  const rightPanelOpen = Boolean(sel || compareState.open);
  const panelWidthPx = rightPanelOpen
    ? widePanel
      ? Math.min(1080, Math.round(window.innerWidth * 0.78))
      : compareState.open
        ? Math.min(720, Math.round(window.innerWidth * 0.54))
        : Math.min(680, Math.round(window.innerWidth * 0.52))
    : 0;
  const rightOffset = rightPanelOpen ? panelWidthPx + 28 : 14;
  const refLimit = showAllRefs ? Infinity : 120;

  return (
    <div className="app-shell">
      <div className="canvas-wrap">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onInit={setFlow}
          onNodeClick={handleNodeClick}
          onMove={handleViewportMove}
          colorMode={flowColorMode}
          nodesDraggable={false}
          nodesConnectable={false}
          panOnScroll
          panOnScrollSpeed={0.9}
          zoomOnScroll={false}
          zoomOnPinch
          onlyRenderVisibleElements
          defaultViewport={{ x: 340, y: 90, zoom: 1 }}
          minZoom={0.12}
          maxZoom={2}
        >
          <Background variant="dots" gap={22} size={1.2} color="var(--grid-dot)" />
          <Controls
            showInteractive={false}
            style={{
              left: sidebarOpen ? 314 : 14,
              bottom: 14,
              transition: 'left 0.25s cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          />
          {nodes.length <= 1500 && (
            <MiniMap
              pannable
              zoomable
              bgColor="transparent"
              maskColor={isDarkTheme ? 'rgba(0, 0, 0, 0.45)' : 'rgba(15, 23, 42, 0.12)'}
              nodeColor={(n) => n.data?.color || '#2f81f7'}
              nodeStrokeColor={(n) => n.data?.color || '#2f81f7'}
              nodeStrokeWidth={6}
              nodeBorderRadius={4}
              style={{
                right: rightOffset,
                bottom: 14,
                transition: 'right 0.22s cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            />
          )}
        </ReactFlow>
      </div>

      {/* Floating Left Glass Sidebar */}
      <aside className={`sidebar glass${sidebarOpen ? '' : ' collapsed'}`}>
        <div className="sidebar-header">
          <div className="brand-row">
            <div className="brand-title">
              <Logo className="brand-logo" />
              GitTree Local
            </div>
            {hasWorkingChanges ? (
              <button
                className="working-pill"
                style={{ cursor: 'pointer' }}
                onClick={() => openCommit('__working_tree__', true)}
                title="View uncommitted working tree changes"
              >
                {statusData.stagedCount + statusData.unstagedCount + statusData.untrackedCount} dirty
              </button>
            ) : (
              <span className="live-pill" title="Working tree is clean">
                <span className="live-dot" />
                Clean
              </span>
            )}
          </div>

          <div className="stats-strip">
            <div className="stat-chip">
              <strong>{data.commits.length}{data.hasMore ? '+' : ''}</strong>
              <span>Loaded</span>
            </div>
            <div className="stat-chip">
              <strong>{data.branches.length}</strong>
              <span>Branches</span>
            </div>
            <div className="stat-chip">
              <strong>{(data.tags || []).length}</strong>
              <span>Tags</span>
            </div>
          </div>

          <div className="search-wrap">
            <span className="search-icon">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <circle cx="11" cy="11" r="8" />
                <path d="m21 21-4.3-4.3" />
              </svg>
            </span>
            <input
              ref={searchRef}
              className="search-input"
              placeholder="Search commits, authors, hash…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            {q ? (
              <button className="search-clear" onClick={() => setQ('')} title="Clear search">
                ×
              </button>
            ) : (
              <span className="search-kbd">/</span>
            )}
          </div>

          <div className="filter-row">
            {[
              ['all', 'All'],
              ['branches', 'Refs'],
              ['merges', 'Merges'],
              ['tags', 'Tags'],
            ].map(([key, label]) => (
              <button
                key={key}
                className={`filter-btn${filter === key ? ' active' : ''}`}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <input
            className="ref-filter-input"
            placeholder="Filter branches & tags…"
            value={refFilter}
            onChange={(e) => setRefFilter(e.target.value)}
          />

          {authorFilter && (
            <div className="author-filter-banner">
              <span>Author: {authorFilter}</span>
              <button onClick={() => setAuthorFilter('')} title="Clear author filter">
                ×
              </button>
            </div>
          )}

          {weekFilter && (
            <div className="author-filter-banner">
              <span>Week: {weekFilter}</span>
              <button onClick={() => setWeekFilter('')} title="Clear week filter">
                ×
              </button>
            </div>
          )}
        </div>

        <div className="branch-list">
          {/* Local Branches */}
          <button
            className="group-header"
            onClick={() => setGroupsOpen((g) => ({ ...g, local: !g.local }))}
          >
            <span>{groupsOpen.local ? '▾' : '▸'} Local ({localBranches.length})</span>
            <span>base: {data.base || '—'}</span>
          </button>
          {groupsOpen.local &&
            localBranches.slice(0, refLimit).map((b) => {
              const isSelected = sel && !sel.workingTree && sel.hash === b.tip;
              const ahead = aheadMap[b.name];
              return (
                <div key={b.full} className="branch-row-wrap">
                  <button
                    className={`branch-item${isSelected ? ' active' : ''}`}
                    onClick={() => jumpToRefTip(b.tip)}
                  >
                    <div className="branch-top">
                      <span className="branch-name" title={b.name}>{b.name}</span>
                      {b.name === data.base ? (
                        <span className="branch-badge base">base</span>
                      ) : typeof ahead === 'number' ? (
                        ahead > 0 ? (
                          <span className="branch-badge ahead">+{ahead}</span>
                        ) : (
                          <span className="branch-badge even">even</span>
                        )
                      ) : null}
                    </div>
                    <span className="branch-hash">{b.tip.slice(0, 7)}</span>
                  </button>
                  {b.name !== data.base && (
                    <button
                      className="mini-action-btn"
                      title={`Compare ${data.base}...${b.name}`}
                      onClick={() => setCompareState({ open: true, a: data.base, b: b.name })}
                    >
                      ⇄
                    </button>
                  )}
                  {b.name !== data.base && (
                    <button
                      className="mini-action-btn"
                      title={`Copy Markdown changelog for ${b.name}`}
                      onClick={() => copyBranchChangelog(b.name)}
                    >
                      MD
                    </button>
                  )}
                </div>
              );
            })}

          {/* Remote Branches */}
          {remoteBranches.length > 0 && (
            <>
              <button
                className="group-header"
                onClick={() => setGroupsOpen((g) => ({ ...g, remote: !g.remote }))}
              >
                <span>{groupsOpen.remote ? '▾' : '▸'} Remote ({remoteBranches.length})</span>
              </button>
              {groupsOpen.remote &&
                remoteBranches.slice(0, refLimit).map((b) => {
                  const isSelected = sel && !sel.workingTree && sel.hash === b.tip;
                  return (
                    <div key={b.full} className="branch-row-wrap">
                      <button
                        className={`branch-item${isSelected ? ' active' : ''}`}
                        onClick={() => jumpToRefTip(b.tip)}
                      >
                        <div className="branch-top">
                          <span className="branch-name" title={b.name}>{b.name}</span>
                          <span className="branch-badge remote">remote</span>
                        </div>
                        <span className="branch-hash">{b.tip.slice(0, 7)}</span>
                      </button>
                      <button
                        className="mini-action-btn"
                        title={`Compare ${data.base}...${b.name}`}
                        onClick={() => setCompareState({ open: true, a: data.base, b: b.name })}
                      >
                        ⇄
                      </button>
                    </div>
                  );
                })}
            </>
          )}

          {/* Tags */}
          {tagList.length > 0 && (
            <>
              <button
                className="group-header"
                onClick={() => setGroupsOpen((g) => ({ ...g, tags: !g.tags }))}
              >
                <span>{groupsOpen.tags ? '▾' : '▸'} Tags ({tagList.length})</span>
              </button>
              {groupsOpen.tags &&
                tagList.slice(0, refLimit).map((t) => {
                  const isSelected = sel && !sel.workingTree && sel.hash === t.tip;
                  return (
                    <div key={t.full} className="branch-row-wrap">
                      <button
                        className={`branch-item${isSelected ? ' active' : ''}`}
                        onClick={() => jumpToRefTip(t.tip)}
                      >
                        <div className="branch-top">
                          <span className="branch-name" title={t.name}>{t.name}</span>
                          <span className="ref-badge tag">tag</span>
                        </div>
                        <span className="branch-hash">{t.tip.slice(0, 7)}</span>
                      </button>
                      <button
                        className="mini-action-btn"
                        title={`Compare ${t.name}...HEAD`}
                        onClick={() => setCompareState({ open: true, a: t.name, b: data.base })}
                      >
                        ⇄
                      </button>
                    </div>
                  );
                })}
            </>
          )}

          {!showAllRefs &&
            (localBranches.length > 120 || remoteBranches.length > 120 || tagList.length > 120) && (
              <button className="copy-btn" style={{ marginTop: 6 }} onClick={() => setShowAllRefs(true)}>
                Show all refs
              </button>
            )}
        </div>
      </aside>

      {/* Floating Top Action Bar */}
      <div className={`top-bar glass${sidebarOpen ? '' : ' sidebar-collapsed'}`}>
        <button
          className={`icon-btn${sidebarOpen ? ' active' : ''}`}
          onClick={() => setSidebarOpen((v) => !v)}
          title="Toggle sidebar"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="3" y="3" width="18" height="18" rx="3" />
            <path d="M9 3v18" />
          </svg>
          Sidebar
        </button>

        {headCommit && (
          <button className="icon-btn" onClick={() => openCommit(headCommit.hash, true)} title="Jump to HEAD">
            HEAD
          </button>
        )}

        <button
          className="icon-btn"
          onClick={() => flow?.fitView({ padding: 0.18, duration: 300 })}
          title="Fit graph to view"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1">
            <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
          </svg>
          Fit
        </button>

        <button
          className={`icon-btn${compact ? ' active' : ''}`}
          onClick={() => setCompact((v) => !v)}
          title="Toggle compact commit cards"
        >
          {compact ? 'Compact' : 'Detailed'}
        </button>

        <div className="divider-v" />

        <button
          className={`icon-btn${compareState.open ? ' active' : ''}`}
          onClick={() =>
            setCompareState((p) => ({
              open: !p.open,
              a: p.a || data.base || '',
              b: p.b || data.branches.find((br) => br.name !== data.base)?.name || data.base || '',
            }))
          }
          title="Compare two commits or branches"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1">
            <path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
          </svg>
          Compare
        </button>

        <button
          className={`icon-btn${statsOpen ? ' active' : ''}`}
          onClick={() => setStatsOpen(true)}
          title="Contributor & activity insights"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1">
            <path d="M3 3v18h18" />
            <rect x="7" y="10" width="3" height="7" rx="1" />
            <rect x="12" y="6" width="3" height="11" rx="1" />
            <rect x="17" y="13" width="3" height="4" rx="1" />
          </svg>
          Stats
        </button>

        <button
          className="icon-btn"
          onClick={() => downloadSvg(data.commits, pos, mergeMap, isDarkTheme)}
          title="Export all loaded commits as SVG"
        >
          SVG
        </button>

        <button
          className="icon-btn"
          onClick={() => downloadPng(data.commits, pos, mergeMap, isDarkTheme)}
          title="Export graph as PNG"
        >
          PNG
        </button>

        <div className="divider-v" />

        <button
          className="icon-btn"
          onClick={() => {
            loadTree(true);
            fetchStatus();
          }}
          disabled={refreshing}
          title="Refresh repository"
        >
          <svg
            className={refreshing ? 'spin' : ''}
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
          >
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
            <polyline points="21 3 21 9 15 9" />
          </svg>
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </button>

        <button
          className="icon-btn"
          onClick={() => setTheme((t) => (t === 'system' ? 'dark' : t === 'dark' ? 'light' : 'system'))}
          title="Switch theme"
        >
          {theme === 'dark' ? '☾' : theme === 'light' ? '☀' : '◐'} {theme}
        </button>

        {copyToast && <span className="match-counter" style={{ color: 'var(--green)' }}>{copyToast}</span>}

        {(q || filter !== 'all' || authorFilter || weekFilter || compareHighlights) && (
          <>
            <div className="divider-v" />
            <span className="match-counter tabular-nums">
              {matchCount} / {data.commits.length}
            </span>
            <button
              className="copy-btn"
              onClick={() => {
                setQ('');
                setFilter('all');
                setAuthorFilter('');
                setWeekFilter('');
                setCompareHighlights(null);
              }}
            >
              Reset
            </button>
          </>
        )}
      </div>

      {/* Compare Drawer (Lazy Loaded) */}
      {compareState.open && (
        <Suspense fallback={<aside className={`inspector glass compare-drawer${widePanel ? ' wide' : ''}`}><div className="inspector-body"><div className="commit-body-msg">Loading compare view…</div></div></aside>}>
          <CompareDrawer
            a={compareState.a}
            b={compareState.b}
            branches={data.branches}
            tags={data.tags || []}
            wide={widePanel}
            onToggleWide={() => setWidePanel((w) => !w)}
            onChangeA={(val) => setCompareState((p) => ({ ...p, a: val }))}
            onChangeB={(val) => setCompareState((p) => ({ ...p, b: val }))}
            onSwap={() => setCompareState((p) => ({ ...p, a: p.b, b: p.a }))}
            onClose={() => setCompareState((p) => ({ ...p, open: false }))}
            onJumpCommit={(h) => jumpToRefTip(h)}
            onHighlightCommits={setCompareHighlights}
          />
        </Suspense>
      )}

      {/* Commit or Working Tree Inspector */}
      {!compareState.open && sel && (
        <aside className={`inspector glass${widePanel ? ' wide' : ''}`}>
          {sel.workingTree ? (
            <>
              <div className="inspector-header">
                <span className="inspector-title">Working Tree Changes</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="icon-btn" onClick={() => setWidePanel((w) => !w)} title="Toggle panel width">
                    {widePanel ? 'Normal' : 'Wider'}
                  </button>
                  <button className="icon-btn" onClick={() => setSel(null)}>
                    Close
                  </button>
                </div>
              </div>
              <div className="inspector-body">
                {!hasWorkingChanges ? (
                  <div className="commit-body-msg">Working tree is clean.</div>
                ) : (
                  <>
                    {['staged', 'unstaged'].map((kind) => {
                      const list = statusData.files.filter((f) => (kind === 'staged' ? f.staged : f.unstaged));
                      if (!list.length) return null;
                      return (
                        <div key={kind}>
                          <div className="inspector-section-title">
                            {kind === 'staged' ? 'Staged Changes' : 'Unstaged Changes'} ({list.length})
                          </div>
                          <div className="files-list">
                            {list.map((f) => {
                              const key = `status:${kind}:${f.path}`;
                              const isOpen = openFileKey === key;
                              const diffState = expandedFiles[key];
                              return (
                                <div key={key} className="file-row">
                                  <button className="file-toggle" onClick={() => toggleStatusFileDiff(f, kind)}>
                                    <span className="file-path" title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}>
                                      {isOpen ? '▾ ' : '▸ '}
                                      {f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}
                                    </span>
                                    <span className="commit-hash-pill">{f.xy}</span>
                                  </button>
                                  {isOpen && diffState && (
                                    <Suspense fallback={<div className="diff-status">Loading diff viewer…</div>}>
                                      <DiffViewer
                                        diff={diffState.diff}
                                        binary={diffState.binary}
                                        loading={diffState.loading}
                                        error={diffState.error}
                                      />
                                    </Suspense>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}

                    {statusData.untrackedCount > 0 && (
                      <div>
                        <div className="inspector-section-title">
                          Untracked Files ({statusData.untrackedCount})
                        </div>
                        <div className="files-list">
                          {statusData.files
                            .filter((f) => f.untracked)
                            .map((f) => (
                              <div key={f.path} className="file-row">
                                <span className="file-path" title={f.path}>{f.path}</span>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="inspector-header">
                <span className="inspector-title">Commit Inspector</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="icon-btn" onClick={() => setWidePanel((w) => !w)} title="Toggle panel width">
                    {widePanel ? 'Normal' : 'Wider'}
                  </button>
                  <button className="icon-btn" onClick={() => setSel(null)} title="Close (Esc)">
                    Close
                  </button>
                </div>
              </div>

              <div className="inspector-body">
                {sel.refs.length > 0 && (
                  <div className="chip-row">
                    {sel.refs.map((r) => {
                      const { kind, label } = classifyRef(r);
                      return (
                        <span key={r} className={`ref-badge ${kind}`}>
                          {label}
                        </span>
                      );
                    })}
                  </div>
                )}

                <h3 className="inspector-subject">{sel.subject}</h3>

                <div className="author-row">
                  <div className="avatar" style={{ background: authorColor(sel.author) }}>
                    {initials(sel.author)}
                  </div>
                  <div className="author-meta">
                    <button
                      className="author-btn"
                      onClick={() => setAuthorFilter((a) => (a === sel.author ? '' : sel.author))}
                      title="Filter commits by this author"
                    >
                      {sel.author}
                    </button>
                    <span className="author-date">
                      {new Date(sel.date).toLocaleString()} ({formatRelative(sel.date)})
                    </span>
                  </div>
                </div>

                <div className="hash-box">
                  <code title={sel.hash}>{sel.hash}</code>
                  <button className="copy-btn" onClick={() => copyText(sel.hash, 'Hash copied!')}>
                    Copy
                  </button>
                </div>

                {commitDetail && (
                  <div className="inspector-kpis tabular-nums">
                    <div className="stat-chip">
                      <strong>{commitDetail.files.length}</strong>
                      <span>Files</span>
                    </div>
                    <div className="stat-chip">
                      <strong className="diff-add">
                        +{commitDetail.files.reduce((s, f) => s + f.added, 0).toLocaleString()}
                      </strong>
                      <span>Added</span>
                    </div>
                    <div className="stat-chip">
                      <strong className="diff-del">
                        −{commitDetail.files.reduce((s, f) => s + f.removed, 0).toLocaleString()}
                      </strong>
                      <span>Removed</span>
                    </div>
                    <div className="stat-chip">
                      <strong>{sel.parents.length}</strong>
                      <span>{sel.parents.length > 1 ? 'Parents' : 'Parent'}</span>
                    </div>
                  </div>
                )}

                {/* Copy Git Commands & Compare */}
                <div className="cmd-bar">
                  <button
                    className="cmd-btn"
                    onClick={() => copyText(`git checkout ${sel.hash}`, 'Copied checkout!')}
                  >
                    Copy checkout
                  </button>
                  <button
                    className="cmd-btn"
                    onClick={() =>
                      copyText(
                        sel.parents.length > 1
                          ? `git cherry-pick -m 1 ${sel.hash}`
                          : `git cherry-pick ${sel.hash}`,
                        'Copied cherry-pick!'
                      )
                    }
                  >
                    Copy cherry-pick
                  </button>
                  {sel.parents.length > 0 && (
                    <button
                      className="cmd-btn"
                      onClick={() =>
                        copyText(`git diff ${sel.parents[0]} ${sel.hash}`, 'Copied diff!')
                      }
                    >
                      Copy diff
                    </button>
                  )}
                  <button
                    className="cmd-btn"
                    onClick={() =>
                      setCompareState({
                        open: true,
                        a: sel.parents[0] || data.base || sel.hash,
                        b: sel.hash,
                      })
                    }
                  >
                    Compare…
                  </button>
                </div>

                {sel.parents.length > 0 && (
                  <div>
                    <div className="inspector-section-title">
                      {sel.parents.length > 1 ? 'Merge Parents' : 'Parent'}
                    </div>
                    <div className="chip-row">
                      {sel.parents.map((p) => (
                        <button
                          key={p}
                          className="parent-chip"
                          onClick={() => jumpToRefTip(p)}
                          title={`Jump to ${p}`}
                        >
                          {p.slice(0, 7)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {detailLoading ? (
                  <div className="commit-body-msg">Loading commit details…</div>
                ) : detailError ? (
                  <div className="commit-body-msg" style={{ color: 'var(--red)' }}>{detailError}</div>
                ) : commitDetail ? (
                  <>
                    {commitDetail.message && commitDetail.message !== sel.subject && (
                      <div>
                        <div className="inspector-section-title">Message</div>
                        <pre className="commit-body-msg">{commitDetail.message}</pre>
                      </div>
                    )}

                    <div>
                      <div className="inspector-section-title">
                        Files Changed ({commitDetail.files.length})
                      </div>
                      {commitDetail.files.length > 0 ? (
                        <div className="files-list">
                          {commitDetail.files.map((f) => {
                            const key = `${sel.hash}:${f.path}`;
                            const isOpen = openFileKey === key;
                            const diffState = expandedFiles[key];
                            return (
                              <div key={f.path} className={`file-row${isOpen ? ' expanded' : ''}`}>
                                <button className="file-toggle" onClick={() => toggleCommitFileDiff(f)}>
                                  <span className="file-path" title={f.renamed ? `${f.oldPath} → ${f.path}` : f.path}>
                                    {isOpen ? '▾ ' : '▸ '}
                                    {f.renamed ? `${f.oldPath} → ${f.path}` : f.path}
                                  </span>
                                  <span className="diff-pill">
                                    {f.binary ? (
                                      <span style={{ color: 'var(--text-muted)' }}>bin</span>
                                    ) : (
                                      <>
                                        <span className="diff-add">+{f.added}</span>
                                        <span className="diff-del">−{f.removed}</span>
                                      </>
                                    )}
                                  </span>
                                </button>
                                {isOpen && diffState && (
                                  <Suspense fallback={<div className="diff-status">Loading diff viewer…</div>}>
                                    <DiffViewer
                                      diff={diffState.diff}
                                      binary={diffState.binary}
                                      loading={diffState.loading}
                                      error={diffState.error}
                                    />
                                  </Suspense>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="commit-body-msg">No file diff stats for this commit.</div>
                      )}
                    </div>
                  </>
                ) : null}
              </div>
            </>
          )}
        </aside>
      )}

      {/* Contributor & Activity Stats Modal (Lazy Loaded) */}
      {statsOpen && (
        <Suspense fallback={<div className="modal-backdrop"><div className="stats-modal glass"><div className="stats-body"><div className="commit-body-msg">Loading insights…</div></div></div></div>}>
          <StatsModal
            activeAuthor={authorFilter}
            activeWeek={weekFilter}
            onSelectAuthor={(name) => {
              setAuthorFilter(name);
              if (name) setStatsOpen(false);
            }}
            onSelectWeek={(wk) => {
              setWeekFilter(wk);
              if (wk) setStatsOpen(false);
            }}
            onClose={() => setStatsOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
