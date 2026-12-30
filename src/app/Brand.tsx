/** Requests fan out from one source to several services: the thing ArchLab models. The favicon in index.html is the same drawing. */
export function Brand() {
  return (
    <h1 className="brand">
      <svg viewBox="0 0 24 24" width={24} height={24} aria-hidden>
        <path d="M6 12h4M10 12c3 0 2-7 6-7M10 12h6M10 12c3 0 2 7 6 7" fill="none" stroke="currentColor" strokeWidth={1.6} />
        <circle cx={4.5} cy={12} r={2.6} className="brand-source" />
        <rect x={16} y={2.5} width={5.5} height={5} rx={1.2} />
        <rect x={16} y={9.5} width={5.5} height={5} rx={1.2} />
        <rect x={16} y={16.5} width={5.5} height={5} rx={1.2} />
      </svg>
      ArchLab
    </h1>
  );
}
