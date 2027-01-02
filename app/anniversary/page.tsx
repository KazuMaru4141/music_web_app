'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import AnniversaryTab from '@/components/AnniversaryTab';

// Legacy route: anniversary digging now lives in the discovery hub
// (/discover), but this URL keeps working as a thin wrapper.
export default function AnniversaryPage() {
    return (
        <main className="min-h-screen bg-[var(--md-bg)] text-[var(--md-text)] p-2 md:p-8">
            <div className="flex items-center gap-2 mb-4">
                <Link
                    href="/"
                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-full border-2 border-[var(--md-border)] bg-[var(--md-surface)] text-xs font-bold hover:bg-[var(--md-surface)] transition"
                >
                    <ArrowLeft size={14} /> 戻る
                </Link>
                <h1 className="text-lg font-black">周年枠</h1>
            </div>
            <AnniversaryTab />
        </main>
    );
}
