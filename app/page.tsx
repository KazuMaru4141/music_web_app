import Link from 'next/link';
import { Compass, Trophy, Award, Library, Disc3 } from 'lucide-react';
import NowPlaying from '@/components/NowPlaying';
import SidePanels from '@/components/SidePanels';
import { BrandLogo, BrandIcon } from '@/components/Brand';

const NAV_PILL_CLASS =
  'inline-flex shrink-0 items-center gap-1 px-2 py-1.5 rounded-full border-2 border-[#f5efe6]/30 bg-white/5 text-xs font-bold whitespace-nowrap text-[#f5efe6] hover:bg-white/10 transition [&_svg]:h-3.5 [&_svg]:w-3.5 md:gap-1.5 md:px-3 md:text-sm md:[&_svg]:h-4 md:[&_svg]:w-4';

export default function Home() {

  return (
    <main className="home-root min-h-screen bg-[#171310] text-white p-2 md:p-8">
      <nav className="home-nav flex flex-nowrap items-center justify-between gap-1.5 mb-2 overflow-x-auto md:gap-2">
        <span className="home-brand-logo hidden md:inline-flex shrink-0 mr-auto"><BrandLogo height={26} /></span>
        <span className="home-brand-icon hidden shrink-0"><BrandIcon size={22} /></span>
        <div id="np-stats-slot" className="home-stats-slot" />
        <Link href="/discover" className={NAV_PILL_CLASS} title="発掘（これから／インボックス／チェックリスト／周年）">
          <Compass size={16} />
          <span className="hidden md:inline">発掘</span>
        </Link>
        <Link href="/best" className={NAV_PILL_CLASS} title="年間ベスト候補">
          <Trophy size={16} />
          <span className="hidden md:inline">ベスト</span>
        </Link>
        <Link href="/awards" className={NAV_PILL_CLASS} title="ベストアーティスト賞">
          <Award size={16} />
          <span className="hidden md:inline">アワード</span>
        </Link>
        <Link href="/ipod" className={NAV_PILL_CLASS} title="iPod風画面">
          <Disc3 size={16} />
          <span className="hidden md:inline">iPod</span>
        </Link>
        <Link href="/library" className={NAV_PILL_CLASS} title="Library / レポート">
          <Library size={16} />
          <span className="hidden md:inline">レポート</span>
        </Link>
      </nav>
      <section className="home-section flex items-start gap-3">
        <div className="home-np min-w-0 flex-1 xl:max-w-3xl"><NowPlaying /></div>
        <SidePanels />
      </section>
    </main>
  );
}
