import { NextRequest, NextResponse } from 'next/server';

const API_BASE = process.env.API_INTERNAL_ORIGIN ?? 'http://127.0.0.1:4000';

async function proxy(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const search = req.nextUrl.search;
  const targetUrl = `${API_BASE}/v1/${path.join('/')}${search}`;

  const headers = new Headers();
  const cookie = req.headers.get('cookie');
  if (cookie) headers.set('cookie', cookie);
  const csrf = req.headers.get('x-csrf-token');
  if (csrf) headers.set('x-csrf-token', csrf);
  const ct = req.headers.get('content-type');
  if (ct) headers.set('content-type', ct);
  // Prevent client-supplied forwarding headers from spoofing upstream origin/protocol checks
  const host = req.headers.get('host');
  if (host) headers.set('x-forwarded-host', host);
  headers.set('x-forwarded-proto', req.nextUrl.protocol.replace(/:$/, '') || 'https');

  const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await req.text();
  const upstream = await fetch(targetUrl, {
    method: req.method,
    headers,
    body,
    cache: 'no-store',
  });

  const text = await upstream.text();
  const res = new NextResponse(text, {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') ?? 'application/json',
      'cache-control': 'no-store, private',
    },
  });
  const setCookies =
    typeof (upstream.headers as any).getSetCookie === 'function'
      ? ((upstream.headers as any).getSetCookie() as string[])
      : [];
  if (setCookies.length > 0) {
    for (const c of setCookies) {
      res.headers.append('set-cookie', c);
    }
  } else {
    const setCookie = upstream.headers.get('set-cookie');
    if (setCookie) res.headers.set('set-cookie', setCookie);
  }
  return res;
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
