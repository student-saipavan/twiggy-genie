import { useEffect, useState } from 'react';
import { adminRequest, reportError } from './admin-request';

export const activityTime = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Kolkata',
});

export function useActivityPage<T>(path: string, expired: () => void) {
  const [response, setResponse] = useState<{ path: string; reload: number; result: T | null; error: string }>();
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    adminRequest<T>(path, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setResponse({ path, reload, result, error: '' });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          reportError(error, expired, (message) => setResponse({ path, reload, result: null, error: message }));
        }
      });
    return () => controller.abort();
  }, [path, expired, reload]);

  const current = response?.path === path && response.reload === reload ? response : undefined;
  return {
    result: current?.result ?? null, error: current?.error ?? '', loading: !current,
    refresh: () => setReload((value) => value + 1),
  };
}

export function ActivityPager({ label, page, hasMore, loading, onPage }: {
  label: string; page: number; hasMore?: boolean; loading: boolean; onPage: (page: number) => void;
}) {
  return <nav className="admin-pagination" aria-label={label}>
    <button className="secondary" type="button" disabled={page === 1 || loading} onClick={() => onPage(page - 1)}>Previous</button>
    <span>Page {page}</span>
    <button className="secondary" type="button" disabled={!hasMore || loading} onClick={() => onPage(page + 1)}>Next</button>
  </nav>;
}
