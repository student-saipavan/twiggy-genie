export class AdminRequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function adminRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`/api/admin${path}`, { cache: 'no-store', ...options });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new AdminRequestError(response.status, result?.error?.message ?? 'Could not reach Twiggy Admin. Try again.');
  }
  return response.status === 204 ? undefined as T : await response.json() as T;
}

export function jsonRequest(method: string, data: Record<string, unknown>): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
}

export function messageFor(error: unknown) {
  return error instanceof AdminRequestError ? error.message : 'Could not reach Twiggy Admin. Try again.';
}

export function reportError(error: unknown, expired: () => void, showError: (message: string) => void) {
  if (error instanceof AdminRequestError && error.status === 401) expired();
  else showError(messageFor(error));
}
