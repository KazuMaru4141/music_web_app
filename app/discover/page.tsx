'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, Cake, CalendarDays, Disc3, Fish, Inbox, ListChecks } from 'lucide-react';
import AnniversaryTab from '@/components/AnniversaryTab';
import InboxTab from '@/components/InboxTab';
import UpcomingTab from '@/components/UpcomingTab';
import ChecklistTab from '@/components/ChecklistTab';
import SurumeTab from '@/components/SurumeTab';
import LabelTab from '@/components/LabelTab';

// Discovery hub (/discover): one place for digging.
// Tabs: upcoming (release calendar) / inbox (watcher finds) /
// checklist (Friday judging) / anniversary (past-album digging).
// Stage 1: inbox + anniversary moved in as components; upcoming and
// checklist tabs land in later stages (checklist links out for now).

const TABS = [
    { key: 'upcoming', label: 'これから', icon: CalendarDays },
    { key: 'inbox', label: 'インボックス', icon: Inbox },
    { key: 'checklist', label: 'チェックリスト', icon: ListChecks },
    { key: 'anniversary', label: '周年', icon: Cake },
    { key: 'surume', label: 'スルメ', icon: Fish },
    { key: 'label', label: 'レーベル', icon: Disc3 },
] as const;

type TabKey = (typeof TABS)[number]['key'];

function DiscoverInner() {
    const params = useSearchParams();
    const initial = params.get('tab');
    const [tab, setTab] = useState<TabKey>(
        TABS.some((t) => t.key === initial) ? (initial as TabKey) : 'upcoming'
    );

    return (
        <main className="min-h-screen bg-[#171310] text-white p-2 md:p-8">
            <div className="flex items-center gap-2 mb-4">
                <Link
                    href="/"
                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-full border-2 border-[#f5efe6]/30 bg-white/5 text-xs font-bold hover:bg-white/10 transition"
                >
                    <ArrowLeft size={14} /> 戻る
                </Link>
                <h1 className="text-lg font-black">発掘</h1>
            </div>

            <div className="flex gap-1.5 mb-4 overflow-x-auto">
                {TABS.map(({ key, label, icon: Icon }) => (
                    <button
                        key={key}
                        onClick={() => setTab(key)}
                        className={`inline-flex shrink-0 items-center gap-1.5 px-3 py-1.5 rounded-full border-2 text-xs font-bold whitespace-nowrap transition ${
                            tab === key
                                ? 'bg-[#f5efe6] text-[#26221e] border-[#f5efe6]'
                                : 'border-[#f5efe6]/30 bg-white/5 hover:bg-white/10'
                        }`}
                    >
                        <Icon size={14} />
                        {label}
                    </button>
                ))}
            </div>

            {tab === 'upcoming' && <UpcomingTab />}
            {tab === 'inbox' && <InboxTab />}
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
