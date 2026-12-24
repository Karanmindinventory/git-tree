import { useEffect, useState, useMemo } from 'react';
import Logo from './Logo.jsx';

const COLORS = ['#2563eb', '#ea580c', '#16a34a', '#9333ea', '#e11d48', '#0891b2'];

function initials(name = '') {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?';
}

export default function StatsModal({
  onClose,
  onSelectAuthor,
  activeAuthor,
  onSelectWeek,
  activeWeek,
}) {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState('commits'); // commits | added | removed | impact | name
  const [sortDir, setSortDir] = useState('desc');
  const [pickedKey, setPickedKey] = useState('');
  const [selectedWeek, setSelectedWeek] = useState(activeWeek || '');

  useEffect(() => {
    let cancelled = false;
    let timerId = null;

    const pollProgress = async () => {
      try {
        const r = await fetch('/api/stats');
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
        if (cancelled) return;
        setStats(body);
        if (!body.done) {
          timerId = setTimeout(pollProgress, 350);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err.message || 'Could not compute stats');
        }
      }
    };

    fetch('/api/stats?quick=1')
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
        return body;
      })
      .then((res) => {
        if (cancelled) return;
        setStats(res);
        if (!res.done) {
          timerId = setTimeout(pollProgress, 250);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err.message || 'Could not compute stats');
        }
      });

    return () => {
      cancelled = true;
      clearTimeout(timerId);
    };
  }, []);

  useEffect(() => {
    if (stats?.done && stats.contributors?.length && activeAuthor && !pickedKey) {
      const match = stats.contributors.find((c) => c.name === activeAuthor);
      if (match) setPickedKey(`${match.name}::${match.email}`);
    }
  }, [stats, activeAuthor, pickedKey]);

  const activeWeekObj = useMemo(() => {
    if (!selectedWeek || !stats?.weekly) return null;
    return stats.weekly.find((w) => w.week === selectedWeek) || null;
  }, [selectedWeek, stats]);

  const { sortedContributors, maxMetric, totalAdded, totalRemoved, pickedUser, globalIndexMap } =
    useMemo(() => {
      const allList = stats?.contributors || [];
      const idxMap = new Map(allList.map((c, i) => [`${c.name}::${c.email}`, i]));
      const baseList = activeWeekObj ? activeWeekObj.contributors || [] : allList;

      const qLower = query.trim().toLowerCase();
      const filtered = qLower
        ? baseList.filter(
            (c) =>
              c.name.toLowerCase().includes(qLower) ||
              (c.email && c.email.toLowerCase().includes(qLower))
          )
        : baseList;

      const getVal = (c) => {
        if (sortBy === 'added') return c.added ?? 0;
        if (sortBy === 'removed') return c.removed ?? 0;
        if (sortBy === 'impact') return (c.added ?? 0) + (c.removed ?? 0);
        if (sortBy === 'name') return c.name.toLowerCase();
        return c.commits;
      };

      const sorted = [...filtered].sort((a, b) => {
        const va = getVal(a);
        const vb = getVal(b);
        if (sortBy === 'name') {
          return sortDir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va);
        }
        return sortDir === 'asc' ? va - vb : vb - va;
      });

      const maxM = Math.max(
        1,
        ...sorted.map((c) => {
          if (sortBy === 'added') return c.added ?? 0;
          if (sortBy === 'removed') return c.removed ?? 0;
          if (sortBy === 'impact') return (c.added ?? 0) + (c.removed ?? 0);
          return c.commits;
        })
      );

      let addSum = 0;
      let remSum = 0;
      for (const c of allList) {
        if (typeof c.added === 'number') addSum += c.added;
        if (typeof c.removed === 'number') remSum += c.removed;
      }

      const picked = baseList.find((c) => `${c.name}::${c.email}` === pickedKey) ||
        allList.find((c) => `${c.name}::${c.email}` === pickedKey) ||
        null;

      return {
        sortedContributors: sorted,
        maxMetric: maxM,
        totalAdded: addSum,
        totalRemoved: remSum,
        pickedUser: picked,
        globalIndexMap: idxMap,
      };
    }, [stats, activeWeekObj, query, sortBy, sortDir, pickedKey]);

  const maxWeek = stats?.weekly?.length
    ? Math.max(1, ...stats.weekly.map((w) => w.count))
    : 1;
  const peakWeek = stats?.weekly?.reduce(
    (best, w) => (w.count > (best?.count || 0) ? w : best),
    null
  );

  const totalCommits = stats?.totalCommits || 0;
  const processed = stats?.processed || 0;
  const progressPct =
    totalCommits > 0 ? Math.min(100, Math.round((processed / totalCommits) * 100)) : 0;

  const handleSortClick = (key) => {
    if (sortBy === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
  };

  const displayCommits = activeWeekObj ? activeWeekObj.count : stats?.totalCommits || 0;
  const displayContribs = activeWeekObj
    ? activeWeekObj.contributors?.length || 0
    : stats?.contributors?.length || 0;
  const displayAdded = activeWeekObj ? activeWeekObj.added : totalAdded;
  const displayRemoved = activeWeekObj ? activeWeekObj.removed : totalRemoved;

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="stats-modal glass">
        <div className="inspector-header">
          <div className="brand-title">
            <Logo className="brand-logo" />
            <span>Repository Insights</span>
          </div>
          <button className="icon-btn" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="stats-body">
          {error ? (
            <div className="commit-body-msg" style={{ color: 'var(--red)' }}>{error}</div>
          ) : !stats || !stats.done ? (
            <div className="stats-loading-card">
              <Logo className="state-logo" />
              <div className="stats-progress-title">Analyzing commit history</div>
              <div className="stats-progress-counter tabular-nums">
                {processed.toLocaleString()} / {totalCommits ? totalCommits.toLocaleString() : '…'} commits
              </div>
              <div className="stats-progress-track">
                <div
                  className="stats-progress-fill"
                  style={{ width: `${totalCommits ? progressPct : 8}%` }}
                />
              </div>
              <div className="stats-progress-sub">
                Graph stays interactive in the background
              </div>
            </div>
          ) : (
            <>
              <div className="stats-summary-row tabular-nums">
                <div className="stat-chip">
                  <strong>{displayCommits.toLocaleString()}</strong>
                  <span>{activeWeekObj ? 'Week Commits' : 'Commits'}</span>
                </div>
                <div className="stat-chip">
                  <strong>{displayContribs}</strong>
                  <span>Contributors</span>
                </div>
                <div className="stat-chip">
                  <strong className="diff-add">+{displayAdded.toLocaleString()}</strong>
                  <span>Added</span>
                </div>
                <div className="stat-chip">
                  <strong className="diff-del">−{displayRemoved.toLocaleString()}</strong>
                  <span>Removed</span>
                </div>
              </div>

              {/* Selected Week Filter Banner */}
              {activeWeekObj && (
                <div className="week-banner">
                  <div className="week-banner-info">
                    <strong>Week of {activeWeekObj.week}</strong>
                    <span>
                      {activeWeekObj.count} commits by {activeWeekObj.contributors.length} contributor
                      {activeWeekObj.contributors.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="cmd-btn active-cmd"
                      onClick={() =>
                        onSelectWeek(activeWeek === activeWeekObj.week ? '' : activeWeekObj.week)
                      }
                    >
                      {activeWeek === activeWeekObj.week ? 'Clear Graph Week' : 'Filter Graph to Week'}
                    </button>
                    <button
                      className="copy-btn"
                      onClick={() => {
                        setSelectedWeek('');
                        if (activeWeek) onSelectWeek('');
                      }}
                    >
                      Show All
                    </button>
                  </div>
                </div>
              )}

              {/* Selected User Spotlight */}
              {pickedUser && (
                <div className="user-spotlight">
                  <div className="spotlight-top">
                    <div className="author-row">
                      <div
                        className="avatar"
                        style={{
                          background:
                            COLORS[
                              (globalIndexMap.get(`${pickedUser.name}::${pickedUser.email}`) || 0) %
                                COLORS.length
                            ],
                        }}
                      >
                        {initials(pickedUser.name)}
                      </div>
                      <div className="author-meta">
                        <strong style={{ fontSize: 14 }}>
                          <span className="contrib-rank" style={{ marginRight: 6 }}>
                            #{(globalIndexMap.get(`${pickedUser.name}::${pickedUser.email}`) ?? 0) + 1}
                          </span>
                          {pickedUser.name}
                        </strong>
                        <span className="author-date">{pickedUser.email || 'No email'}</span>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        className="cmd-btn active-cmd"
                        onClick={() =>
                          onSelectAuthor(activeAuthor === pickedUser.name ? '' : pickedUser.name)
                        }
                      >
                        {activeAuthor === pickedUser.name ? 'Clear Graph Filter' : 'Highlight in Graph'}
                      </button>
                      <button className="copy-btn" onClick={() => setPickedKey('')}>
                        ×
                      </button>
                    </div>
                  </div>
                  <div className="spotlight-metrics tabular-nums">
                    <div className="stat-chip">
                      <strong>{pickedUser.commits.toLocaleString()}</strong>
                      <span>
                        Commits (
                        {displayCommits
                          ? ((pickedUser.commits / displayCommits) * 100).toFixed(1)
                          : 0}
                        %)
                      </span>
                    </div>
                    <div className="stat-chip">
                      <strong className="diff-add">+{(pickedUser.added ?? 0).toLocaleString()}</strong>
                      <span>Added</span>
                    </div>
                    <div className="stat-chip">
                      <strong className="diff-del">−{(pickedUser.removed ?? 0).toLocaleString()}</strong>
                      <span>Removed</span>
                    </div>
                    <div className="stat-chip">
                      <strong>
                        {pickedUser.commits
                          ? Math.round(((pickedUser.added ?? 0) + (pickedUser.removed ?? 0)) / pickedUser.commits)
                          : 0}
                      </strong>
                      <span>Avg / Commit</span>
                    </div>
                  </div>
                </div>
              )}

              {/* Weekly Activity SVG Chart (click any bar to filter!) */}
              {stats.weekly.length > 0 && (
                <div>
                  <div className="inspector-section-title" style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Weekly Activity ({stats.weekly.length}w) · Click any bar to filter</span>
                    {peakWeek && (
                      <span style={{ textTransform: 'none', letterSpacing: 0 }}>
                        Peak: {peakWeek.week} ({peakWeek.count})
                      </span>
                    )}
                  </div>
                  <div className="chart-card">
                    <svg viewBox="0 0 520 112" className="weekly-svg" role="img" aria-label="Commits per week">
                      <line x1="0" y1="20" x2="520" y2="20" stroke="var(--glass-border)" strokeDasharray="3 4" strokeWidth="1" />
                      <line x1="0" y1="54" x2="520" y2="54" stroke="var(--glass-border)" strokeDasharray="3 4" strokeWidth="1" />
                      {stats.weekly.map((w, i) => {
                        const slotW = 520 / stats.weekly.length;
                        const barW = Math.max(6, slotW - 5);
                        const h = Math.max(5, (w.count / maxWeek) * 80);
                        const x = i * slotW + 2.5;
                        const y = 90 - h;
                        const isSelected = selectedWeek === w.week;
                        const isPeak = peakWeek && w.week === peakWeek.week;
                        const dimmed = selectedWeek && !isSelected;
                        return (
                          <rect
                            key={w.week}
                            className="week-bar"
                            x={x}
                            y={y}
                            width={barW}
                            height={h}
                            rx={3.5}
                            ry={3.5}
                            fill={isSelected ? 'var(--purple)' : isPeak ? 'var(--green)' : 'var(--accent)'}
                            opacity={dimmed ? 0.28 : 0.92}
                            onClick={() => setSelectedWeek(isSelected ? '' : w.week)}
                          >
                            <title>{`Week ${w.week}: ${w.count} commits (+${w.added} −${w.removed}) — Click to filter`}</title>
                          </rect>
                        );
                      })}
                      <line x1="0" y1="92" x2="520" y2="92" stroke="var(--glass-border)" strokeWidth="1" />
                      <text x="2" y="106" fontSize="9.5" fill="var(--text-faint)">
                        {stats.weekly[0]?.week}
                      </text>
                      <text x="518" y="106" fontSize="9.5" fill="var(--text-faint)" textAnchor="end">
                        {stats.weekly[stats.weekly.length - 1]?.week}
                      </text>
                    </svg>
                  </div>
                </div>
              )}

              {/* Share Distribution Stacked Pill Bar (click any segment to pick user!) */}
              {(activeWeekObj ? activeWeekObj.contributors : stats.contributors).length > 1 &&
                displayCommits > 0 && (
                  <div>
                    <div className="inspector-section-title">
                      Commit Distribution · Click a segment to inspect contributor
                    </div>
                    <svg viewBox="0 0 520 10" className="share-bar-svg" preserveAspectRatio="none">
                      <defs>
                        <clipPath id="share-pill-clip">
                          <rect x="0" y="0" width="520" height="10" rx="5" ry="5" />
                        </clipPath>
                      </defs>
                      <g clipPath="url(#share-pill-clip)">
                        <rect x="0" y="0" width="520" height="10" fill="var(--pill-bg)" />
                        {(() => {
                          let cursor = 0;
                          const source = activeWeekObj
                            ? activeWeekObj.contributors
                            : stats.contributors;
                          const top = source.slice(0, 6);
                          const segs = top.map((c) => {
                            const key = `${c.name}::${c.email}`;
                            const colorIdx = globalIndexMap.get(key) || 0;
                            const w = (c.commits / displayCommits) * 520;
                            const x = cursor;
                            cursor += w;
                            return (
                              <rect
                                key={key}
                                className="share-seg"
                                x={x}
                                y="0"
                                width={Math.max(1, w)}
                                height="10"
                                fill={COLORS[colorIdx % COLORS.length]}
                                opacity={pickedKey && pickedKey !== key ? 0.38 : 1}
                                onClick={() => setPickedKey(pickedKey === key ? '' : key)}
                              >
                                <title>{`${c.name}: ${c.commits} commits (${((c.commits / displayCommits) * 100).toFixed(1)}%) — Click to inspect`}</title>
                              </rect>
                            );
                          });
                          if (cursor < 520) {
                            segs.push(
                              <rect key="others" x={cursor} y="0" width={520 - cursor} height="10" fill="var(--pill-border)">
                                <title>Other contributors</title>
                              </rect>
                            );
                          }
                          return segs;
                        })()}
                      </g>
                    </svg>
                  </div>
                )}

              {/* Search & Sort Toolbar */}
              <div className="stats-toolbar">
                <input
                  className="ref-filter-input"
                  style={{ flex: 1, minWidth: 160 }}
                  placeholder="Search contributor…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <div className="sort-pills">
                  {[
                    ['commits', 'Commits'],
                    ['added', '+Lines'],
                    ['removed', '−Lines'],
                    ['impact', 'Impact'],
                    ['name', 'Name'],
                  ].map(([key, label]) => (
                    <button
                      key={key}
                      className={`filter-btn${sortBy === key ? ' active' : ''}`}
                      onClick={() => handleSortClick(key)}
                    >
                      {label}
                      {sortBy === key ? (sortDir === 'desc' ? ' ↓' : ' ↑') : ''}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="inspector-section-title">
                  {activeWeekObj
                    ? `Contributors in week ${activeWeekObj.week} (${sortedContributors.length})`
                    : `Contributors (${sortedContributors.length})`}
                </div>
                <div className="contributors-list">
                  {sortedContributors.map((c, rowIdx) => {
                    const key = `${c.name}::${c.email}`;
                    const origIdx = globalIndexMap.get(key) || 0;
                    const isPicked = pickedKey === key;
                    const isFiltered = activeAuthor === c.name;
                    const color = COLORS[origIdx % COLORS.length];
                    const metric =
                      sortBy === 'added'
                        ? c.added ?? 0
                        : sortBy === 'removed'
                          ? c.removed ?? 0
                          : sortBy === 'impact'
                            ? (c.added ?? 0) + (c.removed ?? 0)
                            : c.commits;
                    const pct = Math.max(2, (metric / maxMetric) * 100);
                    return (
                      <button
                        key={key}
                        className={`contrib-row${isPicked || isFiltered ? ' active' : ''}`}
                        onClick={() => setPickedKey(isPicked ? '' : key)}
                      >
                        <div className="contrib-top">
                          <div className="contrib-name">
                            <span className="contrib-rank">#{rowIdx + 1}</span>
                            <span className="contrib-dot" style={{ background: color }} />
                            <strong>{c.name}</strong>
                            {c.email && <span className="contrib-email">{c.email}</span>}
                            {isFiltered && <span className="branch-badge base">active</span>}
                          </div>
                          <div className="contrib-nums tabular-nums">
                            <span className="contrib-commits">{c.commits}</span>
                            <span className="diff-add">+{(c.added ?? 0).toLocaleString()}</span>
                            <span className="diff-del">−{(c.removed ?? 0).toLocaleString()}</span>
                          </div>
                        </div>
                        <div className="contrib-track">
                          <div
                            className="contrib-track-fill"
                            style={{ width: `${pct}%`, background: color }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
