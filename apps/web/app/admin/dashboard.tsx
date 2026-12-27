import { useEffect, useRef, useState } from 'react';
import type { AdminCustomerRef, AdminOrders, AdminRestaurant, AdminRestaurants } from '../../../../src/admin';
import { formatPaise, orderStatusLabels } from '../../../../src/genie-events';
import { cities } from '../../../../src/profile-options';
import { ActivityPager, useActivityPage } from './activity-list';
import { adminRequest, jsonRequest, reportError } from './admin-request';
import { OrderDetail } from './order-detail';

export function RestaurantPanel({ expired }: { expired: () => void }) {
  const [city, setCity] = useState('');
  const [page, setPage] = useState(1);
  const [updating, setUpdating] = useState<string | null>(null);
  const [updateError, setUpdateError] = useState('');
  const [notice, setNotice] = useState('');
  const params = new URLSearchParams({ page: String(page) });
  if (city) params.set('city', city);
  const { result, error, loading, refresh } = useActivityPage<AdminRestaurants>(`/restaurants?${params}`, expired);
  const feedbackError = updateError || error;

  function changePage(next: number) {
    setPage(next);
    setNotice('');
    setUpdateError('');
  }

  async function toggle(restaurant: AdminRestaurant) {
    setUpdating(restaurant.id);
    setNotice('');
    setUpdateError('');
    try {
      const updated = await adminRequest<{ restaurant: AdminRestaurant }>(`/restaurants/${encodeURIComponent(restaurant.id)}`,
        jsonRequest('PATCH', { isOpen: !restaurant.isOpen }));
      setNotice(`${updated.restaurant.name} is now ${updated.restaurant.isOpen ? 'open' : 'closed'}.`);
      refresh();
    } catch (error) {
      reportError(error, expired, setUpdateError);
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
          <select id="admin-city" value={city} onChange={(event) => {
            setCity(event.target.value);
            changePage(1);
          }} disabled={updating !== null}>
            <option value="">All cities</option>
            {cities.map((city) => <option key={city} value={city}>{city}</option>)}
          </select>
        </div>
      </div>
      {notice && <p className="feedback success" role="status">{notice}</p>}
      {feedbackError && <div className="admin-feedback"><p className="feedback error" role="alert">{feedbackError}</p>
        <button className="secondary" type="button" disabled={loading || updating !== null} onClick={() => {
          setUpdateError('');
          setNotice('');
          refresh();
        }}>Reload restaurants</button>
      </div>}
      {loading && <p role="status">Loading restaurants…</p>}
      {result && (
        <>
          {result.restaurants.length === 0 && <p>{page === 1 ? 'No restaurants match this city.' : 'No restaurants on this page.'}</p>}
          {result.restaurants.length > 0 && <ul className="admin-list" aria-label="Restaurant availability">
            {result.restaurants.map((restaurant) => (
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
      <ActivityPager label="Restaurant pages" page={page} hasMore={result?.hasMore}
        loading={loading || updating !== null} onPage={changePage} />
    </section>
  );
}

const orderTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

export function OrdersPanel({ expired, onViewCustomer, orderId, onSelectOrder }: {
  expired: () => void; onViewCustomer: (customer: AdminCustomerRef) => void;
  orderId: string | null; onSelectOrder: (orderId: string | null) => void;
}) {
  const [page, setPage] = useState(1);
  const heading = useRef<HTMLHeadingElement>(null);
  const { result, error, loading, refresh } = useActivityPage<AdminOrders>(`/orders?page=${page}`, expired);
  useEffect(() => { if (!orderId) heading.current?.focus(); }, [orderId]);

  if (orderId) return <OrderDetail key={orderId} orderId={orderId} expired={expired} onViewCustomer={onViewCustomer}
    onBack={() => { onSelectOrder(null); refresh(); }} />;

  return (
    <section className="admin-panel" aria-labelledby="orders-heading" aria-busy={loading}>
      <div className="admin-panel-heading">
        <h2 id="orders-heading" ref={heading} tabIndex={-1}>Orders</h2>
        <button className="secondary" type="button" disabled={loading} onClick={refresh}>Refresh orders</button>
      </div>
      {loading && <p role="status">Loading orders…</p>}
      {error && <p className="feedback error" role="alert">{error}</p>}
      {result && (
        <>
          {!result.orders.length && <p>{page === 1 ? 'No orders yet.' : 'No orders on this page.'}</p>}
          {result.orders.length > 0 && <ul className="admin-list" aria-label="Simulated orders">
            {result.orders.map(({ customer, ...order }) => (
              <li key={order.id} className="admin-order">
                <div className="admin-order-heading">
                  <div><h3>{order.restaurant.name}</h3><p>{order.delivery_city} · <time dateTime={order.placed_at}>{orderTime.format(new Date(order.placed_at))} IST</time></p></div>
                  <div className="admin-row-actions"><span className="admin-status order-status" data-status={order.status}>{orderStatusLabels[order.status]}</span><strong className="admin-order-total">{formatPaise(order.total_paise)}</strong></div>
                </div>
                {customer ? <button type="button" className="admin-order-customer"
                  aria-label={`View activity for ${customer.email}`} onClick={() => onViewCustomer(customer)}>
                  {customer.email}
                </button> : <p>Evaluation order</p>}
                <ul className="admin-order-items" aria-label="Order items">
                  {order.items.map(({ name, quantity }, index) => <li key={`${name}-${index}`}>{quantity} × {name}</li>)}
                </ul>
                <button type="button" className="admin-order-customer admin-order-reference" onClick={() => onSelectOrder(order.id)}>
                  Order {order.id}
                </button>
              </li>
            ))}
          </ul>}
        </>
      )}
      <ActivityPager label="Orders pages" page={page} hasMore={result?.hasMore} loading={loading} onPage={setPage} />
    </section>
  );
}
