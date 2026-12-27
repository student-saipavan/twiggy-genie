import { useEffect, useRef, useState } from 'react';
import type { McpOutcome, McpToolName, SessionKind } from '../../../../src/generated/prisma/enums';
import type { AdminMcpAccount, AdminMcpAccounts, AdminMcpActivity } from '../../../../src/admin';
import { activityTime, ActivityPager, useActivityPage } from './activity-list';

const sourceLabels: Record<SessionKind, string> = {
  web: 'Genie web session', mcp: 'External MCP token', eval: 'Evaluation token',
};

const outcomeLabels: Record<McpOutcome, string> = {
  SUCCEEDED: 'Succeeded', REJECTED: 'Rejected', FAILED: 'Failed',
};

const toolLabels: Record<McpToolName, string> = {
  search_restaurants: 'Search restaurants',
  get_menu: 'Read menu',
  add_to_cart: 'Update cart',
  view_cart: 'Read cart',
  preview_order: 'Preview order',
  place_order: 'Place order',
  track_order: 'Track order',
  cancel_order: 'Cancel order',
};

const resultLabels = new Map([
  ['ALLERGEN_CONFLICT', 'Dish conflicts with an allergen restriction.'],
  ['ALLERGEN_UNVERIFIED', 'Allergen information could not be verified.'],
  ['DIET_CONFLICT', 'Dish does not meet the customer’s diet.'],
  ['BUDGET_EXCEEDED', 'The cart would exceed the budget.'],
  ['ETA_EXCEEDED', 'Estimated delivery exceeds the requested time.'],
  ['RESTAURANT_CLOSED', 'The restaurant is closed.'],
  ['CONFIRMATION_EXPIRED', 'The order preview expired.'],
  ['CONFIRMATION_INVALID', 'The order confirmation was invalid.'],
  ['CONFIRMATION_STALE', 'The cart changed after the order preview.'],
  ['SECOND_CONFIRMATION_REQUIRED', 'The order is waiting for a second approval.'],
]);

type AccountRef = Pick<AdminMcpAccount, 'id' | 'email'>;

export function McpActivityPanel({ expired, initialAccount }: {
  expired: () => void; initialAccount: AccountRef | null;
}) {
  const [account, setAccount] = useState<AccountRef | null>(initialAccount);
  const [page, setPage] = useState(1);
  const heading = useRef<HTMLHeadingElement>(null);
  const { result, error, loading, refresh } = useActivityPage<AdminMcpAccounts>(`/mcp-activity?page=${page}`, expired);
  useEffect(() => { heading.current?.focus(); }, [account]);

  return <section className="admin-panel" aria-labelledby="mcp-activity-heading">
    <div className="admin-panel-heading">
      <div>
        <h2 id="mcp-activity-heading" ref={heading} tabIndex={-1}>MCP activity</h2>
        {account && <p className="admin-activity-email">{account.email ?? `Evaluation account ${account.id}`}</p>}
      </div>
      {account ? (
        <button className="secondary" type="button" onClick={() => { setAccount(null); refresh(); }}>Back to accounts</button>
      ) : (
        <button className="secondary" type="button" disabled={loading} onClick={refresh}>Refresh accounts</button>
      )}
    </div>
    {account ? <McpTimeline key={account.id} accountId={account.id} expired={expired} /> : (
      <div aria-busy={loading}>
        {loading && <p role="status">Loading accounts…</p>}
        {error && <p className="feedback error" role="alert">{error}</p>}
        {result?.accounts.length === 0 && <p>No accounts yet.</p>}
        {result && result.accounts.length > 0 && <ul className="admin-list" aria-label="Accounts">
          {result.accounts.map((entry) => <li key={entry.id} className="admin-restaurant">
            <div>
              <h3>
                <button className="admin-order-customer" type="button" onClick={() => setAccount(entry)}>
                  {entry.email ?? `Evaluation account ${entry.id}`}
                </button>
              </h3>
              {entry.city && <p>{entry.city}</p>}
            </div>
            <span className="admin-mcp-duration">{entry.callCount} {entry.callCount === 1 ? 'tool call' : 'tool calls'}</span>
          </li>)}
        </ul>}
        <ActivityPager label="Account pages" page={page} hasMore={result?.hasMore} loading={loading} onPage={setPage} />
      </div>
    )}
  </section>;
}

function McpTimeline({ accountId, expired }: { accountId: string; expired: () => void }) {
  const [page, setPage] = useState(1);
  const { result, error, loading, refresh } = useActivityPage<AdminMcpActivity>(`/mcp-activity/${accountId}?page=${page}`, expired);

  return <section className="admin-timeline" aria-labelledby="mcp-timeline-heading" aria-busy={loading}>
    <div className="admin-panel-heading">
      <h3 id="mcp-timeline-heading">Tool calls <span className="admin-mcp-order">· Newest first</span></h3>
      <button className="secondary" type="button" disabled={loading} onClick={() => { setPage(1); refresh(); }}>Refresh activity</button>
    </div>
    {loading && <p role="status">Loading tool calls…</p>}
    {error && <p className="feedback error" role="alert">{error}</p>}
    {result?.events.length === 0 && <p>{page === 1 ? 'This account has no recorded MCP calls yet.' : 'No tool calls on this page.'}</p>}
    {result && result.events.length > 0 && <ol className="admin-list" aria-label="MCP tool calls">
      {result.events.map(({ id, tool, sessionKind, outcome, resultCode, orderId, durationMs, occurredAt }) => (
        <li key={id} className="admin-mcp-event">
          <div className="admin-order-heading">
            <h4>{toolLabels[tool]}</h4>
            <div className="admin-row-actions">
              <span className="admin-status mcp-outcome" data-outcome={outcome}>{outcomeLabels[outcome]}</span>
              <span className="admin-mcp-duration">{durationMs} ms</span>
            </div>
          </div>
          <p><code>{tool}</code> · {sourceLabels[sessionKind]}</p>
          <p><time dateTime={occurredAt}>{activityTime.format(new Date(occurredAt))} IST</time></p>
          {resultCode && <p>{resultLabels.get(resultCode) ?? 'Result'} <code>{resultCode}</code></p>}
          {orderId && <p className="order-id">Order {orderId}</p>}
        </li>
      ))}
    </ol>}
    <ActivityPager label="Tool call pages" page={page} hasMore={result?.hasMore} loading={loading} onPage={setPage} />
  </section>;
}
