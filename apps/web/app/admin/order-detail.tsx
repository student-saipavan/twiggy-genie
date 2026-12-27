import { useEffect, useRef } from 'react';
import type { AdminCustomerRef, AdminOrderDetails } from '../../../../src/admin';
import { orderStatusLabels } from '../../../../src/genie-events';
import { ItemizedBill } from '../itemized-bill';
import { activityTime, useActivityPage } from './activity-list';

export function OrderDetail({ orderId, expired, onBack, onViewCustomer }: {
  orderId: string; expired: () => void; onBack: () => void; onViewCustomer: (customer: AdminCustomerRef) => void;
}) {
  const { result, error, loading, refresh } = useActivityPage<{ order: AdminOrderDetails }>(`/orders/${orderId}`, expired);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const order = result?.order;
  const customer = order?.customer;

  return <section className="admin-panel admin-order-detail" aria-labelledby="order-detail-heading" aria-busy={loading}>
    <div className="admin-panel-heading">
      <div>
        <h2 id="order-detail-heading" ref={heading} tabIndex={-1}>Order details</h2>
        <p className="order-id">Order {orderId}</p>
      </div>
      <div className="admin-row-actions">
        <button type="button" className="secondary" onClick={onBack}>Back to orders</button>
        <button type="button" className="secondary" onClick={refresh} disabled={loading}>Refresh details</button>
      </div>
    </div>
    {loading && <p role="status">Loading order details…</p>}
    {error && <p className="feedback error" role="alert">{error}</p>}
    {order && <>
      <div className="admin-order-heading admin-order-detail-summary">
        <div>
          <h3>{order.restaurant.name}</h3>
          <p>{order.delivery_city}</p>
        </div>
        <span className="admin-status order-status" data-status={order.status}>{orderStatusLabels[order.status]}</span>
      </div>
      {customer ? (
        <div className="admin-order-customer-summary">
          <p>Customer <strong>{customer.email}</strong></p>
          <button className="secondary" type="button" onClick={() => onViewCustomer(customer)}>
            View customer activity
          </button>
        </div>
      ) : <p>Evaluation order</p>}
      <div className="admin-order-detail-grid">
        <section className="order-bill" aria-labelledby="admin-order-bill-heading">
          <h3 id="admin-order-bill-heading">Itemized bill</h3>
          <ItemizedBill items={order.items} totalPaise={order.total_paise} />
        </section>
        <section className="admin-timeline" aria-labelledby="admin-order-history-heading">
          <h3 id="admin-order-history-heading">Status timeline</h3>
          <ol className="admin-list" aria-label="Order status history">
            {order.history.map(({ status, at }) => (
              <li key={status} className="admin-restaurant" aria-current={order.status === status ? 'step' : undefined}>
                <span>{orderStatusLabels[status]}</span>
                <time dateTime={at}>{activityTime.format(new Date(at))} IST</time>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </>}
  </section>;
}
