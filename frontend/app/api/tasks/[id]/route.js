const apiBase = () => process.env.PHP_API_URL || 'http://localhost:8080';

async function proxy(request, context, method) {
  const { id } = await context.params;
  try {
    const body = method === 'PATCH' ? await request.text() : undefined;
    const response = await fetch(`${apiBase()}/api/tasks/${encodeURIComponent(id)}`, {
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

export async function PATCH(request, context) {
  return proxy(request, context, 'PATCH');
}

export async function DELETE(request, context) {
  return proxy(request, context, 'DELETE');
}
