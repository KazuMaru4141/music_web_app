// DeepDive brand marks. Matte Deck: LED green bars + achromatic text (theme-aware).
const BARS: { h: number; c: string }[] = [
    { h: 12, c: 'var(--md-led)' },
    { h: 28, c: 'var(--md-led)' },
    { h: 44, c: 'var(--md-led)' },
    { h: 24, c: 'var(--md-text)' },
    { h: 8, c: 'var(--md-text-sub)' },
];

export function BrandIcon({ size = 32 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 64 64" aria-label="DeepDive">
            <rect width="64" height="64" rx="14" fill="var(--md-surface)" />
            {BARS.map((b, i) => (
                <rect key={i} x={10 + i * 10} y={32 - b.h / 2} width="6" height={b.h} rx="3" fill={b.c} />
            ))}
        </svg>
    );
}

export function BrandLogo({ height = 28 }: { height?: number }) {
    const w = height * (46 / 44);
    return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: height * 0.32 }}>
            <svg width={w} height={height} viewBox="0 0 46 44" aria-hidden="true">
                {BARS.map((b, i) => (
                    <rect key={i} x={i * 10} y={22 - b.h / 2} width="6" height={b.h} rx="3" fill={b.c} />
                ))}
            </svg>
            <span style={{ fontWeight: 800, letterSpacing: '-0.02em', fontSize: height * 0.86, lineHeight: 1, color: 'var(--md-text)' }}>
                Deep<span style={{ color: 'var(--md-led)' }}>Dive</span>
            </span>
        </span>
    );
}
