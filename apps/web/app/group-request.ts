export async function groupRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api/groups${path}`, { cache: 'no-store', ...options });
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error?.message ?? 'Could not load the group order. Try again.');
  return body as T;
}

export function groupPost(data: Record<string, unknown>): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
}
