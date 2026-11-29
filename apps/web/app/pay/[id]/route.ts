import { NextRequest } from 'next/server';
import { proxyToBackend } from '@/lib/serverProxy';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  return proxyToBackend(req, `/documents/pay/${params.id}`);
}
