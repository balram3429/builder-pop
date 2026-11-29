import { NextRequest } from 'next/server';
import { proxyToBackend } from '@/lib/serverProxy';

export const dynamic = 'force-dynamic';

async function handle(req: NextRequest, { params }: { params: { path: string[] } }) {
  const joined = (params.path || []).join('/');
  // Keep /api/v1/* intact; strip leading /api/ for /menu and /orders/*
  const backendPath = joined.startsWith('v1/') ? `/api/${joined}` : `/${joined}`;
  return proxyToBackend(req, backendPath);
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const PUT = handle;
export const DELETE = handle;
