'use client';

import { useEffect, useState } from 'react';

// Matte Deck BLK / WHT toggle. Persists to localStorage 'dd-theme';
// app/layout.tsx applies it before paint to avoid FOUC.
export default function ThemeToggle() {
    const [theme, setTheme] = useState<'dark' | 'light'>('dark');

    useEffect(() => {
        const cur = document.documentElement.dataset.theme;
        if (cur === 'light' || cur === 'dark') setTheme(cur);
    }, []);

    const apply = (t: 'dark' | 'light') => {
        setTheme(t);
        document.documentElement.dataset.theme = t;
        try { localStorage.setItem('dd-theme', t); } catch { /* private mode */ }
    };

    const seg = (t: 'dark' | 'light', label: string) => (
        <button
            type="button"
            onClick={() => apply(t)}
            aria-pressed={theme === t}
            className={`px-2 py-1 text-[10px] tracking-[0.08em] transition ${
                theme === t
                    ? 'bg-[var(--md-surface-strong)] text-[var(--md-text)]'
                    : 'text-[var(--md-text-sub)] hover:text-[var(--md-text)]'
            }`}
        >
            {label}
        </button>
    );

    return (
        <span
            className="inline-flex shrink-0 items-center overflow-hidden rounded-[8px] border border-[var(--md-border)] bg-[var(--md-surface)]"
            role="group"
            aria-label="テーマ切替 BLK / WHT"
        >
            {seg('dark', 'BLK')}
            {seg('light', 'WHT')}
        </span>
    );
}
