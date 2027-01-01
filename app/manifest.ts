import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
    return {
        name: 'DeepDive',
        short_name: 'DeepDive',
        description: 'Personal music rating app',
        start_url: '/',
        display: 'standalone',
        background_color: '#111111',
        theme_color: '#111111',
        // Link inbox: appear in the Android share sheet so X / AOTY /
        // Apple Music / YouTube / Spotify links can be sent to DeepDive.
        share_target: {
            action: '/share',
            method: 'GET',
            params: { title: 'title', text: 'text', url: 'url' },
        },
        icons: [
            { src: '/icon-192', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: '/icon-512', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: '/icon-maskable-512', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
    };
}
