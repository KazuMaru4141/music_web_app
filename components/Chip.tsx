'use client';

import { forwardRef, type ButtonHTMLAttributes } from 'react';

// Shared filter/selection chip (docs/specs/design-system.md).
// Extracted 2026-12-31 from copy-pasted class strings in
// UpcomingTab / ReportTab / LabelTab / awards. Classes are identical
// to the previous inline versions; appearance must not change here.
//
// - size 'fixed' (default): h-7 pill used by tab/period selectors.
// - size 'auto': py-1 pill used by LabelTab toggles.
// - tone 'soft': inactive text is white/55 instead of white/50
//   (awards formula toggle, LabelTab toggles).
// - tone 'outline': inactive border is white/12 (UpcomingTab toggle).
type ChipProps = ButtonHTMLAttributes<HTMLButtonElement> & {
    active?: boolean;
    size?: 'fixed' | 'auto';
    tone?: 'default' | 'soft' | 'outline';
};

const Chip = forwardRef<HTMLButtonElement, ChipProps>(function Chip(
    { active = false, size = 'fixed', tone = 'default', className = '', type = 'button', ...props },
    ref,
) {
    const base = size === 'fixed'
        ? 'h-7 shrink-0 rounded-full border px-2.5 text-[11px] whitespace-nowrap transition'
        : 'rounded-full border px-2.5 py-1 text-[11px] transition';
    const state = active
        ? 'border-[color-mix(in_srgb,var(--md-led)_65%,var(--md-border))] bg-[color-mix(in_srgb,var(--md-led)_5%,var(--md-surface))] text-[var(--md-text)]'
        : `${tone === 'outline' ? 'border-[var(--md-border)]' : 'border-[var(--md-border)]'} bg-[var(--md-surface)] ${tone === 'soft' ? 'text-[var(--md-text-sub)]' : 'text-[var(--md-text-sub)]'} hover:text-[var(--md-text)]`;
    return <button ref={ref} type={type} className={`${base} ${state}${className ? ` ${className}` : ''}`} {...props} />;
});

export default Chip;
