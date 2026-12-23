import type { NextConfig } from 'next';

const apiOrigin = new URL(process.env.TWIGGY_API_ORIGIN ?? 'http://127.0.0.1:3001').origin;

const config: NextConfig = {
  poweredByHeader: false,
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiOrigin}/api/:path*` }];
  },
};

export default config;
