import { useEffect, useRef, useState } from 'react';
import type { AdminActivity, AdminCustomer, AdminCustomers } from '../../../../src/admin';
import { adminRequest, reportError } from './admin-request';

const eventLabels: Record<AdminActivity['events'][number]['type'], string> = {
  ACCOUNT_CREATED: 'Created account',
  SIGNED_IN: 'Signed in',
  SIGNED_OUT: 'Signed out',
  PROFILE_UPDATED: 'Updated profile',
  MCP_TOKEN_CREATED: 'Created an MCP token',
  GENIE_MESSAGE: 'Sent a message to Genie',
  CART_UPDATED: 'Updated cart',
  ORDER_PLACED: 'Placed an order',
  ORDER_CANCELLED: 'Cancelled an order',
};

const eventTime = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Kolkata',
});

function useActivityPage<T>(path: string, expired: () => void) {
  const [result, setResult] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    setError('');
    adminRequest<T>(path, { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setResult(value); })
      .catch((error: unknown) => { if (!controller.signal.aborted) reportError(error, expired, setError); });
    return () => controller.abort();
  }, [path, expired, reload]);

  return { result, error, loading: !result && !error, refresh: () => setReload((value) => value + 1) };
}

function ActivityPager({ label, page, hasMore, loading, onPage }: {
  label: string; page: number; hasMore?: boolean; loading: boolean; onPage: (page: number) => void;
}) {
  if (page === 1 && !hasMore) return null;
  return <nav className="admin-pagination" aria-label={label}>
    <button className="secondary" type="button" disabled={page === 1 || loading} onClick={() => onPage(page - 1)}>Previous</button>
    <span>Page {page}</span>
    <button className="secondary" type="button" disabled={!hasMore || loading} onClick={() => onPage(page + 1)}>Next</button>
  </nav>;
}

function CustomerTimeline({ customer, expired }: { customer: AdminCustomer; expired: () => void }) {
  const [page, setPage] = useState(1);
  const heading = useRef<HTMLHeadingElement>(null);
  const { result, error, loading, refresh } = useActivityPage<AdminActivity>(`/customers/${customer.id}/activity?page=${page}`, expired);
  useEffect(() => { heading.current?.focus(); }, []);

  return <section className="admin-timeline" aria-labelledby="admin-timeline-heading" aria-busy={loading}>
    <div className="admin-panel-heading">
      <h3 id="admin-timeline-heading" ref={heading} tabIndex={-1}>Activity timeline<span className="sr-only"> for {customer.email}</span></h3>
      <button className="secondary" type="button" disabled={loading} onClick={refresh}>Refresh activity</button>
    </div>
    {loading && <p role="status">Loading activity…</p>}
    {error && <p className="feedback error" role="alert">{error}</p>}
    {result && result.events.length === 0 && <p>No recorded activity on this page.</p>}
    {result && result.events.length > 0 && <ol className="admin-list" aria-label="Customer activity timeline">
      {result.events.map(({ id, type, occurredAt, orderId }) => <li className="admin-restaurant" key={id}>
        <div><strong>{eventLabels[type]}</strong>{orderId && <p>Order {orderId}</p>}</div>
        <time dateTime={occurredAt}>{eventTime.format(new Date(occurredAt))} IST</time>
      </li>)}
    </ol>}
    <ActivityPager label="Activity pages" page={page} hasMore={result?.hasMore} loading={loading} onPage={setPage} />
  </section>;
}

export function UserActivityPanel({ expired }: { expired: () => void }) {
  const [search, setSearch] = useState('');
  const [email, setEmail] = useState('');
  const [page, setPage] = useState(1);
  const [customer, setCustomer] = useState<AdminCustomer | null>(null);
  const params = new URLSearchParams({ email, page: String(page) });
  const { result, error, loading, refresh } = useActivityPage<AdminCustomers>(`/customers?${params}`, expired);

  return <section className="admin-panel" aria-labelledby="activity-heading">
    <div className="admin-panel-heading"><h2 id="activity-heading">User activity</h2></div>
    <form className="admin-customer-search" onSubmit={(event) => {
      event.preventDefault();
      setPage(1);
      setEmail(search.trim());
      setCustomer(null);
      refresh();
    }}>
      <label className="field">Search by email<input type="search" value={search} maxLength={254} onChange={(event) => setSearch(event.target.value)} /></label>
      <button className="primary admin-search-button" type="submit">Search</button>
    </form>
    {loading && <p role="status">Loading customers…</p>}
    {error && <p className="feedback error" role="alert">{error}</p>}
    {result && result.customers.length === 0 && <p>No customers found.</p>}
    {result && result.customers.length > 0 && <ul className="admin-list" aria-label="Registered customers">
      {result.customers.map((entry) => {
        const selected = customer?.id === entry.id;
        return <li className="admin-customer" key={entry.id}>
          <div className="admin-restaurant">
            <div><h3>{entry.email}</h3>{entry.city && <p>{entry.city}</p>}</div>
            <button className="secondary" type="button" aria-expanded={selected}
              aria-label={`${selected ? 'Hide' : 'View'} activity for ${entry.email}`} onClick={() => setCustomer(selected ? null : entry)}>
              {selected ? 'Hide activity' : 'View activity'}
            </button>
          </div>
          {selected && <CustomerTimeline customer={entry} expired={expired} />}
        </li>;
      })}
    </ul>}
    <ActivityPager label="Customer pages" page={page} hasMore={result?.hasMore} loading={loading} onPage={(next) => {
      setCustomer(null);
      setPage(next);
    }} />
  </section>;
}
