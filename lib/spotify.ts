import SpotifyWebApi from 'spotify-web-api-node';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';

const scopes = [
    'user-read-private',
    'user-read-email',
    'user-read-playback-state',
    'user-modify-playback-state',
    'user-read-currently-playing',
    'user-read-recently-played',
    'playlist-modify-public',
    'playlist-modify-private',
    'playlist-read-private',
    'playlist-read-collaborative',
].join(',');

const spotifyApi = new SpotifyWebApi({
    clientId: process.env.SPOTIFY_CLIENT_ID,
    clientSecret: process.env.SPOTIFY_CLIENT_SECRET,
    redirectUri: process.env.SPOTIFY_REDIRECT_URI,
});

export const LOGIN_URL = spotifyApi.createAuthorizeURL(scopes.split(','), 'state');

export default spotifyApi;

// ---------------------------------------------------------------------------
// Server-side refresh token storage (Supabase)
// ---------------------------------------------------------------------------
// The refresh token is stored once in the `spotify_tokens` table so that any
// device / browser can reuse it without logging in again.
// Access is only possible with the service role key (server-side only, never
// expose it as NEXT_PUBLIC_*). The table has RLS enabled with no policies,
// so the anon key used elsewhere in the app cannot read it.

const supabaseAdmin = createClient(
    (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
);

export async function saveRefreshToken(refreshToken: string): Promise<void> {
    const { error } = await supabaseAdmin
        .from('spotify_tokens')
        .upsert({
            id: 1,
            refresh_token: refreshToken,
            updated_at: new Date().toISOString(),
        });
    if (error) {
        console.error('Failed to save Spotify refresh token:', error);
    }
}

export async function getStoredRefreshToken(): Promise<string | null> {
    const { data, error } = await supabaseAdmin
        .from('spotify_tokens')
        .select('refresh_token')
        .eq('id', 1)
        .single();
    if (error || !data) {
        return null;
    }
    return data.refresh_token;
}

// In-memory access token cache (per warm serverless instance).
// Avoids hitting Spotify's token endpoint on every API call.
let tokenCache: { accessToken: string; expiresAt: number } | null = null;

/**
 * Returns a valid Spotify access token, refreshing it from the stored
 * refresh token when needed. Returns null when no refresh token is stored
 * yet (i.e. the user has never completed the login flow since this change).
 *
 * Also handles Spotify's refresh token rotation: when a refresh response
 * contains a new refresh token, it is saved back to the DB.
 */
export async function getValidAccessToken(): Promise<string | null> {
    if (tokenCache && Date.now() < tokenCache.expiresAt) {
        return tokenCache.accessToken;
    }

    let refreshToken = await getStoredRefreshToken();

    // Migration fallback: if the DB has no token yet but this browser still
    // holds a valid refresh-token cookie, adopt it into the DB so the user
    // does not need to log in again just to seed the server-side storage.
    if (!refreshToken) {
        try {
            const cookieStore = await cookies();
            const cookieToken = cookieStore.get('spotify_refresh_token')?.value;
            if (cookieToken) {
                refreshToken = cookieToken;
                await saveRefreshToken(cookieToken);
            }
        } catch {
            // cookies() is not available in every context; ignore
        }
    }

    if (!refreshToken) {
        return null;
    }

    try {
        spotifyApi.setRefreshToken(refreshToken);
        const data = await spotifyApi.refreshAccessToken();
        const accessToken = data.body.access_token;
        const expiresIn = data.body.expires_in ?? 3600;

        // Rotation: persist the new refresh token if Spotify issued one
        if (data.body.refresh_token && data.body.refresh_token !== refreshToken) {
            await saveRefreshToken(data.body.refresh_token);
        }

        // Cache with a 60-second safety buffer before actual expiry
        tokenCache = {
            accessToken,
            expiresAt: Date.now() + Math.max(0, expiresIn - 60) * 1000,
        };
        spotifyApi.setAccessToken(accessToken);
        return accessToken;
    } catch (e) {
        console.error('Failed to refresh Spotify access token:', e);
        tokenCache = null;
        return null;
    }
}

// Helper interfaces
export interface SpotifyTrack {
    id: string;
    name: string;
    artist: string;
    album: string;
    image: string;
    uri: string;
    url: string;
    duration_ms: number;
    progress_ms?: number;
    is_playing?: boolean;
}
