'use client';

import { useCallback, useEffect, useState } from 'react';
import Chip from '@/components/Chip';
import InboxTab from '@/components/InboxTab';
import LinkInboxTab from '@/components/LinkInboxTab';

// DIVE > Inbox segment switch: 新譜 (watcher finds, existing InboxTab)
// / リンク (shared links, LinkInboxTab). The pending link count sits
// next to the リンク segment only (not on the bottom tab bar).

export default function InboxSegment() {
    const [segment, setSegment] = useState<'releases' | 'links'>('releases');
    const [pendingCount, setPendingCount] = useState<number | null>(null);

    useEffect(() => {
        let cancelled = false;
        fetch('/api/link-inbox?status=pending')
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (!cancelled && data) setPendingCount(data.total ?? null);
            })
            .catch(() => {});
        return () => { cancelled = true; };
    }, []);

    const onPendingCountChange = useCallback((count: number) => {
        setPendingCount(count);
    }, []);

    return (
        <div>
            <div className="max-w-3xl mx-auto flex items-center gap-2 mb-2">
                <Chip active={segment === 'releases'} onClick={() => setSegment('releases')}>
                    新譜
                </Chip>
                <Chip active={segment === 'links'} onClick={() => setSegment('links')}>
                    リンク
                    {pendingCount !== null && pendingCount > 0 && (
                        <span className="ml-1 tabular-nums text-white/50">{pendingCount}</span>
                    )}
                </Chip>
            </div>
            {segment === 'releases' ? (
                <InboxTab />
            ) : (
                <LinkInboxTab onPendingCountChange={onPendingCountChange} />
            )}
        </div>
    );
}
