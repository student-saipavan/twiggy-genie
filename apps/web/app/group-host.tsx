import { useState } from 'react';
import type { GroupHostView } from '../../../src/group-orders';
import { groupPost, groupRequest } from './group-request';

export function GroupHost({ restaurant, busy, onAdd }: {
  restaurant?: string; busy: boolean; onAdd: (suggestion: GroupHostView['suggestions'][number]) => void;
}) {
  const [group, setGroup] = useState<GroupHostView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function update(action: 'read' | 'start' | 'close') {
    setLoading(true);
    setError('');
    setNotice('');
    try {
      if (action === 'close' && group) {
        await groupRequest<void>(`/host/${group.id}`, { method: 'DELETE' });
        setGroup(null);
        setNotice('Group link closed.');
      } else {
        const result = await groupRequest<{ group: GroupHostView | null }>('/host', action === 'start' ? groupPost({}) : {});
        setGroup(result.group);
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not update the group order.');
    } finally {
      setLoading(false);
    }
  }

  const path = group ? `/group/${group.id}` : '';
  const link = path ? new URL(path, window.location.origin).href : '';
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setNotice('Group link copied.');
    } catch {
      setNotice('Select the link to copy it.');
    }
  }

  return <details className="group-host" onToggle={(event) => {
    if (event.currentTarget.open && !loading) void update('read');
  }}>
    <summary>Group order</summary>
    {loading && <p role="status">Updating group order…</p>}
    {error && <p className="feedback error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {group ? <>
      <p>Friends can suggest dishes from <strong>{group.restaurant}</strong>.</p>
      <label className="field">Share link<input readOnly value={link} onFocus={(event) => event.currentTarget.select()} /></label>
      <div className="group-actions">
        <button className="secondary" type="button" onClick={() => void copyLink()}>Copy link</button>
        <button className="secondary" type="button" disabled={loading} onClick={() => void update('read')}>Refresh suggestions</button>
        <button className="secondary" type="button" disabled={loading || busy} onClick={() => void update('close')}>Close link</button>
      </div>
      {group.suggestions.length ? <ul className="group-suggestions" aria-label="Group suggestions">
        {group.suggestions.map((suggestion) => <li key={suggestion.id}>
          <div><strong>{suggestion.quantity} × {suggestion.dish}</strong><p>{suggestion.guestName}</p></div>
          <button type="button" className="secondary" disabled={busy || loading}
            aria-label={`Add ${suggestion.dish} suggested by ${suggestion.guestName}`} onClick={() => onAdd(suggestion)}>Add</button>
        </li>)}
      </ul> : <p>No suggestions yet.</p>}
    </> : <>
      {!restaurant && <p>Add a dish first to choose a restaurant for the group.</p>}
      <button className="secondary" type="button" disabled={!restaurant || busy || loading}
        onClick={() => void update('start')}>Create group link</button>
    </>}
  </details>;
}
