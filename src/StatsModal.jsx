import { useEffect, useState, useMemo, useCallback } from 'react';
import Logo from './Logo.jsx';
import VirtualList from './VirtualList.jsx';
import { Icon } from './Icons.jsx';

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
  const [tooltip, setTooltip] = useState(null); // { x, y, color, title, meta, sub }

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
        if (!cancelled) setError(err.message || 'Could not compute stats');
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
        if (!cancelled) setError(err.message || 'Could not compute stats');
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

      const picked =
        baseList.find((c) => `${c.name}::${c.email}` === pickedKey) ||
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

  const showTip = useCallback((e, payload) => {
    const x = Math.min(window.innerWidth - 130, Math.max(130, e.clientX));
    const y = Math.max(84, e.clientY);
    setTooltip({ x, y, ...payload });
  }, []);

  const hideTip = useCallback(() => setTooltip(null), []);

  const renderContributor = useCallback(
    (c, rowIdx) => {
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
              <span className="contrib-commits with-icon">
                <Icon name="commit" size={11} />
                {c.commits}
              </span>
              <span className="diff-add">+{(c.added ?? 0).toLocaleString()}</span>
              <span className="diff-del">−{(c.removed ?? 0).toLocaleString()}</span>
            </div>
          </div>
          <div className="contrib-track">
            <div className="contrib-track-fill" style={{ width: `${pct}%`, background: color }} />
          </div>
        </button>
      );
    },
    [globalIndexMap, pickedKey, activeAuthor, sortBy, maxMetric]
  );

  const displayCommits = activeWeekObj ? activeWeekObj.count : stats?.totalCommits || 0;
  const displayContribs = activeWeekObj
    ? activeWeekObj.contributors?.length || 0
    : stats?.contributors?.length || 0;
  const displayAdded = activeWeekObj ? activeWeekObj.added : totalAdded;
  const displayRemoved = activeWeekObj ? activeWeekObj.removed : totalRemoved;

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="stats-modal glass">
        <div className="inspector-header">
          <div className="brand-title">
            <Logo className="brand-logo" />
            <span>Repository Insights</span>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <Icon name="close" />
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
                  <span className="with-icon">
                    <Icon name="commit" size={11} />
                    {activeWeekObj ? 'Week commits' : 'Commits'}
                  </span>
                </div>
                <div className="stat-chip">
                  <strong>{displayContribs}</strong>
                  <span className="with-icon">
                    <Icon name="users" size={11} />
                    Contributors
                  </span>
                </div>
                <div className="stat-chip">
                  <strong className="diff-add">+{displayAdded.toLocaleString()}</strong>
                  <span className="with-icon">
                    <Icon name="plus" size={11} />
                    Added
                  </span>
                </div>
                <div className="stat-chip">
                  <strong className="diff-del">−{displayRemoved.toLocaleString()}</strong>
                  <span className="with-icon">
                    <Icon name="minus" size={11} />
                    Removed
                  </span>
                </div>
              </div>

              {/* Selected Week Filter Banner */}
              {activeWeekObj && (
                <div className="week-banner">
                  <div className="week-banner-info">
                    <strong className="with-icon">
                      <Icon name="calendar" size={13} />
                      Week of {activeWeekObj.week}
                    </strong>
                    <span>
                      {activeWeekObj.count} commits by {activeWeekObj.contributors.length} contributor
                      {activeWeekObj.contributors.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="cmd-btn active-cmd with-icon"
                      onClick={() =>
                        onSelectWeek(activeWeek === activeWeekObj.week ? '' : activeWeekObj.week)
                      }
                    >
                      <Icon name="target" size={12} />
                      {activeWeek === activeWeekObj.week ? 'Clear graph week' : 'Filter graph to week'}
                    </button>
                    <button
                      className="copy-btn"
                      onClick={() => {
                        setSelectedWeek('');
                        if (activeWeek) onSelectWeek('');
                      }}
                    >
                      Show all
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
                        className="cmd-btn active-cmd with-icon"
                        onClick={() =>
                          onSelectAuthor(activeAuthor === pickedUser.name ? '' : pickedUser.name)
                        }
                      >
                        <Icon name="target" size={12} />
                        {activeAuthor === pickedUser.name ? 'Clear graph filter' : 'Highlight in graph'}
                      </button>
                      <button className="copy-btn" onClick={() => setPickedKey('')}>
                        ×
                      </button>
                    </div>
                  </div>
                  <div className="spotlight-metrics tabular-nums">
                    <div className="stat-chip">
                      <strong>{pickedUser.commits.toLocaleString()}</strong>
                      <span className="with-icon">
                        <Icon name="commit" size={11} />
                        Commits (
                        {displayCommits
                          ? ((pickedUser.commits / displayCommits) * 100).toFixed(1)
                          : 0}
                        %)
                      </span>
                    </div>
                    <div className="stat-chip">
                      <strong className="diff-add">+{(pickedUser.added ?? 0).toLocaleString()}</strong>
                      <span className="with-icon">
                        <Icon name="plus" size={11} />
                        Added
                      </span>
                    </div>
                    <div className="stat-chip">
                      <strong className="diff-del">−{(pickedUser.removed ?? 0).toLocaleString()}</strong>
                      <span className="with-icon">
                        <Icon name="minus" size={11} />
                        Removed
                      </span>
                    </div>
                    <div className="stat-chip">
                      <strong>
                        {pickedUser.commits
                          ? Math.round(((pickedUser.added ?? 0) + (pickedUser.removed ?? 0)) / pickedUser.commits)
                          : 0}
                      </strong>
                      <span className="with-icon">
                        <Icon name="spark" size={11} />
                        Avg / commit
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Weekly Activity SVG Chart */}
              {stats.weekly.length > 0 && (
                <div>
                  <div className="inspector-section-title" style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="with-icon">
                      <Icon name="calendar" size={12} />
                      Weekly activity ({stats.weekly.length}w) · Click any bar to filter
                    </span>
                    {peakWeek && (
                      <span>
                        Peak: {peakWeek.week} ({peakWeek.count})
                      </span>
                    )}
                  </div>
                  <div className="chart-card" onMouseLeave={hideTip}>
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
                        const color = isSelected ? 'var(--purple)' : isPeak ? 'var(--green)' : 'var(--accent)';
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
                            fill={color}
                            opacity={dimmed ? 0.28 : 0.92}
                            onMouseMove={(e) =>
                              showTip(e, {
                                color,
                                title: `Week of ${w.week}`,
                                meta: `${w.count} commits · +${(w.added ?? 0).toLocaleString()} −${(w.removed ?? 0).toLocaleString()}`,
                                sub: isSelected ? 'Click to clear week filter' : 'Click to filter contributors & graph',
                              })
                            }
                            onClick={() => setSelectedWeek(isSelected ? '' : w.week)}
                          />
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

              {/* Search & Sort Toolbar */}
              <div className="stats-toolbar">
                <div className="search-wrap" style={{ flex: 1, minWidth: 160 }}>
                  <span className="search-icon">
                    <Icon name="search" size={12} />
                  </span>
                  <input
                    className="ref-filter-input"
                    style={{ paddingLeft: 28 }}
                    placeholder="Search contributor…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
                <div className="sort-pills">
                  {[
                    ['commits', 'Commits', 'commit'],
                    ['added', '+Lines', 'plus'],
                    ['removed', '−Lines', 'minus'],
                    ['impact', 'Impact', 'spark'],
                    ['name', 'Name', 'users'],
                  ].map(([key, label, icon]) => (
                    <button
                      key={key}
                      className={`filter-btn with-icon${sortBy === key ? ' active' : ''}`}
                      onClick={() => handleSortClick(key)}
                    >
                      <Icon name={icon} size={11} />
                      {label}
                      {sortBy === key ? (sortDir === 'desc' ? ' ↓' : ' ↑') : ''}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="inspector-section-title with-icon">
                  <Icon name="users" size={12} />
                  {activeWeekObj
                    ? `Contributors in week ${activeWeekObj.week} (${sortedContributors.length})`
                    : `Contributors (${sortedContributors.length})`}
                </div>
                <VirtualList
                  items={sortedContributors}
                  itemHeight={54}
                  overscan={8}
                  className="contributors-vlist"
                  style={{ height: Math.min(340, Math.max(58, sortedContributors.length * 54 + 4)) }}
                  getKey={(c) => `${c.name}::${c.email}`}
                  renderItem={renderContributor}
                />
              </div>
            </>
          )}
        </div>
      </div>

      {/* Custom Glassmorphic Floating Tooltip */}
      {tooltip && (
        <div
          className="chart-tooltip glass"
          style={{ left: tooltip.x, top: tooltip.y }}
        >
          <div className="chart-tooltip-head">
            <span className="contrib-dot" style={{ background: tooltip.color }} />
            <strong>{tooltip.title}</strong>
          </div>
          <div className="chart-tooltip-meta tabular-nums">{tooltip.meta}</div>
          {tooltip.sub && <div className="chart-tooltip-sub">{tooltip.sub}</div>}
        </div>
      )}
    </div>
  );
}
