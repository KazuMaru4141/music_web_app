'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, CalendarClock, Disc3, Hourglass, Inbox, ListChecks, TrendingUp } from 'lucide-react';
import AnniversaryTab from '@/components/AnniversaryTab';
import InboxSegment from '@/components/InboxSegment';
import UpcomingTab from '@/components/UpcomingTab';
import ChecklistTab from '@/components/ChecklistTab';
import SurumeTab from '@/components/SurumeTab';
import LabelTab from '@/components/LabelTab';
import ThemeToggle from '@/components/ThemeToggle';

// Discovery hub (/discover): one place for digging.
// Tabs: upcoming (release calendar) / inbox (watcher finds) /
// checklist (Friday judging) / anniversary (past-album digging).
// Stage 1: inbox + anniversary moved in as components; upcoming and
// checklist tabs land in later stages (checklist links out for now).

const TABS = [
    { key: 'upcoming', label: 'Drops', icon: CalendarClock },
    { key: 'inbox', label: 'Inbox', icon: Inbox },
    { key: 'checklist', label: 'Check', icon: ListChecks },
    { key: 'anniversary', label: 'Anniv', icon: Hourglass },
    { key: 'surume', label: 'Grower', icon: TrendingUp },
    { key: 'label', label: 'Label', icon: Disc3 },
] as const;

type TabKey = (typeof TABS)[number]['key'];

function DiscoverInner() {
    const params = useSearchParams();
    const initial = params.get('tab');
    const [tab, setTab] = useState<TabKey>(
        TABS.some((t) => t.key === initial) ? (initial as TabKey) : 'upcoming'
    );

    return (
        <main className="min-h-screen bg-[var(--md-bg)] text-[var(--md-text)] p-2 md:p-8">
            <div className="flex items-center gap-2 mb-4">
                <Link
                    href="/"
                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] text-xs text-[var(--md-text)] hover:bg-[var(--md-surface-strong)] transition"
                >
                    <ArrowLeft size={14} strokeWidth={1.5} /> Back
                </Link>
                <h1 className="text-lg font-black tracking-[0.08em]">DIVE</h1>
                <span className="flex-1" />
                <ThemeToggle />
            </div>

            <div className="grid grid-cols-6 mb-4 border-b border-[var(--md-border)]">
                {TABS.map(({ key, label, icon: Icon }) => (
                    <button
                        key={key}
                        onClick={() => setTab(key)}
                        className={`relative flex min-h-[48px] flex-col items-center justify-center gap-1 py-2 text-[11px] tracking-[0.02em] whitespace-nowrap transition min-[640px]:flex-row min-[640px]:gap-1.5 ${
                            tab === key ? 'text-[var(--md-text)]' : 'text-[var(--md-text-sub)] hover:text-[var(--md-text)]'
                        }`}
                    >
                        <Icon size={18} strokeWidth={1.5} />
                        {label}
                        {tab === key && <span className="absolute inset-x-2 bottom-0 h-[2px] bg-[var(--md-text)]" />}
                    </button>
                ))}
            </div>

            {tab === 'upcoming' && <UpcomingTab />}
            {tab === 'inbox' && <InboxSegment />}
            {tab === 'checklist' && <ChecklistTab embedded />}
            {tab === 'anniversary' && <AnniversaryTab />}
            {tab === 'surume' && <SurumeTab />}
            {tab === 'label' && <LabelTab />}
        </main>
    );
}

export default function DiscoverPage() {
    return (
        <Suspense fallback={null}>
            <DiscoverInner />
        </Suspense>
    );
}
