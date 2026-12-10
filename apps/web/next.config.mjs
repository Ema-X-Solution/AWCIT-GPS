const apiUrl = process.env.API_URL ?? 'http://localhost:4000';

/** @type {import('next').NextConfig} */
export default {
  // No `output: 'standalone'`: every slot runs `next start`, and a standalone build served that way
  // answers 404 for its own JavaScript because the static files are not copied into the bundle.
  // The front proxy sends /api to the api service in production; this covers local development.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }];
  },
};
