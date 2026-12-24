import { useMemo, useCallback } from 'react';
import VirtualList from './VirtualList.jsx';

function parseUnifiedDiff(diffText) {
  if (!diffText) return [];
  const rawLines = diffText.split('\n');
  const parsed = [];
  let oldNum = 0;
  let newNum = 0;
  let inHunk = false;

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (line.startsWith('@@')) {
      inHunk = true;
      const m = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
      if (m) {
        oldNum = Number(m[1]);
        newNum = Number(m[2]);
      }
      parsed.push({ type: 'hunk', oldLine: '…', newLine: '…', text: line });
      continue;
    }
    if (!inHunk) {
      if (
        line.startsWith('rename from ') ||
        line.startsWith('rename to ') ||
        line.startsWith('similarity index ')
      ) {
        parsed.push({ type: 'meta', oldLine: '', newLine: '', text: line });
      }
      continue;
    }
    if (line.startsWith('+') && !line.startsWith('+++')) {
      parsed.push({ type: 'add', oldLine: '', newLine: newNum++, text: line.slice(1) });
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      parsed.push({ type: 'del', oldLine: oldNum++, newLine: '', text: line.slice(1) });
    } else if (line.startsWith('\\ No newline')) {
      parsed.push({ type: 'meta', oldLine: '', newLine: '', text: line });
    } else {
      const content = line.startsWith(' ') ? line.slice(1) : line;
      if (i === rawLines.length - 1 && content === '') continue;
      parsed.push({ type: 'ctx', oldLine: oldNum++, newLine: newNum++, text: content });
    }
  }
  return parsed;
}

export default function DiffViewer({ diff, binary, loading, error }) {
  const lines = useMemo(() => parseUnifiedDiff(diff), [diff]);

  const renderRow = useCallback((row) => {
    return (
      <div className={`diff-vrow diff-line diff-${row.type}`}>
        <span className="diff-ln">{row.oldLine}</span>
        <span className="diff-ln">{row.newLine}</span>
        <span className="diff-sign">
          {row.type === 'add' ? '+' : row.type === 'del' ? '−' : ' '}
        </span>
        <span className="diff-code">{row.text || ' '}</span>
      </div>
    );
  }, []);

  if (loading) return <div className="diff-status">Loading diff…</div>;
  if (error) return <div className="diff-status diff-err">{error}</div>;
  if (binary) return <div className="diff-status">Binary file — diff not shown.</div>;
  if (!lines.length) {
    return <div className="diff-status">No line changes (empty or metadata-only change).</div>;
  }

  const listHeight = Math.min(460, Math.max(80, lines.length * 20 + 6));

  return (
    <div className="diff-viewer">
      <VirtualList
        items={lines}
        itemHeight={20}
        overscan={14}
        horizontal
        className="diff-scroll"
        style={{ height: listHeight }}
        getKey={(_, idx) => idx}
        renderItem={renderRow}
      />
      {lines.length > 200 && (
        <div className="diff-more-bar">
          <span className="tabular-nums">{lines.length.toLocaleString()} diff lines (virtualized)</span>
        </div>
      )}
    </div>
  );
}
