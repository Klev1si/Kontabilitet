import path from 'node:path';
import type { NextConfig } from 'next';

const API_URL = process.env.API_URL ?? 'http://localhost:4000';
const cameraHost = process.env.CODESPACES === 'true' && process.env.CODESPACE_NAME && process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN
  ? `${process.env.CODESPACE_NAME}-3000.${process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}`
  : '';
// Give the client and the route the same immutable timestamp, including build workers.
const builtAt = process.env.KM_WEB_BUILD_AT ??= new Date().toISOString();

const config: NextConfig = {
  allowedDevOrigins: cameraHost ? [cameraHost] : [],
  env: { NEXT_PUBLIC_KM_BUILD_AT: builtAt, NEXT_PUBLIC_POS_CAMERA_HOST: cameraHost },
  // Imazhi Docker ndërtohet me NEXT_OUTPUT=standalone (vetëm skedarët që duhen për server.js)
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' as const, outputFileTracingRoot: path.join(__dirname, '../..') } : {}),
  // Web dhe API duken si një origjinë e vetme: cookie e sesionit mbetet httpOnly dhe SameSite=Lax.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_URL}/:path*` }];
  },
};

export default config;
