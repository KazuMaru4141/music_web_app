import Link from 'next/link';
import { Trophy, ArrowLeft } from 'lucide-react';

// Placeholder for the annual-best candidates page.
// The list itself (year selector / 60+ albums / score order) comes later.
export default function BestPage() {
    return (
        <main className="min-h-screen bg-[#171310] text-[#f5efe6] p-6"
            style={{ fontFamily: "'M PLUS Rounded 1c', 'Hiragino Maru Gothic ProN', sans-serif" }}>
            <div className="max-w-3xl mx-auto">
                <Link href="/" className="inline-flex items-center gap-1 text-sm text-gray-400 hover:text-gray-200 transition">
                    <ArrowLeft size={14} />
                    <span>NowPlaying に戻る</span>
                </Link>
                <h1 className="mt-6 flex items-center gap-2 text-2xl font-bold">
                    <Trophy size={22} />
                    年間ベスト候補
                </h1>
                <p className="mt-3 text-sm text-gray-400">
                    準備中です。ここに年セレクタと、スコア60点以上のアルバムをスコア順に並べた一覧が入ります。
                </p>
            </div>
        </main>
    );
}
