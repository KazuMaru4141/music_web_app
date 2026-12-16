'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import InboxTab from '@/components/InboxTab';

// Legacy route: the inbox now lives in the discovery hub (/discover),
// but this URL keeps working as a thin wrapper.
export default function NewReleasesPage() {
    return (
        <main className="min-h-screen bg-[#171310] text-[#f5efe6] p-4 min-[560px]:p-6">
            <Link href="/" className="inline-flex items-center gap-1 text-sm text-gray-400 hover:text-gray-200 transition mb-4">
                <ArrowLeft size={14} />
                <span>NowPlaying に戻る</span>
            </Link>
            <InboxTab />
        </main>
    );
}
