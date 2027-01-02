import Link from 'next/link';
import { Anchor, Trophy, Crown, BarChart3, Disc3 } from 'lucide-react';
import NowPlaying from '@/components/NowPlaying';
import SidePanels from '@/components/SidePanels';
import { BrandLogo, BrandIcon } from '@/components/Brand';
import SimilarDigButton from '@/components/SimilarDigButton';
import QueueSheet from '@/components/QueueSheet';
import ThemeToggle from '@/components/ThemeToggle';

const NAV_ITEM_CLASS =
  'group flex min-h-[40px] md:min-h-[44px] flex-col items-center justify-center gap-0.5 transition hover:bg-[var(--md-surface)] active:bg-[var(--md-surface-strong)]';
const NAV_ICON_CLASS = 'text-[var(--md-text-sub)] transition group-hover:text-[var(--md-text)]';
const NAV_LABEL_CLASS =
  'text-[10px] tracking-[0.06em] whitespace-nowrap text-[var(--md-text-sub)] transition group-hover:text-[var(--md-text)]';

export default function Home() {

  return (
    <main className="home-root min-h-[100dvh] bg-[var(--md-bg)] text-[var(--md-text)] p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:p-8">
      {/* Brand row: md+ and phone-landscape only (landscape CSS re-shows
          .home-nav for the stats slot); phone portrait starts at the tabs. */}
      <div className="home-nav hidden md:flex flex-nowrap items-center gap-1.5 md:gap-2">
        <span className="home-brand-logo hidden md:inline-flex shrink-0 mr-auto"><BrandLogo height={26} /></span>
        <span className="home-brand-icon hidden shrink-0"><BrandIcon size={22} /></span>
        <div id="np-stats-slot" className="home-stats-slot" />
      </div>
      <nav className="grid grid-cols-4 border-b border-[var(--md-border)] mb-1 md:mb-2 xl:max-w-3xl">
        <Link href="/discover" className={NAV_ITEM_CLASS} title="発掘（これから／インボックス／チェックリスト／周年）" aria-label="DIVE">
          <Anchor size={18} strokeWidth={1.5} className={NAV_ICON_CLASS} />
          <span className={NAV_LABEL_CLASS}>DIVE</span>
        </Link>
        <Link href="/best" className={NAV_ITEM_CLASS} title="年間ベスト候補" aria-label="AOTY">
          <Trophy size={18} strokeWidth={1.5} className={NAV_ICON_CLASS} />
          <span className={NAV_LABEL_CLASS}>AOTY</span>
        </Link>
        <Link href="/awards" className={NAV_ITEM_CLASS} title="ベストアーティスト賞" aria-label="GOAT">
          <Crown size={18} strokeWidth={1.5} className={NAV_ICON_CLASS} />
          <span className={NAV_LABEL_CLASS}>GOAT</span>
        </Link>
        <Link href="/library" className={NAV_ITEM_CLASS} title="Library / レポート" aria-label="STATS">
          <BarChart3 size={18} strokeWidth={1.5} className={NAV_ICON_CLASS} />
          <span className={NAV_LABEL_CLASS}>STATS</span>
        </Link>
      </nav>
      <section className="home-section flex items-start gap-3">
        <div className="home-np min-w-0 flex-1 xl:max-w-3xl"><NowPlaying /></div>
        <SidePanels />
      </section>
      <div className="flex items-center justify-between gap-2 mt-1 md:mt-2 xl:max-w-3xl">
        <span className="inline-flex items-center gap-2 pl-1">
          <span className="md:hidden inline-flex items-center opacity-80" aria-hidden="true"><BrandIcon size={20} /></span>
          <ThemeToggle />
        </span>
        <span className="flex items-center gap-2">
        <QueueSheet />
        <SimilarDigButton />
        <Link href="/ipod" title="iPod風画面" aria-label="iPod"
          className="md-key flex h-8 items-center gap-1.5 px-3 !rounded-[8px]">
          <Disc3 size={14} strokeWidth={1.5} />
          <span className="text-[11px] tracking-[0.04em]">iPod</span>
        </Link>
        </span>
      </div>
    </main>
  );
}
