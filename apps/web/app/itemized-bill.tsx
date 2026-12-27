import { formatPaise, type GenieOrder } from '../../../src/genie-events';

type BillItem = Pick<GenieOrder['items'][number], 'dish_id' | 'name' | 'quantity' | 'unit_price_paise' | 'line_total_paise'>;

export function ItemizedBill({ items, totalPaise }: { items: BillItem[]; totalPaise: number }) {
  return <>
    <ul className="receipt-lines">
      {items.map((item) => (
        <li key={item.dish_id}>
          <div><strong>{item.name}</strong><span className="bill-quantity">{item.quantity} × {formatPaise(item.unit_price_paise)}</span></div>
          <span>{formatPaise(item.line_total_paise)}</span>
        </li>
      ))}
    </ul>
    <div className="receipt-total"><span>Total</span><strong>{formatPaise(totalPaise)}</strong></div>
  </>;
}
