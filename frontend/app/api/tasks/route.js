const apiBase = () => process.env.PHP_API_URL || 'http://localhost:8080';

async function proxy(request, path, method) {
  try {
    const body = ['POST', 'PATCH'].includes(method) ? await request.text() : undefined;
    const response = await fetch(`${apiBase()}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body,
      cache: 'no-store',
    });
    const payload = await response.text();
    return new Response(payload, {
      status: response.status,
      headers: { 'Content-Type': response.headers.get('content-type') || 'application/json' },
    });
  } catch {
    return Response.json({ error: 'PHP API is unavailable. Check the PHP service and its logs.' }, { status: 502 });
  }
}

export async function GET(request) {
  return proxy(request, '/api/tasks', 'GET');
}

export async function POST(request) {
  return proxy(request, '/api/tasks', 'POST');
}
