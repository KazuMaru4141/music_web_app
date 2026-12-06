import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';

// ---------------------------------------------------------------------------
// Friday new-release checklist (state syncs via Supabase, all devices).
//
// GET    /api/checklist            -> weeks list + items of the latest week
// GET    /api/checklist?week=YYYY-MM-DD
// PATCH  /api/checklist            -> { id, heard?, rating?, skip?, memo?,
//                                      tank?, tank_added? } updates one item
// POST   /api/checklist            -> { week, items: [...] } imports a week
//                                     (metadata only; existing state is kept)
// ---------------------------------------------------------------------------

export async function GET(req: NextRequest) {
    try {
        const { data: weekRows, error: wErr } = await supabase
            .from('checklist_items')
            .select('week, heard, rating, skip')
            .order('week', { ascending: false });
        if (wErr) throw wErr;

        const byWeek = new Map<string, { week: string; total: number; done: number }>();
        for (const r of weekRows || []) {
            const w = byWeek.get(r.week) || { week: r.week, total: 0, done: 0 };
            w.total += 1;
            if (r.skip || r.heard || r.rating) w.done += 1;
            byWeek.set(r.week, w);
        }
        const weeks = [...byWeek.values()];

        const week = req.nextUrl.searchParams.get('week') || weeks[0]?.week || null;
        let items: any[] = [];
        if (week) {
            const { data, error } = await supabase
                .from('checklist_items')
                .select('*')
                .eq('week', week)
                .order('position', { ascending: true });
            if (error) throw error;
            items = data || [];
        }

        return NextResponse.json({ weeks, week, items });
    } catch (error: any) {
        console.error('Checklist GET Error:', error);
        return NextResponse.json({ error: error.message || 'Failed to load checklist' }, { status: 500 });
    }
}

export async function PATCH(req: NextRequest) {
    try {
        const body = await req.json();
        const { id } = body;
        if (!id) {
            return NextResponse.json({ error: 'id is required' }, { status: 400 });
        }
        const patch: Record<string, any> = { updated_at: new Date().toISOString() };
        for (const key of ['heard', 'rating', 'skip', 'memo', 'tank', 'tank_added'] as const) {
            if (body[key] !== undefined) patch[key] = body[key];
        }
        const { data, error } = await supabase
            .from('checklist_items')
            .update(patch)
            .eq('id', id)
            .select()
            .single();
        if (error) throw error;
        return NextResponse.json({ item: data });
    } catch (error: any) {
        console.error('Checklist PATCH Error:', error);
        return NextResponse.json({ error: error.message || 'Failed to update checklist item' }, { status: 500 });
    }
}

export async function POST(req: NextRequest) {
    try {
        const { week, items } = await req.json();
        if (!week || !Array.isArray(items) || items.length === 0) {
            return NextResponse.json({ error: 'week and items are required' }, { status: 400 });
        }
        const rows = items.map((it: any, i: number) => ({
            week,
            position: it.position ?? i + 1,
            persona: it.persona || '',
            artist: it.artist || '',
            title: it.title || '',
            note: it.note || null,
            spotify_album_id: it.spotify_album_id || null,
            spotlight: !!it.spotlight,
        }));
        const { data, error } = await supabase
            .from('checklist_items')
            .upsert(rows, { onConflict: 'week,position', ignoreDuplicates: true })
            .select('id');
        if (error) throw error;
        return NextResponse.json({ success: true, inserted: (data || []).length });
    } catch (error: any) {
        console.error('Checklist POST Error:', error);
        return NextResponse.json({ error: error.message || 'Failed to import checklist week' }, { status: 500 });
    }
}
