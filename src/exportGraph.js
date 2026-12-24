const COLORS = ['#2f81f7', '#d9480f', '#2b8a3e', '#9c36b5', '#c2255c', '#0b7285'];

function escapeXml(str = '') {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildGraphSvg(commits, pos, mergeMap, dark = false) {
  if (!commits.length) return '';
  const laneW = 24;
  const rowH = 38;
  const padX = 36;
  const padY = 36;

  const maxLane = Math.max(0, ...Object.values(pos).map((p) => p.lane));
  const labelXBase = padX + maxLane * laneW + 28;
  const width = labelXBase + 680;
  const height = padY * 2 + commits.length * rowH;

  const bg = dark ? '#0b101b' : '#f4f6fb';
  const textCol = dark ? '#eef2ff' : '#0f172a';
  const mutedCol = dark ? '#9aa7bd' : '#526075';

  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="100%" height="100%" fill="${bg}"/>`,
    `<style>text{font-family:system-ui,-apple-system,sans-serif}</style>`,
  ];

  // Edges
  for (const c of commits) {
    const p1 = pos[c.hash];
    if (!p1) continue;
    const x1 = padX + p1.lane * laneW;
    const y1 = padY + p1.row * rowH;
    c.parents.forEach((ph, idx) => {
      const p2 = pos[ph];
      if (!p2) return;
      const x2 = padX + p2.lane * laneW;
      const y2 = padY + p2.row * rowH;
      const col = COLORS[(idx ? p2.lane : p1.lane) % COLORS.length];
      const midY = (y1 + y2) / 2;
      const dash = idx > 0 ? ' stroke-dasharray="5 4"' : '';
      parts.push(
        `<path d="M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}" fill="none" stroke="${col}" stroke-width="2"${dash} opacity="0.85"/>`
      );
    });
  }

  // Nodes + Labels
  for (const c of commits) {
    const p = pos[c.hash];
    if (!p) continue;
    const cx = padX + p.lane * laneW;
    const cy = padY + p.row * rowH;
    const col = COLORS[p.lane % COLORS.length];
    const merge = mergeMap.get(c.hash);

    if (merge) {
      parts.push(`<circle cx="${cx}" cy="${cy}" r="8" fill="${bg}" stroke="${col}" stroke-width="3"/>`);
      parts.push(`<circle cx="${cx}" cy="${cy}" r="3" fill="${col}"/>`);
    } else {
      parts.push(`<circle cx="${cx}" cy="${cy}" r="6" fill="${col}" stroke="${bg}" stroke-width="2"/>`);
    }

    const refs = c.refs.length ? `[${c.refs.join(', ')}] ` : '';
    const subj = (refs + c.subject).slice(0, 82);
    parts.push(
      `<text x="${labelXBase}" y="${cy + 4}" font-size="12" fill="${textCol}">` +
        `<tspan fill="${mutedCol}" font-family="monospace">${escapeXml(c.hash.slice(0, 7))}</tspan> ` +
        `${escapeXml(subj)}</text>`
    );
  }

  parts.push('</svg>');
  return { svg: parts.join('\n'), width, height };
}

export function downloadSvg(commits, pos, mergeMap, dark) {
  const { svg } = buildGraphSvg(commits, pos, mergeMap, dark);
  if (!svg) return;
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'gittree.svg';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadPng(commits, pos, mergeMap, dark) {
  const { svg, width, height } = buildGraphSvg(commits, pos, mergeMap, dark);
  if (!svg) return;

  // Cap canvas dimensions so large repos never fail browser canvas limits
  const maxW = 4096;
  const maxH = 12000;
  const scale = Math.min(2, maxW / width, maxH / height);
  const targetW = Math.max(1, Math.round(width * scale));
  const targetH = Math.max(1, Math.round(height * scale));

  const img = new Image();
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, targetW, targetH);
    URL.revokeObjectURL(url);
    canvas.toBlob((pngBlob) => {
      if (!pngBlob) return;
      const pngUrl = URL.createObjectURL(pngBlob);
      const a = document.createElement('a');
      a.href = pngUrl;
      a.download = 'gittree.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(pngUrl), 1000);
    }, 'image/png');
  };
  img.src = url;
}

