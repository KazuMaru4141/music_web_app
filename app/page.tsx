import Link from 'next/link';
import { Inbox, Trophy, Award, Library, ListChecks, Cake } from 'lucide-react';
import NowPlaying from '@/components/NowPlaying';

const NAV_PILL_CLASS =
  'inline-flex shrink-0 items-center gap-1 px-2 py-1.5 rounded-full border-2 border-[#f5efe6]/30 bg-white/5 text-xs font-bold whitespace-nowrap text-[#f5efe6] hover:bg-white/10 transition [&_svg]:h-3.5 [&_svg]:w-3.5 md:gap-1.5 md:px-3 md:text-sm md:[&_svg]:h-4 md:[&_svg]:w-4';

export default function Home() {

  return (
    <main className="min-h-screen bg-[#171310] text-white p-2 md:p-8">
      <nav className="flex flex-nowrap justify-between gap-1.5 mb-2 overflow-x-auto md:justify-end md:gap-2">
        <Link href="/new-releases" className={NAV_PILL_CLASS} title="新譜インボックス">
          <Inbox size={16} />
          <span className="hidden md:inline">新譜</span>
        </Link>
        <Link href="/best" className={NAV_PILL_CLASS} title="年間ベスト候補">
          <Trophy size={16} />
          <span className="hidden md:inline">ベスト</span>
        </Link>
        <Link href="/awards" className={NAV_PILL_CLASS} title="ベストアーティスト賞">
          <Award size={16} />
          <span className="hidden md:inline">アワード</span>
        </Link>
        <Link href="/anniversary" className={NAV_PILL_CLASS} title="周年枠（2007 / 2017）">
          <Cake size={16} />
          <span className="hidden md:inline">周年</span>
        </Link>
        <Link href="/library" className={NAV_PILL_CLASS} title="Library / レポート">
          <Library size={16} />
          <span className="hidden md:inline">レポート</span>
        </Link>
        <Link href="/checklist" className={NAV_PILL_CLASS} title="金曜新譜チェックリスト">
          <ListChecks size={16} />
          <span className="hidden md:inline">チェックリスト</span>
        </Link>
      </nav>
      <section>
        <NowPlaying />
      </section>
    </main>
  );
}
