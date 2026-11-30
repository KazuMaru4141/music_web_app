import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { saveRefreshToken } from '@/lib/spotify';
import { cookies } from 'next/headers';

// 60 days, in seconds (used for the fallback refresh-token cookie)
const REFRESH_COOKIE_MAX_AGE = 60 * 60 * 24 * 60;

export async function GET(req: NextRequest) {
    const url = req.nextUrl;
    const code = url.searchParams.get('code');

    if (!code) {
        return NextResponse.json({ error: 'No code provided' }, { status: 400 });
    }

    try {
        const data = await spotifyApi.authorizationCodeGrant(code);
        const { access_token, refresh_token, expires_in } = data.body;

        // Set tokens in cookies
        const cookieStore = await cookies();

        cookieStore.set('spotify_access_token', access_token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
            maxAge: expires_in,
            path: '/',
        });

        if (refresh_token) {
            // Primary storage: server-side (Supabase), shared across devices
            await saveRefreshToken(refresh_token);

            // Fallback storage: cookie.
            // NOTE: previously this cookie had no maxAge, which made it a
            // session cookie that disappeared when the browser was closed -
            // that was the main reason re-login was needed so often.
            cookieStore.set('spotify_refresh_token', refresh_token, {
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
                sameSite: 'lax',
                maxAge: REFRESH_COOKIE_MAX_AGE,
                path: '/',
            });
        }

        // Redirect to home
        return NextResponse.redirect(new URL('/', req.url));

    } catch (error) {
        console.error('Error getting tokens:', error);
        return NextResponse.json({ error: 'Authentication failed' }, { status: 500 });
    }
}
