import { useRef, useState, useEffect, useMemo, useCallback } from 'react';

/**
 * Lightweight zero-dependency virtualized scroll list.
 * Supports fixed numeric itemHeight or per-item height callback,
 * plus native horizontal scrolling for wide rows (e.g. code diffs).
 */
export default function VirtualList({
  items,
  itemHeight,
  renderItem,
  getKey,
  overscan = 8,
  className = '',
  style,
  horizontal = false,
  empty = null,
}) {
  const containerRef = useRef(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(400);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientHeight > 0) setViewportH(el.clientHeight);
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  const onScroll = useCallback((e) => {
    setScrollTop(e.currentTarget.scrollTop);
  }, []);

  const isFixed = typeof itemHeight === 'number';

  const { totalHeight, offsets } = useMemo(() => {
    if (isFixed) {
      return { totalHeight: items.length * itemHeight, offsets: null };
    }
    const offs = new Float64Array(items.length + 1);
    for (let i = 0; i < items.length; i++) {
      offs[i + 1] = offs[i] + itemHeight(items[i], i);
    }
    return { totalHeight: offs[items.length], offsets: offs };
  }, [items, itemHeight, isFixed]);

  const { startIdx, endIdx, padTop, padBottom } = useMemo(() => {
    const count = items.length;
    if (count === 0) return { startIdx: 0, endIdx: -1, padTop: 0, padBottom: 0 };

    if (isFixed) {
      const start = Math.max(0, Math.floor(scrollTop / itemHeight) - overscan);
      const visibleCount = Math.ceil(viewportH / itemHeight);
      const end = Math.min(count - 1, start + visibleCount + overscan * 2);
      const top = start * itemHeight;
      const rendered = (end - start + 1) * itemHeight;
      return {
        startIdx: start,
        endIdx: end,
        padTop: top,
        padBottom: Math.max(0, totalHeight - top - rendered),
      };
    }

    let lo = 0;
    let hi = count - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (offsets[mid + 1] <= scrollTop) lo = mid + 1;
      else hi = mid;
    }
    const start = Math.max(0, lo - overscan);
    const bottomLimit = scrollTop + viewportH;
    let end = lo;
    while (end < count - 1 && offsets[end] < bottomLimit) {
      end++;
    }
    end = Math.min(count - 1, end + overscan);
    const top = offsets[start];
    const bottom = offsets[end + 1];
    return {
      startIdx: start,
      endIdx: end,
      padTop: top,
      padBottom: Math.max(0, totalHeight - bottom),
    };
  }, [items.length, isFixed, itemHeight, offsets, totalHeight, scrollTop, viewportH, overscan]);

  if (!items.length) return empty;

  const visibleItems = [];
  for (let i = startIdx; i <= endIdx; i++) {
    const item = items[i];
    const key = getKey ? getKey(item, i) : i;
    const h = isFixed ? itemHeight : itemHeight(item, i);
    visibleItems.push(
      <div key={key} style={{ height: h, boxSizing: 'border-box' }}>
        {renderItem(item, i)}
      </div>
    );
  }

  return (
    <div ref={containerRef} className={className} style={style} onScroll={onScroll}>
      <div
        style={{
          paddingTop: padTop,
          paddingBottom: padBottom,
          minWidth: '100%',
          width: horizontal ? 'max-content' : '100%',
          boxSizing: 'border-box',
        }}
      >
        {visibleItems}
      </div>
    </div>
  );
}
