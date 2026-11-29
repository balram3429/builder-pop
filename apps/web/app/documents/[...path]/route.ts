import { NextRequest } from 'next/server';
import { proxyToBackend } from '@/lib/serverProxy';

export const dynamic = 'force-dynamic';

async function handle(req: NextRequest, { params }: { params: { path: string[] } }) {
  const joined = (params.path || []).join('/');
  return proxyToBackend(req, `/documents/${joined}`);
}

export const GET = handle;
export const POST = handle;
