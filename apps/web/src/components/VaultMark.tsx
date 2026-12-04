/** The logo: a vault dial whose bolts turn when the header link is hovered. */
export function VaultMark({ size = 30 }: { size?: number }) {
  return (
    <span className="relative grid place-items-center rounded-full bg-signal text-on-signal shadow-[0_6px_18px_-8px_var(--signal)]" style={{ width: size, height: size }}>
      <svg width={size - 8} height={size - 8} viewBox="0 0 24 24" aria-hidden className="transition-transform duration-700 ease-out group-hover:rotate-[135deg]">
        <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
        {Array.from({ length: 8 }, (_, i) => {
          const a = (i * Math.PI) / 4;
          return <circle key={i} cx={12 + Math.cos(a) * 7.2} cy={12 + Math.sin(a) * 7.2} r="1" fill="currentColor" />;
        })}
        <path d="M12 7.8v2.4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    </span>
  );
}
