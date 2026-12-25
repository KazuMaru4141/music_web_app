import { ImageResponse } from 'next/og';

export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

const BARS = [
    { h: 12, c: '#f5b942' }, { h: 28, c: '#f5b942' }, { h: 44, c: '#f5b942' },
    { h: 24, c: '#f0f0f0' }, { h: 8, c: '#969696' },
];

export default function OgImage() {
    const s = 2.2;
    return new ImageResponse(
        (
            <div style={{ width: '100%', height: '100%', background: '#111111', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 40 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 * s }}>
                    {BARS.map((b, i) => (
                        <div key={i} style={{ width: 6 * s, height: b.h * s, borderRadius: 3 * s, background: b.c }} />
                    ))}
                </div>
                <div style={{ display: 'flex', fontSize: 110, fontWeight: 800, letterSpacing: -2 }}>
                    <span style={{ color: '#f0f0f0' }}>Deep</span>
                    <span style={{ color: '#f5b942' }}>Dive</span>
                </div>
            </div>
        ),
        size,
    );
}
