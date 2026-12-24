export default function Logo({ className = '' }) {
  return (
    <svg className={className} viewBox="0 0 100 100" fill="none" aria-hidden="true">
      <circle cx="17" cy="52" r="15" fill="currentColor" />
      <circle cx="50" cy="18" r="17" fill="currentColor" />
      <circle cx="50" cy="79" r="17" fill="currentColor" />
      <circle cx="17" cy="52" r="9" fill="var(--bg-base)" />
      <path
        d="M31.6562 51.6367L49.6562 51.6367L49.6563 34.6367"
        stroke="currentColor"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="83" cy="52" r="9" fill="currentColor" />
      <path
        d="M66.6328 78.6602L83.6365 78.6567L83.6321 60.6609"
        stroke="currentColor"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M35.0013 79.0009L16.5498 79.2844L16.7613 65.3209"
        stroke="currentColor"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

