import path from 'node:path';
import type { NextConfig } from 'next';

const API_URL = process.env.API_URL ?? 'http://localhost:4000';

const config: NextConfig = {
  // Imazhi Docker ndërtohet me NEXT_OUTPUT=standalone (vetëm skedarët që duhen për server.js)
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' as const, outputFileTracingRoot: path.join(__dirname, '../..') } : {}),
  // Web dhe API duken si një origjinë e vetme: cookie e sesionit mbetet httpOnly dhe SameSite=Lax.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_URL}/:path*` }];
  },
};

export default config;
