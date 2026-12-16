import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    // Serve Spotify covers directly: Vercel image optimization quota
    // exhaustion made uncached sizes return 402 (broken jackets on PC).
    unoptimized: true,
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'i.scdn.co',
      },
    ],
  },
};

export default nextConfig;
