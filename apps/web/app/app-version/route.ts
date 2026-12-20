import { currentBuild } from '@/lib/app-version';

export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json({ builtAt: currentBuild }, {
    headers: { 'Cache-Control': 'no-store, max-age=0, must-revalidate' },
  });
}
