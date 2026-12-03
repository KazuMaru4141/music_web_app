import Link from 'next/link';
import { Inbox } from 'lucide-react';
import NowPlaying from '@/components/NowPlaying';

export default function Home() {

  return (
    <main className="min-h-screen bg-[#171310] text-white p-3 md:p-8">
      <nav className="flex justify-end mb-2">
        <Link
          href="/new-releases"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border-2 border-[#f5efe6]/30 bg-white/5 text-sm font-bold text-[#f5efe6] hover:bg-white/10 transition"
          title="新譜インボックス"
        >
          <Inbox size={16} />
          <span>新譜</span>
        </Link>
      </nav>
      <section>
        <NowPlaying />
      </section>
    </main>
  );
}