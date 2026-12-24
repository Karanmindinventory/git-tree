export function Icon({ name, size = 14, className = '' }) {
  const props = {
    width: size,
    height: size,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    shapeRendering: 'geometricPrecision',
    className: `ui-icon ${className}`.trim(),
    'aria-hidden': 'true',
  };

  switch (name) {
    case 'commit':
      return (
        <svg {...props}>
          <circle cx="8" cy="8" r="2.75" />
          <line x1="1.5" y1="8" x2="5.25" y2="8" />
          <line x1="10.75" y1="8" x2="14.5" y2="8" />
        </svg>
      );
    case 'branch':
      return (
        <svg {...props}>
          <circle cx="4.5" cy="3.5" r="1.75" />
          <circle cx="4.5" cy="12.5" r="1.75" />
          <circle cx="11.5" cy="5.5" r="1.75" />
          <line x1="4.5" y1="5.25" x2="4.5" y2="10.75" />
          <path d="M11.5 7.25C11.5 9.75 9 10.5 4.5 10.75" />
        </svg>
      );
    case 'merge':
      return (
        <svg {...props}>
          <circle cx="4.5" cy="3.5" r="1.75" />
          <circle cx="4.5" cy="12.5" r="1.75" />
          <circle cx="11.5" cy="11.5" r="1.75" />
          <line x1="4.5" y1="5.25" x2="4.5" y2="10.75" />
          <path d="M4.5 5.5C4.5 8.5 7 9.75 9.75 11" />
        </svg>
      );
    case 'tag':
      return (
        <svg {...props}>
          <path d="M2 2.5h5.2L14 9.3a1 1 0 0 1 0 1.4l-3.3 3.3a1 1 0 0 1-1.4 0L2.5 7.2V2.5z" />
          <circle cx="5.25" cy="5.25" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'globe':
      return (
        <svg {...props}>
          <circle cx="8" cy="8" r="6" />
          <line x1="2" y1="8" x2="14" y2="8" />
          <ellipse cx="8" cy="8" rx="2.75" ry="6" />
        </svg>
      );
    case 'users':
      return (
        <svg {...props}>
          <circle cx="6" cy="5" r="2.25" />
          <path d="M1.75 13.5c0-2.2 1.9-3.75 4.25-3.75s4.25 1.55 4.25 3.75" />
          <circle cx="11.5" cy="5.5" r="1.75" />
          <path d="M11.5 9.75c1.65 0 2.75 1.15 2.75 3" />
        </svg>
      );
    case 'calendar':
      return (
        <svg {...props}>
          <rect x="2" y="3" width="12" height="11" rx="2" />
          <line x1="5" y1="1.5" x2="5" y2="4" />
          <line x1="11" y1="1.5" x2="11" y2="4" />
          <line x1="2" y1="6.5" x2="14" y2="6.5" />
        </svg>
      );
    case 'chart':
      return (
        <svg {...props}>
          <path d="M2 2v12h12" />
          <line x1="5.5" y1="11" x2="5.5" y2="7.5" strokeWidth="2" />
          <line x1="8.75" y1="11" x2="8.75" y2="4.5" strokeWidth="2" />
          <line x1="12" y1="11" x2="12" y2="6.5" strokeWidth="2" />
        </svg>
      );
    case 'flow':
      return (
        <svg {...props}>
          <circle cx="3" cy="4" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="3" cy="12" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="13" cy="8" r="1.75" fill="currentColor" stroke="none" />
          <path d="M4.2 4C7.5 4 8 8 11.5 8" />
          <path d="M4.2 12C7.5 12 8 8 11.5 8" />
        </svg>
      );
    case 'plus':
      return (
        <svg {...props}>
          <circle cx="8" cy="8" r="6" />
          <line x1="8" y1="5.25" x2="8" y2="10.75" />
          <line x1="5.25" y1="8" x2="10.75" y2="8" />
        </svg>
      );
    case 'minus':
      return (
        <svg {...props}>
          <circle cx="8" cy="8" r="6" />
          <line x1="5.25" y1="8" x2="10.75" y2="8" />
        </svg>
      );
    case 'file':
      return (
        <svg {...props}>
          <path d="M3.5 2h6l3.5 3.5V14H3.5V2z" />
          <path d="M9.5 2v3.5H13" />
        </svg>
      );
    case 'message':
      return (
        <svg {...props}>
          <path d="M2.5 3h11v7.5h-6l-3 2.5v-2.5h-2V3z" />
        </svg>
      );
    case 'copy':
      return (
        <svg {...props}>
          <rect x="5.5" y="5.5" width="8.5" height="8.5" rx="1.5" />
          <path d="M3.5 10.5H3A1.5 1.5 0 0 1 1.5 9V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v.5" />
        </svg>
      );
    case 'terminal':
      return (
        <svg {...props}>
          <polyline points="2.5 4.5 6.5 8 2.5 11.5" />
          <line x1="8" y1="12" x2="13.5" y2="12" />
        </svg>
      );
    case 'compare':
      return (
        <svg {...props}>
          <polyline points="10.5 2.5 13.5 2.5 13.5 5.5" />
          <line x1="3" y1="13" x2="13.5" y2="2.5" />
          <polyline points="13.5 10.5 13.5 13.5 10.5 13.5" />
          <line x1="9.5" y1="9.5" x2="13.5" y2="13.5" />
          <line x1="3" y1="3" x2="6.5" y2="6.5" />
        </svg>
      );
    case 'download':
      return (
        <svg {...props}>
          <path d="M2.5 10.5v2.5a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2.5" />
          <polyline points="5 7.5 8 10.5 11 7.5" />
          <line x1="8" y1="2" x2="8" y2="10.5" />
        </svg>
      );
    case 'target':
      return (
        <svg {...props}>
          <circle cx="8" cy="8" r="5.75" />
          <circle cx="8" cy="8" r="2" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'layers':
      return (
        <svg {...props}>
          <polygon points="8 2 2 5.25 8 8.5 14 5.25 8 2" />
          <polyline points="2 8.25 8 11.5 14 8.25" />
          <polyline points="2 11.25 8 14.5 14 11.25" />
        </svg>
      );
    case 'fit':
      return (
        <svg {...props}>
          <polyline points="10 2.5 13.5 2.5 13.5 6" />
          <polyline points="6 13.5 2.5 13.5 2.5 10" />
          <line x1="13.5" y1="2.5" x2="9.5" y2="6.5" />
          <line x1="2.5" y1="13.5" x2="6.5" y2="9.5" />
        </svg>
      );
    case 'spark':
      return (
        <svg {...props}>
          <polygon points="9 1.5 3 9 8 9 7 14.5 13 7 8 7 9 1.5" />
        </svg>
      );
    case 'search':
      return (
        <svg {...props}>
          <circle cx="7" cy="7" r="4.75" />
          <line x1="10.5" y1="10.5" x2="14" y2="14" />
        </svg>
      );
    case 'expand':
      return (
        <svg {...props}>
          <polyline points="10 2 14 2 14 6" />
          <polyline points="6 14 2 14 2 10" />
          <line x1="14" y1="2" x2="9.5" y2="6.5" />
          <line x1="2" y1="14" x2="6.5" y2="9.5" />
        </svg>
      );
    case 'collapse':
      return (
        <svg {...props}>
          <polyline points="9.5 2.5 9.5 6.5 13.5 6.5" />
          <line x1="14" y1="2" x2="9.5" y2="6.5" />
          <polyline points="2.5 9.5 6.5 9.5 6.5 13.5" />
          <line x1="2" y1="14" x2="6.5" y2="9.5" />
        </svg>
      );
    case 'cherry':
      return (
        <svg {...props}>
          <path d="M8 2c-.5 2.5-2 5-3.2 7" />
          <path d="M8 2c.5 2.5 2 5 3.2 7" />
          <path d="M8 2c1.5-.4 2.8.1 3.5 1.1" />
          <circle cx="4.5" cy="11.5" r="2.5" />
          <circle cx="11.5" cy="11.5" r="2.5" />
        </svg>
      );
    case 'diff':
      return (
        <svg {...props}>
          <rect x="2.5" y="2" width="11" height="12" rx="2" />
          <line x1="8" y1="4.5" x2="8" y2="8.5" />
          <line x1="6" y1="6.5" x2="10" y2="6.5" />
          <line x1="6" y1="11" x2="10" y2="11" />
        </svg>
      );
    case 'close':
      return (
        <svg {...props}>
          <line x1="3.5" y1="3.5" x2="12.5" y2="12.5" />
          <line x1="12.5" y1="3.5" x2="3.5" y2="12.5" />
        </svg>
      );
    case 'check':
      return (
        <svg {...props}>
          <polyline points="2.5 8.5 6.2 12 13.5 4.5" />
        </svg>
      );
    default:
      return null;
  }
}
