import Link from 'next/link';
import { Inbox, Trophy, Library, ListChecks } from 'lucide-react';
import NowPlaying from '@/components/NowPlaying';

const NAV_PILL_CLASS =
  'inline-flex shrink-0 items-center gap-1.5 px-3 py-1.5 rounded-full border-2 border-[#f5efe6]/30 bg-white/5 text-sm font-bold whitespace-nowrap text-[#f5efe6] hover:bg-white/10 transition';

export default function Home() {

  return (
    <main className="min-h-screen bg-[#171310] text-white p-3 md:p-8">
      <nav className="flex flex-nowrap justify-end gap-2 mb-2 overflow-x-auto">
        <Link href="/new-releases" className={NAV_PILL_CLASS} title="新譜インボックス">
          <Inbox size={16} />
          <span>新譜</span>
        </Link>
        <Link href="/best" className={NAV_PILL_CLASS} title="年間ベスト候補">
          <Trophy size={16} />
          <span>ベスト</span>
        </Link>
        <Link href="/library" className={NAV_PILL_CLASS} title="Library / レポート">
          <Library size={16} />
          <span>レポート</span>
        </Link>
        <Link href="/checklist" className={NAV_PILL_CLASS} title="金曜新譜チェックリスト">
          <ListChecks size={16} />
          <span>チェックリスト</span>
        </Link>
      </nav>
      <section>
        <NowPlaying />
      </section>
    </main>
  );
}