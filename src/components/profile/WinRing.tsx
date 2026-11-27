interface Props {
  wins: number;
  losses: number;
  size?: number;
}

/** Circular win-rate ring with the W / L record underneath the percentage. */
export default function WinRing({ wins, losses, size = 132 }: Props) {
  const total = wins + losses;
  const rate = total ? wins / total : 0;
  const r = size / 2 - 9;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative" style={{ width: size, height: size }} role="img" aria-label={`Win rate ${Math.round(rate * 100)}%, ${wins} wins ${losses} losses`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(148,163,184,0.18)" strokeWidth={9} />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#38BDF8" strokeWidth={9} strokeLinecap="round"
          strokeDasharray={`${c * rate} ${c}`} style={{ filter: 'drop-shadow(0 0 6px rgba(56,189,248,0.55))' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="num font-display text-[26px] font-extrabold leading-none text-ink">{Math.round(rate * 100)}%</span>
        <span className="num mt-1 text-[12px] text-ink-muted">
          <span className="text-status-success-text">{wins}W</span> / <span className="text-status-danger-text">{losses}L</span>
        </span>
      </div>
    </div>
  );
}
