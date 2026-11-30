import NowPlaying from '@/components/NowPlaying';

export default function Home() {

  return (
    <main className="min-h-screen bg-black text-white p-3 md:p-8">
      <section>
        <NowPlaying />
      </section>
    </main>
  );
}
