import { NextRequest } from 'next/server';

export function getBackendOrigin(): string {
  return (process.env.NEXUS_API_BASE_URL || 'http://127.0.0.1:8000').trim().replace(/\/$/, '');
}

export async function proxyToBackend(req: NextRequest, backendPath: string): Promise<Response> {
  const origin = getBackendOrigin();
  const search = req.nextUrl.search || '';
  const targetUrl = `${origin}${backendPath.startsWith('/') ? backendPath : `/${backendPath}`}${search}`;

  const headers = new Headers();
  const contentType = req.headers.get('content-type');
  if (contentType) headers.set('content-type', contentType);
  const accept = req.headers.get('accept');
  if (accept) headers.set('accept', accept);

  const init: RequestInit = {
    method: req.method,
    headers,
    cache: 'no-store',
  };

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    init.body = await req.arrayBuffer();
  }

  const upstream = await fetch(targetUrl, init);
  const resHeaders = new Headers();
  const upType = upstream.headers.get('content-type');
  if (upType) resHeaders.set('content-type', upType);

  return new Response(await upstream.arrayBuffer(), {
    status: upstream.status,
    headers: resHeaders,
  });
}
