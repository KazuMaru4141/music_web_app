'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import AnniversaryTab from '@/components/AnniversaryTab';

// Legacy route: anniversary digging now lives in the discovery hub
// (/discover), but this URL keeps working as a thin wrapper.
export default function AnniversaryPage() {
    return (
        <main className="min-h-screen bg-[#171310] text-white p-2 md:p-8">
            <div className="flex items-center gap-2 mb-4">
                <Link
                    href="/"
                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-full border-2 border-[#f5efe6]/30 bg-white/5 text-xs font-bold hover:bg-white/10 transition"
                >
                    <ArrowLeft size={14} /> 戻る
                </Link>
                <h1 className="text-lg font-black">周年枠</h1>
            </div>
            <AnniversaryTab />
        </main>
    );
}
