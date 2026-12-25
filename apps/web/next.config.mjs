const apiUrl = process.env.API_URL ?? 'http://localhost:4000';

/** @type {import('next').NextConfig} */
export default {
  // No `output: 'standalone'`: every slot runs `next start`, and a standalone build served that way
  // answers 404 for its own JavaScript because the static files are not copied into the bundle.
  poweredByHeader: false,
  // No Content-Security-Policy yet: the map loads tiles and styles from several hosts, and a policy
  // has to be measured against them before it is enforced.
  async headers() {
    return [{
      source: '/:path*',
      headers: [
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
