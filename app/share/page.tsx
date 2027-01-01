'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Check, Loader2 } from 'lucide-react';

// PWA share target (manifest share_target -> /share?title=&text=&url=).
// Saves the shared link to the link inbox and shows the result only;
// triage happens later in DIVE > Inbox > リンク. No judgement UI here.

function ShareInner() {
    const params = useSearchParams();
    const [message, setMessage] = useState('');
    const [failed, setFailed] = useState(false);
    const [importUrl, setImportUrl] = useState('');
    const sentRef = useRef(false);

    useEffect(() => {
        if (sentRef.current) return;
        sentRef.current = true;

        const title = params.get('title') || '';
        const text = params.get('text') || '';
        const url = params.get('url') || '';

        // Drop the query string so a reload cannot double-submit.
        window.history.replaceState(null, '', '/share');

        if (!title && !text && !url) {
            setMessage('中身がなかったよ');
            return;
        }

        // Playlist share: route to the import preview instead of
        // saving an unsupported row (phase 1.5).
        const shared = `${title} ${text} ${url}`;
        const playlistMatch =
            shared.match(/https?:\/\/open\.spotify\.com\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?playlist\/[A-Za-z0-9]+/) ||
            shared.match(/spotify:playlist:[A-Za-z0-9]+/);
        if (playlistMatch) {
            setImportUrl(playlistMatch[0]);
            setMessage('プレイリストだね。取り込みプレビューで確認して');
            return;
        }

        fetch('/api/link-inbox', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title, text, url, source: 'share' }),
        })
            .then(async (res) => {
                const data = await res.json().catch(() => ({}));
                if (res.status === 400) {
                    setMessage('中身がなかったよ');
                    return;
                }
                if (!res.ok) throw new Error(data.error || '保存に失敗しました');
                if (data.restored) setMessage('スルー済みから戻したよ');
                else if (data.duplicate) setMessage('既にあるよ');
                else if (data.auto_resolved) setMessage('保存したよ（自動確定）');
                else setMessage('保存したよ');
            })
            .catch((e) => {
                setFailed(true);
                setMessage(`保存できなかった: ${e.message || e}`);
            });
    }, [params]);

    return (
        <main className="min-h-screen bg-[#171310] text-white flex flex-col items-center justify-center gap-4 p-6">
            {message ? (
                <>
                    {!failed && <Check size={28} strokeWidth={1.5} className="text-emerald-300" />}
                    <p className="text-base font-bold text-center">{message}</p>
                </>
            ) : (
                <>
                    <Loader2 size={24} className="animate-spin text-white/60" />
                    <p className="text-sm text-white/60">保存中…</p>
                </>
            )}
            <div className="flex gap-2 mt-2">
                {importUrl && (
                    <Link
                        href={`/discover?tab=inbox&import=${encodeURIComponent(importUrl)}`}
                        className="px-3 py-1.5 rounded-full border border-emerald-200/25 bg-emerald-950/60 text-xs text-emerald-100/90 hover:bg-emerald-950/80 transition"
                    >
                        取り込みプレビューを開く
                    </Link>
                )}
                <Link
                    href="/discover?tab=inbox"
                    className="px-3 py-1.5 rounded-full border border-white/[0.12] bg-white/[0.04] text-xs text-white/70 hover:bg-white/[0.08] transition"
                >
                    Inboxを見る
                </Link>
                <Link
                    href="/"
                    className="px-3 py-1.5 rounded-full border border-white/[0.12] bg-white/[0.04] text-xs text-white/70 hover:bg-white/[0.08] transition"
                >
                    ホームへ
                </Link>
            </div>
        </main>
    );
}

export default function SharePage() {
    return (
        <Suspense fallback={null}>
            <ShareInner />
        </Suspense>
    );
}
