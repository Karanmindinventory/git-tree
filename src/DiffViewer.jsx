import { useState, useMemo } from 'react';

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
      if (line.startsWith('rename from ') || line.startsWith('rename to ') || line.startsWith('similarity index ')) {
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
  const [limit, setLimit] = useState(500);
  const lines = useMemo(() => parseUnifiedDiff(diff), [diff]);

  if (loading) return <div className="diff-status">Loading diff…</div>;
  if (error) return <div className="diff-status diff-err">{error}</div>;
  if (binary) return <div className="diff-status">Binary file — diff not shown.</div>;
  if (!lines.length) return <div className="diff-status">No line changes (empty or metadata-only change).</div>;

  const visible = lines.slice(0, limit);
  const remaining = lines.length - visible.length;

  return (
    <div className="diff-viewer">
      <div className="diff-scroll">
        <table className="diff-table">
          <tbody>
            {visible.map((row, idx) => (
              <tr key={idx} className={`diff-line diff-${row.type}`}>
                <td className="diff-ln">{row.oldLine}</td>
                <td className="diff-ln">{row.newLine}</td>
                <td className="diff-sign">
                  {row.type === 'add' ? '+' : row.type === 'del' ? '−' : ' '}
                </td>
                <td className="diff-code">{row.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {remaining > 0 && (
        <div className="diff-more-bar">
          <span>Showing {visible.length} of {lines.length} lines</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="copy-btn" onClick={() => setLimit((l) => l + 500)}>
              Show +500
            </button>
            <button className="copy-btn" onClick={() => setLimit(lines.length)}>
              Show all
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

