import { useEffect, useState } from 'react';
import type { AdminOrders, AdminRestaurant } from '../../../../src/admin';
import { formatPaise } from '../../../../src/genie-events';
import { cities } from '../../../../src/profile-options';
import { adminRequest, AdminRequestError, jsonRequest, messageFor } from './admin-request';

function reportError(error: unknown, expired: () => void, showError: (message: string) => void) {
  if (error instanceof AdminRequestError && error.status === 401) expired();
  else showError(messageFor(error));
}

export function RestaurantPanel({ expired }: { expired: () => void }) {
  const [city, setCity] = useState('');
  const [rows, setRows] = useState<AdminRestaurant[]>([]);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setNotice('');
    adminRequest<{ restaurants: AdminRestaurant[] }>(`/restaurants${city ? `?city=${encodeURIComponent(city)}` : ''}`, { signal: controller.signal })
      .then(({ restaurants }) => { if (!controller.signal.aborted) setRows(restaurants); })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) { setRows([]); reportError(error, expired, setError); }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [city, expired, reload]);

  async function toggle(restaurant: AdminRestaurant) {
    setUpdating(restaurant.id);
    setNotice('');
    setError('');
    try {
      const updated = await adminRequest<{ restaurant: AdminRestaurant }>(`/restaurants/${encodeURIComponent(restaurant.id)}`,
        jsonRequest('PATCH', { isOpen: !restaurant.isOpen }));
      setRows((items) => items.map((item) => item.id === restaurant.id ? updated.restaurant : item));
      setNotice(`${updated.restaurant.name} is now ${updated.restaurant.isOpen ? 'open' : 'closed'}.`);
    } catch (error) {
      reportError(error, expired, setError);
    } finally {
      setUpdating(null);
    }
  }

  return (
    <section className="admin-panel" aria-labelledby="restaurant-heading" aria-busy={loading}>
      <div className="admin-panel-heading">
        <h2 id="restaurant-heading">Restaurants</h2>
        <div className="field admin-city">
          <label htmlFor="admin-city">City</label>
          <select id="admin-city" value={city} onChange={(event) => setCity(event.target.value)} disabled={updating !== null}>
            <option value="">All cities</option>
            {cities.map((city) => <option key={city} value={city}>{city}</option>)}
          </select>
        </div>
      </div>
      {notice && <p className="feedback success" role="status">{notice}</p>}
      {error && <div className="admin-feedback"><p className="feedback error" role="alert">{error}</p>
        <button className="secondary" type="button" disabled={loading || updating !== null} onClick={() => setReload((value) => value + 1)}>Reload restaurants</button>
      </div>}
      {loading ? <p role="status">Loading restaurants…</p> : (
        <>
          {!rows.length && !error && <p>No restaurants match this city.</p>}
          {rows.length > 0 && <ul className="admin-list" aria-label="Restaurant availability">
            {rows.map((restaurant) => (
              <li key={restaurant.id} className="admin-restaurant">
                <div><h3>{restaurant.name}</h3><p>{restaurant.city} · {restaurant.cuisine}</p></div>
                <div className="admin-row-actions">
                  <span className="admin-status" data-open={restaurant.isOpen}>{restaurant.isOpen ? 'Open' : 'Closed'}</span>
                  <button type="button" className="secondary" disabled={updating !== null}
                    aria-label={`${restaurant.isOpen ? 'Close' : 'Open'} ${restaurant.name}`}
                    onClick={() => void toggle(restaurant)}>
                    {updating === restaurant.id ? 'Saving…' : restaurant.isOpen ? 'Close' : 'Open'}
                  </button>
                </div>
              </li>
            ))}
          </ul>}
        </>
      )}
    </section>
  );
}

const orderTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

export function OrdersPanel({ expired }: { expired: () => void }) {
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState<AdminOrders | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    setError('');
    adminRequest<AdminOrders>(`/orders?page=${page}`, { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setResult(value); })
      .catch((error: unknown) => { if (!controller.signal.aborted) reportError(error, expired, setError); });
    return () => controller.abort();
  }, [expired, page, reload]);

  const loading = !result && !error;
  return (
    <section className="admin-panel" aria-labelledby="orders-heading" aria-busy={loading}>
      <div className="admin-panel-heading">
        <h2 id="orders-heading">Orders</h2>
        <button className="secondary" type="button" disabled={loading} onClick={() => setReload((value) => value + 1)}>Refresh orders</button>
      </div>
      {loading && <p role="status">Loading orders…</p>}
      {error && <p className="feedback error" role="alert">{error}</p>}
      {result && (
        <>
          {!result.orders.length && <p>{page === 1 ? 'No orders yet.' : 'No orders on this page.'}</p>}
          {result.orders.length > 0 && <ul className="admin-list" aria-label="Simulated orders">
            {result.orders.map((order) => (
              <li key={order.id} className="admin-order">
                <div className="admin-order-heading">
                  <div><h3>{order.restaurant.name}</h3><p>{order.delivery_city} · <time dateTime={order.placed_at}>{orderTime.format(new Date(order.placed_at))} IST</time></p></div>
                  <div className="admin-row-actions"><span className="admin-status order-status">{order.status.toLowerCase().replaceAll('_', ' ')}</span><strong>{formatPaise(order.total_paise)}</strong></div>
                </div>
                <ul className="admin-order-items" aria-label="Order items">
                  {order.items.map(({ name, quantity }, index) => <li key={`${name}-${index}`}>{quantity} × {name}</li>)}
                </ul>
                <p className="order-id">Order {order.id}</p>
              </li>
            ))}
          </ul>}
        </>
      )}
      {(page > 1 || result?.hasMore) && <nav className="admin-pagination" aria-label="Orders pages">
        <button className="secondary" type="button" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}>Previous</button>
        <span>Page {page}</span>
        <button className="secondary" type="button" disabled={!result?.hasMore || loading} onClick={() => setPage((value) => value + 1)}>Next</button>
      </nav>}
    </section>
  );
}
