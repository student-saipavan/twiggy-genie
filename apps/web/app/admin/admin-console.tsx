'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { AdminAccount, AdminCustomerRef } from '../../../../src/admin';
import { adminRequest, AdminRequestError, jsonRequest, messageFor } from './admin-request';
import { OrdersPanel, RestaurantPanel } from './dashboard';
import { UserActivityPanel } from './user-activity';
import { McpActivityPanel } from './mcp-activity';

export function AdminConsole() {
  const [admin, setAdmin] = useState<AdminAccount | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [section, setSection] = useState<'restaurants' | 'orders' | 'activity' | 'mcp'>('restaurants');
  const [linkedCustomer, setLinkedCustomer] = useState<AdminCustomerRef | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<string | null>(null);

  function showSection(next: typeof section) {
    setLinkedCustomer(null);
    setSelectedOrder(null);
    setSection(next);
  }

  useEffect(() => {
    const controller = new AbortController();
    adminRequest<{ admin: AdminAccount }>('/session', { signal: controller.signal })
      .then(({ admin }) => { if (!controller.signal.aborted) setAdmin(admin); })
      .catch((error: unknown) => {
        if (!controller.signal.aborted && !(error instanceof AdminRequestError && error.status === 401)) setError(messageFor(error));
      })
      .finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, []);

  const expired = useCallback(() => {
    setAdmin(null);
    setError('Your admin session expired. Sign in again.');
  }, []);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const { admin } = await adminRequest<{ admin: AdminAccount }>('/auth/login', jsonRequest('POST', {
        email: fields.get('email'), password: fields.get('password'),
      }));
      showSection('restaurants');
      setAdmin(admin);
    } catch (error) {
      setError(messageFor(error));
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    setError('');
    try {
      await adminRequest<void>('/auth/logout', jsonRequest('POST', {}));
      setAdmin(null);
    } catch (error) {
      setError(messageFor(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`shell${admin ? ' admin-shell' : ''}`}>
      <a className="skip-link" href="#admin-main">Skip to content</a>
      <header className="masthead">
        <span className="brand">Twiggy <span>Admin</span></span>
        <div className="admin-header-actions">
          <Link href="/">Go to Genie</Link>
          {admin && <button className="secondary" type="button" onClick={() => void signOut()} disabled={busy}>Sign out</button>}
        </div>
      </header>

      {!admin ? <main className="account-panel" id="admin-main" tabIndex={-1} aria-busy={checking || busy}>
        {checking ? <p role="status">Checking your admin session…</p> : (
          <>
            <h1>Admin sign-in</h1>
            {error && <p className="feedback error" role="alert">{error}</p>}
            <form onSubmit={signIn}>
              <label className="field">Admin email<input type="email" name="email" autoComplete="username" maxLength={254} required /></label>
              <label className="field">Password<input type="password" name="password" autoComplete="current-password" maxLength={128} required /></label>
              <button className="primary" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in as admin'}</button>
            </form>
          </>
        )}
      </main> : <main className="admin-dashboard" id="admin-main" tabIndex={-1}>
        <h1>Admin dashboard</h1>
        <p className="admin-email">{admin.email}</p>
        {error && <p className="feedback error" role="alert">{error}</p>}
        <nav className="account-nav admin-nav" aria-label="Admin dashboard sections">
          <button type="button" aria-pressed={section === 'restaurants'} onClick={() => showSection('restaurants')}>Restaurants</button>
          <button type="button" aria-pressed={section === 'orders'} onClick={() => showSection('orders')}>Orders</button>
          <button type="button" aria-pressed={section === 'activity'} onClick={() => showSection('activity')}>User activity</button>
          <button type="button" aria-pressed={section === 'mcp'} onClick={() => showSection('mcp')}>MCP activity</button>
        </nav>
        {section === 'restaurants' && <RestaurantPanel expired={expired} />}
        {section === 'orders' && <OrdersPanel expired={expired} orderId={selectedOrder} onSelectOrder={setSelectedOrder} onViewCustomer={(customer) => {
          setLinkedCustomer(customer);
          setSection('activity');
        }} />}
        {section === 'activity' && <UserActivityPanel expired={expired} orderCustomer={linkedCustomer}
          backLabel={selectedOrder ? 'Back to order details' : 'Back to orders'} onBackToOrders={() => {
            setLinkedCustomer(null);
            setSection('orders');
          }} onViewMcpActivity={(customer) => {
            setLinkedCustomer(customer);
            setSection('mcp');
          }} />}
        {section === 'mcp' && <McpActivityPanel expired={expired} initialAccount={linkedCustomer} />}
      </main>}
    </div>
  );
}
