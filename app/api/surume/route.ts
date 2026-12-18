import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

// GET /api/surume - surume radar candidates via surume_candidates RPC.
const supabaseAdmin = createClient(
    (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
);

export async function GET() {
    try {
        const { data, error } = await supabaseAdmin.rpc('surume_candidates', {
            p_limit: 50,
            p_min_plays: 30,
        });
        if (error) throw error;
        return NextResponse.json({ albums: data ?? [] });
    } catch (e) {
        console.error('surume error:', e);
        return NextResponse.json({ error: 'Failed to load surume candidates' }, { status: 500 });
    }
}
