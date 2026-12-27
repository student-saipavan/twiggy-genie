'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { formatPaise } from '../../../../../src/genie-events';
import type { GroupMenu } from '../../../../../src/group-orders';
import { allergenLabels } from '../../../../../src/profile-options';
import { groupPost, groupRequest } from '../../group-request';

export function GroupGuest({ id }: { id: string }) {
  const [menu, setMenu] = useState<GroupMenu | null>(null);
  const [dishId, setDishId] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    groupRequest<GroupMenu>(`/${encodeURIComponent(id)}`, { signal: controller.signal })
      .then((menu) => { if (!controller.signal.aborted) setMenu(menu); })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Could not load the group.');
      });
    return () => controller.abort();
  }, [id]);

  const dish = menu?.dishes.find((entry) => entry.id === dishId);
  async function suggest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dish || pending) return;
    const data = new FormData(event.currentTarget);
    setError('');
    setSaved(false);
    setPending(true);
    try {
      await groupRequest(`/${encodeURIComponent(id)}/suggestions`, groupPost({
        dishId, quantity: Number(data.get('quantity')), guestName: data.get('name'),
      }));
      setSaved(true);
      setDishId('');
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not send the suggestion.');
    } finally {
      setPending(false);
    }
  }
  return <>
    {!menu && !error && <p role="status">Loading the group menu…</p>}
    {error && <p className="feedback error" role="alert">{error}</p>}
    {saved && <p className="feedback success" role="status">Suggestion sent to the host.</p>}
    {menu && <>
      <p><strong>{menu.restaurant}</strong> · {menu.city}</p>
      {menu.dishes.length ? <form onSubmit={suggest}>
        <label className="field">Your name<input name="name" required maxLength={40} /></label>
        <div className="field">
          <label htmlFor="group-dish">Dish</label>
          <select id="group-dish" value={dishId} onChange={(event) => { setDishId(event.target.value); setSaved(false); }} required>
            <option value="">Choose a dish</option>
            {menu.dishes.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} · {formatPaise(entry.pricePaise)}</option>)}
          </select>
        </div>
        {dish && <p>{dish.allergens.length ? `Contains ${dish.allergens.map((name) => allergenLabels[name as keyof typeof allergenLabels] ?? name).join(', ')}` : 'No allergens listed'}</p>}
        <label className="field">Quantity<input name="quantity" type="number" min={1} max={20} defaultValue={1} required /></label>
        <button className="primary" type="submit" disabled={!dish || pending}>Send suggestion</button>
      </form> : <p>No dishes are currently available for this group.</p>}
    </>}
  </>;
}
