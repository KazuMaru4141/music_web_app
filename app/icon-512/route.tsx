import { ImageResponse } from 'next/og';

const BARS = [
    { h: 12, c: '#f5b942' }, { h: 28, c: '#f5b942' }, { h: 44, c: '#f5b942' },
    { h: 24, c: '#f0f0f0' }, { h: 8, c: '#969696' },
];

export function GET() {
    const s = 512 / 64 * 0.78;
    return new ImageResponse(
        (
            <div style={{ width: '100%', height: '100%', background: '#111111', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 * s }}>
                {BARS.map((b, i) => (
                    <div key={i} style={{ width: 6 * s, height: b.h * s, borderRadius: 3 * s, background: b.c }} />
                ))}
            </div>
        ),
        { width: 512, height: 512 },
    );
}
