// The hosts the map reads from: Esri imagery, labels and geocoding, and OpenStreetMap tiles.
const MAP_HOSTS = 'https://*.arcgisonline.com https://*.arcgis.com https://tile.openstreetmap.org';
const socketHost = process.env.NEXT_PUBLIC_WS_URL ?? '';

/**
 * Next writes inline scripts into every page, so 'unsafe-inline' has to stay for <script> blocks. What a
 * typed name can smuggle in is an attribute (onerror=...), and `script-src-attr 'none'` refuses those.
 * A new outside host has to be added here, or the browser blocks it.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "script-src-attr 'none'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${MAP_HOSTS}`,
  "font-src 'self' data:",
  `connect-src 'self' blob: ${MAP_HOSTS} ${socketHost}`.trim(),
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ');

const apiUrl = process.env.API_URL ?? 'http://localhost:4000';

/** @type {import('next').NextConfig} */
export default {
  // No `output: 'standalone'`: every slot runs `next start`, and a standalone build served that way
  // answers 404 for its own JavaScript because the static files are not copied into the bundle.
  poweredByHeader: false,
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        // The development server evaluates code to reload it, which this policy refuses.
        ...(process.env.NODE_ENV === 'production' ? [{ key: 'Content-Security-Policy', value: CSP }] : []),
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
      ],
    }];
  },
  // The front proxy sends /api to the api service in production; this covers local development.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }];
  },
};
