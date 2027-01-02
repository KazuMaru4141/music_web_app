'use client';

import { useCallback, useEffect, useState } from 'react';
import Chip from '@/components/Chip';
import InboxTab from '@/components/InboxTab';
import LinkInboxTab from '@/components/LinkInboxTab';

// DIVE > Inbox. Phase 1 of inbox unification: the unified list
// (LinkInboxTab, all origins with filter chips) is the main view;
// the old 新譜 segment (new_releases watcher finds) coexists until
// phase 4 retires it. The unified pending count sits next to the
// Inbox segment only (not on the bottom tab bar).

export default function InboxSegment() {
    const [segment, setSegment] = useState<'releases' | 'links'>('links');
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
                <Chip active={segment === 'links'} onClick={() => setSegment('links')}>
                    Inbox
                    {pendingCount !== null && pendingCount > 0 && (
                        <span className="ml-1 tabular-nums text-[var(--md-text-sub)]">{pendingCount}</span>
                    )}
                </Chip>
                <Chip active={segment === 'releases'} onClick={() => setSegment('releases')}>
                    新譜（旧）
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
