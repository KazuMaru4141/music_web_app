import { ImageResponse } from 'next/og';

export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

const BARS = [
    { h: 12, c: '#f5b942' }, { h: 28, c: '#f5b942' }, { h: 44, c: '#f5b942' },
    { h: 24, c: '#f0f0f0' }, { h: 8, c: '#969696' },
];

export default function AppleIcon() {
    const s = 180 / 64 * 0.78;
    return new ImageResponse(
        (
            <div style={{ width: '100%', height: '100%', background: '#111111', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 * s }}>
                {BARS.map((b, i) => (
                    <div key={i} style={{ width: 6 * s, height: b.h * s, borderRadius: 3 * s, background: b.c }} />
                ))}
            </div>
        ),
        size,
    );
}
