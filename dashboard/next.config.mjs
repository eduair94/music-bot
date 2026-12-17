import createNextIntlPlugin from 'next-intl/plugin';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const noFraming = [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }];

/**
 * Every page refuses to be framed, except the games Activity: Discord shows it in
 * an iframe on discordsays.com. It is /activity, and `/` when Discord launches it
 * (with frame_id; lib/activity/launch.ts rewrites that to /activity). Anything else
 * with a frame_id still gets the header, so it can't be used to frame the site.
 */
const frameRules = [
  { source: '/((?!activity(?:/|$)).+)', headers: noFraming },
  { source: '/', missing: [{ type: 'query', key: 'frame_id' }], headers: noFraming },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'cdn.discordapp.com',
        port: '',
        pathname: '/**',
      },
    ],
  },
  experimental: {
    // Tree-shake barrel imports so a single icon does not pull the whole pack.
    optimizePackageImports: ['react-icons', 'react-icons/fa', 'lucide-react'],
    // The production box builds next to four running bots: two workers keep
    // `next build` from exhausting its memory (one worker per core by default).
    cpus: 2,
  },
  // Slow static pages on a busy box retry instead of failing the build.
  staticPageGenerationTimeout: 180,
  async headers() {
    return [{ source: '/(.*)', headers: securityHeaders }, ...frameRules];
  },
  // Set the workspace root to this directory
  outputFileTracingRoot: __dirname,
};

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

export { frameRules };

export default withNextIntl(nextConfig);
