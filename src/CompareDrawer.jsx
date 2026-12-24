import { useState, useEffect, useCallback } from 'react';
import DiffViewer from './DiffViewer.jsx';
import Logo from './Logo.jsx';
import VirtualList from './VirtualList.jsx';
import { Icon } from './Icons.jsx';

export default function CompareDrawer({
  a,
  b,
  branches,
  tags,
  wide,
  onToggleWide,
  onChangeA,
  onChangeB,
  onSwap,
  onClose,
  onJumpCommit,
  onHighlightCommits,
}) {
  const [mode, setMode] = useState('triple'); // triple = A...B, double = A..B
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [expandedFile, setExpandedFile] = useState(null);
  const [fileDiffs, setFileDiffs] = useState({});

  useEffect(() => {
    if (!a || !b) {
      setData(null);
      onHighlightCommits(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    setExpandedFile(null);
    setFileDiffs({});

    fetch(`/api/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}&mode=${mode}`)
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
        return body;
      })
      .then((res) => {
        if (cancelled) return;
        setData(res);
        onHighlightCommits(new Set((res.commits || []).map((c) => c.hash)));
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'Compare failed');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [a, b, mode, onHighlightCommits]);

  useEffect(() => () => onHighlightCommits(null), [onHighlightCommits]);

  const toggleFile = useCallback(
    (file) => {
      const key = `${a}:${b}:${mode}:${file.path}`;
      if (expandedFile === file.path) {
        setExpandedFile(null);
        return;
      }
      setExpandedFile(file.path);
      if (fileDiffs[key]) return;
      setFileDiffs((prev) => ({ ...prev, [key]: { loading: true } }));

      fetch(
        `/api/compare-diff?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}&mode=${mode}&file=${encodeURIComponent(file.path)}`
      )
        .then(async (r) => {
          const body = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
          return body;
        })
        .then((res) => {
          setFileDiffs((prev) => ({ ...prev, [key]: { loading: false, ...res } }));
        })
        .catch((err) => {
          setFileDiffs((prev) => ({ ...prev, [key]: { loading: false, error: err.message } }));
        });
    },
    [a, b, mode, expandedFile, fileDiffs]
  );

  const refOptions = [
    ...branches.map((br) => br.name),
    ...tags.map((tg) => tg.name),
  ];

  return (
    <aside className={`inspector glass compare-drawer${wide ? ' wide' : ''}`}>
      <div className="inspector-header">
        <div className="brand-title">
          <Logo className="brand-logo" />
          <span>Compare Refs / Commits</span>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button className="icon-btn" onClick={onToggleWide} data-tip="Toggle panel width">
            <Icon name={wide ? 'collapse' : 'expand'} />
            {wide ? 'Normal' : 'Wider'}
          </button>
          <button className="icon-btn" onClick={onClose} data-tip="Close (Esc)">
            <Icon name="close" />
            Close
          </button>
        </div>
      </div>

      <div className="inspector-body">
        <div className="compare-controls">
          <div className="compare-pick">
            <label className="with-icon"><Icon name="branch" size={11} />Base (A)</label>
            <select value={a} onChange={(e) => onChangeA(e.target.value)}>
              <option value="">Select base…</option>
              {a && !refOptions.includes(a) && <option value={a}>{a.slice(0, 10)}</option>}
              {refOptions.map((name) => (
                <option key={'a-' + name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <button className="copy-btn" onClick={onSwap} title="Swap A and B" style={{ alignSelf: 'flex-end' }}>
            ⇄
          </button>

          <div className="compare-pick">
            <label className="with-icon"><Icon name="target" size={11} />Target (B)</label>
            <select value={b} onChange={(e) => onChangeB(e.target.value)}>
              <option value="">Select target…</option>
              {b && !refOptions.includes(b) && <option value={b}>{b.slice(0, 10)}</option>}
              {refOptions.map((name) => (
                <option key={'b-' + name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="filter-row">
          <button
            className={`filter-btn${mode === 'triple' ? ' active' : ''}`}
            onClick={() => setMode('triple')}
            title="Changes B added since splitting from A (git diff A...B)"
          >
            Split diff (A...B)
          </button>
          <button
            className={`filter-btn${mode === 'double' ? ' active' : ''}`}
            onClick={() => setMode('double')}
            title="Direct difference between A and B (git diff A..B)"
          >
            Direct diff (A..B)
          </button>
        </div>

        {!a || !b ? (
          <div className="commit-body-msg">Pick Base (A) and Target (B) to compare commits and file diffs.</div>
        ) : loading ? (
          <div className="commit-body-msg">Comparing {a} and {b}…</div>
        ) : error ? (
          <div className="commit-body-msg" style={{ color: 'var(--red)' }}>{error}</div>
        ) : data ? (
          <>
            <div>
              <div className="inspector-section-title with-icon">
                <Icon name="commit" size={12} />
                Commits in {b} not in {a} ({data.commits.length})
              </div>
              {data.commits.length ? (
                <VirtualList
                  items={data.commits}
                  itemHeight={34}
                  overscan={8}
                  className="compare-commit-vlist"
                  style={{ height: Math.min(220, data.commits.length * 34 + 4) }}
                  getKey={(c) => c.hash}
                  renderItem={(c) => (
                    <button
                      className="compare-commit-row"
                      onClick={() => onJumpCommit(c.hash)}
                    >
                      <span className="commit-hash-pill">{c.hash.slice(0, 7)}</span>
                      <span className="compare-commit-subj">{c.subject}</span>
                    </button>
                  )}
                />
              ) : (
                <div className="commit-body-msg">No commits unique to {b}.</div>
              )}
            </div>

            <div>
              <div className="inspector-section-title with-icon">
                <Icon name="file" size={12} />
                Files changed ({data.files.length})
              </div>
              {data.files.length ? (
                <div className="files-list">
                  {data.files.map((f) => {
                    const key = `${a}:${b}:${mode}:${f.path}`;
                    const state = fileDiffs[key];
                    const isOpen = expandedFile === f.path;
                    return (
                      <div key={f.path} className="file-row">
                        <button className="file-toggle" onClick={() => toggleFile(f)}>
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
                        {isOpen && state && (
                          <DiffViewer
                            diff={state.diff}
                            binary={state.binary}
                            loading={state.loading}
                            error={state.error}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="commit-body-msg">No file differences.</div>
              )}
            </div>
          </>
        ) : null}
      </div>
    </aside>
  );
}

