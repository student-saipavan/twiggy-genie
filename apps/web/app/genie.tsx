'use client';

import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from 'react';
import {
  applyGenieEvent, formatPaise, isFinalOrderStatus, maxDishQuantity, orderStatusLabels, type GenieCart, type GenieChatTurn, type GenieEvent, type GenieHistory,
  type GenieOrder, type GeniePreview, type GenieSuggestion, type GenieTool,
} from '../../../src/genie-events';
import { allergenLabels, dietLabels, type ProfileView } from '../../../src/profile-options';
import { recommendationLabels } from '../../../src/dish-ranking';
import { useGenieVoice } from './genie-voice';
import { GroupHost } from './group-host';
import type { GroupHostView } from '../../../src/group-orders';
import { ItemizedBill } from './itemized-bill';

type OrderUpdate = { order: GenieOrder; trackingUnavailable?: boolean };

const toolNames: Record<GenieTool, string> = {
  search_restaurants: 'Search restaurants', get_menu: 'Read menu', add_to_cart: 'Update cart', view_cart: 'Read cart',
  preview_order: 'Preview order', place_order: 'Confirm checkout', track_order: 'Track order', cancel_order: 'Cancel order',
};
const prompts = [
  { label: 'Spicy under ₹300', text: 'Show me spicy food under ₹300' },
  { label: 'Vegetarian dishes', text: 'Show me vegetarian options' },
  { label: 'Browse desserts', text: 'Show me desserts' },
  { label: 'Meal ideas for now', text: 'Suggest a meal for now' },
];
const dishDiet = { veg: 'Vegetarian', egg: 'Contains egg', nonveg: 'Non-vegetarian' };
const orderStages = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;
const messageTime = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
const messageDate = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' });

function allergenName(value: string) {
  return allergenLabels[value as keyof typeof allergenLabels] ?? value.replaceAll('_', ' ');
}

function ChatTime({ value }: { value?: string }) {
  if (!value) return null;
  const date = new Date(value);
  const label = `${messageTime.format(date)} IST`;
  return <time className="genie-message-time" dateTime={value} title={`${messageDate.format(date)}, ${label}`}>{label}</time>;
}

function DishOption({ dish, index, busy, add }: { dish: GenieSuggestion; index: number; busy: boolean; add?: (quantity: number, keyboard: boolean) => void }) {
  const [quantity, setQuantity] = useState(dish.quantity ?? 1);
  const hasMetrics = dish.prep_minutes !== undefined || dish.rating !== undefined || dish.eta_minutes !== null;
  const price = formatPaise(dish.price_paise);
  const position = dish.position ?? index + 1;
  const total = formatPaise(quantity * dish.price_paise);
  return <li className="dish-option">
    <div className="dish-option-heading">
      {dish.recommendation && <strong className="dish-recommendation">{recommendationLabels[dish.recommendation]}</strong>}
      <h2>{dish.name}</h2>
      <p>{dish.restaurant}</p>
    </div>
    {hasMetrics && <dl className="dish-metrics">
      {dish.eta_minutes !== null && <div><dt>Est. delivery</dt><dd>{dish.eta_minutes} min</dd></div>}
      {dish.prep_minutes !== undefined && <div className="prep-metric"><dt>Prep time</dt><dd>{dish.prep_minutes} min</dd></div>}
      {dish.rating !== undefined && <div className="rating-metric"><dt>Dish rating</dt><dd>{dish.rating.toFixed(1)}<span>/5</span></dd></div>}
    </dl>}
    <p className="dish-restrictions">
      <span className="dish-diet-label">{dishDiet[dish.veg_type]}</span>
      <span>{dish.allergens.length ? `Contains ${dish.allergens.map(allergenName).join(', ')}` : 'No allergens listed'}</span>
    </p>
    <div className="dish-action">
      <strong>{price}{add && quantity > 1 && <small> each</small>}</strong>
      {add && <>
        <div className="dish-quantity" role="group" aria-label={`Quantity for ${dish.name}, option ${position}`}>
          <span aria-hidden="true">Quantity</span>
          <div className="quantity-stepper">
            <button type="button" aria-label={`Decrease ${dish.name} quantity`} disabled={busy || quantity <= 1}
              onClick={() => setQuantity((count) => Math.max(1, count - 1))}>−</button>
            <span aria-live="polite" aria-atomic="true"><span className="sr-only">Quantity </span>{quantity}</span>
            <button type="button" aria-label={`Increase ${dish.name} quantity`} disabled={busy || quantity >= maxDishQuantity}
              onClick={() => setQuantity((count) => Math.min(maxDishQuantity, count + 1))}>+</button>
          </div>
        </div>
        <button type="button" className="secondary dish-add" disabled={busy}
          aria-label={`Add ${quantity > 1 ? `${quantity} portions of ` : ''}${dish.name}, ${total}, option ${position}`}
          onClick={(event) => add(quantity, event.detail === 0)}>{quantity > 1 ? `Add ${total}` : 'Add'}</button>
      </>}
    </div>
  </li>;
}

async function readStream(body: ReadableStream<Uint8Array>, onEvent: (event: GenieEvent) => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let completed = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line) as GenieEvent;
        if (event.type === 'done') completed = true;
        onEvent(event);
      }
    }
    if (!completed) throw new Error('The connection ended early. Check your cart before trying again.');
  } finally {
    reader.releaseLock();
  }
}

function Preview({ preview, busy, send, sectionRef }: {
  preview: GeniePreview; busy: boolean; send: (message: string) => void; sectionRef: RefObject<HTMLElement | null>;
}) {
  const second = preview.approval_step === 'second';
  const total = formatPaise(preview.total_paise);
  return (
    <section className={`checkout-preview${second ? ' checkout-second' : ''}`} ref={sectionRef} tabIndex={-1}
      aria-label={second ? 'Second confirmation' : 'Order preview'}>
      <div className="preview-heading">
        <div>
          <h2>{second ? `Confirm ${total} again` : 'Order preview'}</h2>
          <p>{preview.restaurant.name}</p>
        </div>
        {!second && <strong>{total}</strong>}
      </div>
      {second && <p className="preview-warning">First approval received. Confirm again to place this order.</p>}
      <ul className="receipt-lines">
        {preview.items.map((item) => <li key={item.dish_id}><span>{item.quantity} × {item.name}</span><span>{formatPaise(item.line_total_paise)}</span></li>)}
      </ul>
      <dl className="preview-meta">
        <div><dt>Deliver to</dt><dd>{preview.delivery_address ? `${preview.delivery_address}, ${preview.delivery_city}` : preview.delivery_city}</dd></div>
        {preview.eta_minutes !== null && <div><dt>Estimated delivery</dt><dd>{preview.eta_minutes} min</dd></div>}
      </dl>
      {!second && <div className="receipt-total"><span>Total</span><strong>{total}</strong></div>}
      <div className="preview-actions">
        <button type="button" className="primary" disabled={busy} onClick={() => send('yes')}>{second ? 'Yes, confirm again' : 'Yes, confirm preview'}</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => send('not yet')}>Not yet</button>
      </div>
    </section>
  );
}

function OrderCard({ order, trackingUnavailable }: OrderUpdate) {
  const [billOpen, setBillOpen] = useState(false);
  const billId = useId();
  const total = formatPaise(order.total_paise);

  return (
    <section className="genie-order" aria-label="Order tracking" data-status={order.status}>
      <div className="order-card-heading">
        <div><h2>{order.restaurant.name}</h2><span>{total}</span></div>
        <strong className="order-state" role="status">{orderStatusLabels[order.status]}</strong>
      </div>
      {order.status !== 'CANCELLED' && (
        <ol className="order-progress" aria-label="Delivery progress">{orderStages.map((stage) => (
          <li key={stage} aria-current={order.status === stage ? 'step' : undefined}
            data-reached={order.history.some(({ status }) => status === stage)}>
            <span className="order-stage-marker" aria-hidden="true" />{orderStatusLabels[stage]}
          </li>
        ))}</ol>
      )}
      {!isFinalOrderStatus(order.status) && <span className="order-tracking-note">
        {trackingUnavailable ? 'Live updates paused. Ask Genie to track your order.' : 'Updates automatically'}
      </span>}
      <span className="order-id">Order {order.id}</span>
      {order.status === 'DELIVERED' && (
        <>
          <button type="button" className="secondary order-bill-toggle" aria-expanded={billOpen} aria-controls={billId}
            onClick={() => setBillOpen((open) => !open)}>{billOpen ? 'Hide bill' : 'View bill'}</button>
          <section className="order-bill" id={billId} aria-labelledby={`${billId}-heading`} hidden={!billOpen}>
            <h3 id={`${billId}-heading`}>Itemized bill</h3>
            <ItemizedBill items={order.items} totalPaise={order.total_paise} />
          </section>
        </>
      )}
    </section>
  );
}

function CartPanel({ cart, busy, expanded, error, send, close, dismiss, showPreview, onGroupAdd }: {
  cart: GenieCart | null; busy: boolean; expanded: boolean; error: string | null; send: (message: string) => void;
  close: () => void; dismiss: () => void; showPreview?: () => void;
  onGroupAdd: (suggestion: GroupHostView['suggestions'][number]) => void;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const itemCount = cart?.items.reduce((sum, { quantity }) => sum + quantity, 0) ?? 0;
  useEffect(() => {
    if (expanded) closeButton.current?.focus();
  }, [expanded]);

  return (
    <aside className={`genie-cart ${expanded ? 'cart-expanded' : ''}`} id="genie-cart" aria-label="Your cart"
      onKeyDown={(event) => {
        if (expanded && event.key === 'Escape') {
          event.preventDefault();
          close();
        }
      }}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (expanded && !event.currentTarget.contains(next) && next?.id !== 'genie-cart-toggle') dismiss();
      }}>
      <header>
        <div className="cart-heading"><h2>Your cart</h2>
          {itemCount > 0 && <span className="cart-count">{itemCount} {itemCount === 1 ? 'item' : 'items'}</span>}
          <button type="button" className="secondary cart-close" ref={closeButton} onClick={close}>Close</button>
        </div>
        {cart?.eta_minutes !== null && cart?.eta_minutes !== undefined && <p>Estimated delivery in {cart.eta_minutes} min</p>}
      </header>
      {cart?.restaurant && <p className="cart-restaurant">{cart.restaurant.name}</p>}
      {error && <p className="genie-note" role="alert">{error}</p>}
      {cart?.items.length ? (
        <ul className="cart-lines">
          {cart.items.map(({ dish, quantity, line_total_paise }) => (
            <li key={dish.id}>
              <div>
                <strong>{dish.name}</strong>
                <span className="cart-diet">{dishDiet[dish.veg_type]}</span>
              </div>
              <div className="cart-line-bottom">
                <div className="quantity-stepper" role="group" aria-label={`Quantity for ${dish.name}`}>
                  <button type="button" aria-label={`Decrease ${dish.name} quantity`} disabled={busy}
                    onClick={() => send(`Set ${dish.name} quantity to ${quantity - 1}`)}>−</button>
                  <span>{quantity}</span>
                  <button type="button" aria-label={`Increase ${dish.name} quantity`} disabled={busy || quantity >= maxDishQuantity}
                    onClick={() => send(`Set ${dish.name} quantity to ${quantity + 1}`)}>+</button>
                </div>
                <span>{formatPaise(line_total_paise)}</span>
              </div>
            </li>
          ))}
        </ul>
      ) : <div className="cart-empty">{cart
        ? <><strong>No dishes yet</strong><p>Choose a dish in chat to see it here.</p></>
        : <p>{error ? 'Cart will refresh after your next message.' : 'Loading your cart…'}</p>}</div>}
      {cart?.issues.map((issue) => <p className="genie-note" key={`${issue.code}-${issue.dish_id ?? ''}`}>{issue.message}</p>)}
      {cart && <div className="cart-total"><span>Total</span><strong>{formatPaise(cart.total_paise)}</strong></div>}
      {Boolean(cart?.items.length) && (
        <button type="button" className={showPreview ? 'secondary cart-review' : 'primary'} disabled={busy}
          onClick={showPreview ?? (() => send('Review my cart'))}>{showPreview ? 'Go to preview' : 'Review order'}</button>
      )}
      <GroupHost restaurant={cart?.restaurant?.is_open ? cart.restaurant.name : undefined} busy={busy} onAdd={onGroupAdd} />
    </aside>
  );
}

export function Genie({ profile, active }: { profile: ProfileView; active: boolean }) {
  const [turns, setTurns] = useState<GenieChatTurn[]>([]);
  const [historyStatus, setHistoryStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const [draft, setDraft] = useState('');
  const [cart, setCart] = useState<GenieCart | null>(null);
  const [cartError, setCartError] = useState<string | null>(null);
  const [preview, setPreview] = useState<GeniePreview | null>(null);
  const [cartExpanded, setCartExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [orderUpdates, setOrderUpdates] = useState<Partial<Record<string, OrderUpdate>>>({});
  const stream = useRef<AbortController | null>(null);
  const orderStreams = useRef(new Map<string, EventSource>());
  const cartRefresh = useRef<AbortController | null>(null);
  const nextTurn = useRef(0);
  const scrollArea = useRef<HTMLDivElement>(null);
  const latestOptions = useRef<HTMLUListElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const focusAfterChoice = useRef(false);
  const cartToggle = useRef<HTMLButtonElement>(null);
  const previewSection = useRef<HTMLElement>(null);
  const profileKey = JSON.stringify(profile);
  const voice = useGenieVoice(active, (transcript) => {
    setDraft((existing) => [existing.trimEnd(), transcript].filter(Boolean).join(' ').slice(0, 1_000));
    composer.current?.focus({ preventScroll: true });
  });

  useEffect(() => {
    const subscriptions = orderStreams.current;
    return () => {
      stream.current?.abort();
      cartRefresh.current?.abort();
      subscriptions.forEach((source) => source.close());
      subscriptions.clear();
    };
  }, []);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    cartRefresh.current = controller;
    fetch('/api/genie/cart', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not load your cart.');
        const updated = await response.json() as GenieCart;
        if (!controller.signal.aborted) {
          setCart(updated);
          setCartError(null);
          setPreview((existing) => existing?.cart_version === updated.version && !updated.issues.length ? existing : null);
        }
      })
      .catch(() => { if (!controller.signal.aborted) setCartError('Could not load your cart.'); });
    return () => controller.abort();
  }, [active, profileKey]);

  useEffect(() => {
    const thread = scrollArea.current;
    if (!active || !thread) return;
    if (!preview && latestOptions.current) {
      const top = latestOptions.current.getBoundingClientRect().top - thread.getBoundingClientRect().top;
      thread.scrollTop += top - 8;
      return;
    }
    const showLatest = () => { thread.scrollTop = thread.scrollHeight; };
    showLatest();
    if (!preview) return;
    const observer = new ResizeObserver(showLatest);
    observer.observe(thread);
    return () => observer.disconnect();
  }, [active, turns, preview]);

  useEffect(() => {
    if (!active || busy || !focusAfterChoice.current) return;
    focusAfterChoice.current = false;
    if (document.activeElement === document.body) (previewSection.current ?? composer.current)?.focus({ preventScroll: true });
  }, [active, busy]);

  const updateOrder = useCallback((order: GenieOrder) => {
    const { id } = order;
    if (isFinalOrderStatus(order.status)) {
      orderStreams.current.get(id)?.close();
      orderStreams.current.delete(id);
    }
    setOrderUpdates((updates) => {
      const previous = updates[id]?.order;
      return previous && previous.history.length > order.history.length ? updates : { ...updates, [id]: { order } };
    });
  }, []);

  const followOrder = useCallback((order: GenieOrder) => {
    updateOrder(order);
    const { id } = order;
    if (isFinalOrderStatus(order.status) || orderStreams.current.has(id)) return;

    const source = new EventSource(`/api/genie/orders/${encodeURIComponent(id)}/events`);
    orderStreams.current.set(id, source);
    source.onmessage = (event) => {
      if (orderStreams.current.get(id) === source) updateOrder(JSON.parse(event.data) as GenieOrder);
    };
    source.onerror = () => {
      if (orderStreams.current.get(id) !== source || source.readyState !== EventSource.CLOSED) return;
      orderStreams.current.delete(id);
      setOrderUpdates((updates) => ({ ...updates, [id]: { order: updates[id]?.order ?? order, trackingUnavailable: true } }));
    };
  }, [updateOrder]);

  useEffect(() => {
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    async function loadHistory() {
      try {
        const response = await fetch('/api/genie/history', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Could not load your chat history.');
        const history = await response.json() as GenieHistory;
        if (controller.signal.aborted) return;
        if (history.busy) {
          retry = setTimeout(loadHistory, 500);
          return;
        }
        nextTurn.current = history.turns.at(-1)?.id ?? 0;
        setTurns(history.turns);
        setPreview(history.preview);
        for (const { order } of history.turns) {
          if (order) followOrder(order);
        }
        setHistoryStatus('ready');
      } catch {
        if (!controller.signal.aborted) setHistoryStatus('error');
      }
    }
    void loadHistory();
    return () => {
      controller.abort();
      clearTimeout(retry);
    };
  }, [followOrder, historyAttempt]);

  async function send(message: string, groupSuggestionId?: string) {
    const text = message.trim();
    if (!text || stream.current || historyStatus !== 'ready') return;
    const controller = new AbortController();
    stream.current = controller;
    cartRefresh.current?.abort();
    const id = ++nextTurn.current;
    const approvalId = preview?.approval_id;
    voice.beforeSend();
    setDraft('');
    setBusy(true);
    setTurns((items) => [...items, { id, user: text, assistant: '', tools: [], sentAt: new Date().toISOString() }]);
    const update = (event: GenieEvent) => setTurns((items) => {
      const turn = items.at(-1);
      if (!turn || turn.id !== id) return items;
      const next = applyGenieEvent(turn, event);
      return next === turn ? items : [...items.slice(0, -1), next];
    });

    try {
      const response = await fetch('/api/genie/chat', {
        method: 'POST', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
        body: JSON.stringify({
          text,
          ...(groupSuggestionId ? { group_suggestion_id: groupSuggestionId } : approvalId ? { approval_id: approvalId } : {}),
        }),
      });
      if (!response.ok || !response.body || !response.headers.get('Content-Type')?.startsWith('application/x-ndjson')) {
        const rejection = await response.json().catch(() => null);
        throw new Error(rejection?.error?.message ?? 'Could not reach Genie. Try again.');
      }
      let spokenReply = '';
      let spokenDetails = '';
      let spokenError = '';
      await readStream(response.body, (event) => {
        update(event);
        if (event.type === 'delta') spokenReply += event.text;
        if (event.type === 'error') spokenError = event.message;
        if (event.type === 'cart') { setCart(event.cart); setCartError(null); }
        if (event.type === 'preview') {
          setPreview(event.preview);
          spokenDetails = event.preview ? `In your order: ${event.preview.items.map(({ name, quantity }) => `${quantity} of ${name}`).join(', ')}.` : '';
        }
        if (event.type === 'suggestions') {
          spokenDetails = event.suggestions.map(({ name, restaurant, price_paise, position }, index) =>
            `Option ${position ?? index + 1}: ${name} from ${restaurant}, ${formatPaise(price_paise)}.`).join(' ');
        }
        if (event.type === 'order') followOrder(event.order);
      });
      if (!controller.signal.aborted) voice.speak(spokenError || `${spokenDetails} ${spokenReply}`.trim());
    } catch (error) {
      if (!controller.signal.aborted) {
        setPreview(null);
        update({ type: 'error', message: error instanceof Error ? error.message : 'Could not reach Genie.', replyAt: new Date().toISOString() });
      }
    } finally {
      if (stream.current === controller) { stream.current = null; setBusy(false); }
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (voice.micState === 'idle') void send(draft);
  }

  function composerKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (voice.micState === 'idle') void send(draft);
    }
  }

  function closeCart() {
    setCartExpanded(false);
    cartToggle.current?.focus();
  }

  function showPreview() {
    setCartExpanded(false);
    previewSection.current?.focus({ preventScroll: true });
    previewSection.current?.scrollIntoView({ block: 'nearest' });
  }

  const itemCount = cart?.items.reduce((sum, { quantity }) => sum + quantity, 0) ?? 0;
  const controlsDisabled = busy || historyStatus !== 'ready';
  const micLabel = voice.micState === 'idle' ? 'Start microphone' : 'Stop microphone';
  const voiceStatus = voice.micState === 'listening' ? 'Listening…' : voice.micState === 'stopping' ? 'Finishing dictation…'
    : voice.notice || (voice.capabilities && !voice.capabilities.mic
      ? 'Microphone dictation is unavailable in this browser. You can still type.'
      : voice.capabilities && !voice.capabilities.speech ? 'Spoken replies are unavailable in this browser.' : '');
  return (
    <main id="genie-main" tabIndex={-1} className="genie-layout" hidden={!active}>
      <section className="genie-chat" aria-label="Chat with Genie">
        <header className="genie-header">
          <div>
            <h1>Chat with Genie</h1>
            <ul className="genie-preferences" aria-label="Ordering preferences">
              <li>{profile.city}</li><li>{dietLabels[profile.diet]}</li>
              {profile.allergens.length > 0 && <li>Avoids {profile.allergens.map(allergenName).join(', ')}</li>}
            </ul>
          </div>
          <button type="button" className="secondary cart-toggle" id="genie-cart-toggle" ref={cartToggle}
            aria-controls="genie-cart" aria-expanded={cartExpanded}
            onClick={() => cartExpanded ? closeCart() : setCartExpanded(true)}>Cart{itemCount > 0 ? ` (${itemCount})` : ''}</button>
        </header>
        <div className="genie-thread" ref={scrollArea} role="log" aria-label="Conversation" aria-busy={busy || historyStatus === 'loading'}>
          {historyStatus === 'loading' && <p className="genie-thinking" role="status">Loading your conversation…</p>}
          {historyStatus === 'error' && <div className="genie-welcome">
              <p className="feedback error" role="alert">Could not load your conversation.</p>
            <button type="button" className="secondary" onClick={() => {
              setHistoryStatus('loading');
              setHistoryAttempt((attempt) => attempt + 1);
            }}>Retry</button>
          </div>}
          {historyStatus === 'ready' && !turns.length && (
            <div className="genie-welcome genie-welcome-start">
              <h2>What are you craving?</h2>
              <p>Ask for a dish, set a budget, or tell Genie when you need it delivered.</p>
              <div className="genie-prompts">{prompts.map((prompt) =>
                <button key={prompt.text} type="button" onClick={() => void send(prompt.text)} disabled={busy}>
                  {prompt.label}<span aria-hidden="true"> ↗</span>
                </button>,
              )}</div>
            </div>
          )}
          {turns.map((turn) => (
            <article className="genie-turn" key={turn.id}>
              <p className="genie-user"><span className="sr-only">You: </span>{turn.user}<ChatTime value={turn.sentAt} /></p>
              {turn.assistant && <p className="genie-answer"><span className="sr-only">Genie: </span>{turn.assistant}<ChatTime value={turn.replyAt} /></p>}
              {turn.weatherSource === 'open-meteo' && <a className="genie-note" href="https://open-meteo.com/"
                target="_blank" rel="noreferrer">Weather by Open-Meteo</a>}
              {turn.weatherSource === 'met-norway' && <a className="genie-note" href="https://api.met.no/doc/License"
                target="_blank" rel="noreferrer">Forecast by MET Norway</a>}
              {turn.tools.length > 0 && (
                <details className="tool-trace">
                  <summary>{turn.tools.length} tool {turn.tools.length === 1 ? 'call' : 'calls'}</summary>
                  <ul>{turn.tools.map((tool) => <li key={tool.id} title={tool.name}><span>{toolNames[tool.name]}</span>
                    <span className={`tool-status tool-${tool.status}`}>{tool.status === 'running' ? 'Running' : tool.status === 'done' ? 'Done' : 'Blocked'}</span>
                  </li>)}</ul>
                </details>
              )}
              {turn.error && <p className="genie-note" role="alert">{turn.error}{!turn.assistant && <ChatTime value={turn.replyAt} />}</p>}
              {turn.suggestions && <ul className="dish-options" aria-label="Suggested dishes"
                ref={turn.id === turns.at(-1)?.id ? latestOptions : undefined}>{turn.suggestions.map((dish, index) => (
                <DishOption key={dish.dish_id} dish={dish} index={index} busy={busy}
                  add={turn.id === turns.at(-1)?.id ? (quantity, keyboard) => {
                    focusAfterChoice.current = keyboard;
                    const portion = quantity === (dish.quantity ?? 1) ? '' : ` quantity ${quantity}`;
                    void send(`Add option ${dish.position ?? index + 1}${portion}`);
                  } : undefined} />
              ))}</ul>}
              {turn.order && <OrderCard {...(orderUpdates[turn.order.id] ?? { order: turn.order })} />}
            </article>
          ))}
          {preview && <Preview preview={preview} busy={busy} sectionRef={previewSection} send={(text) => void send(text)} />}
          {busy && <p className="genie-thinking" role="status">Genie is working…</p>}
        </div>
        <form className="genie-composer" onSubmit={submit}>
          <div className="genie-composer-toolbar">
            <label htmlFor="genie-message">Message Genie</label>
            <div className="genie-voice-actions">
              <button type="button" className="secondary genie-voice-button" aria-label={micLabel} title={micLabel}
                disabled={!voice.capabilities?.mic || controlsDisabled || voice.micState === 'stopping'} onClick={voice.toggleMic}>
                <span className={voice.micState === 'idle' ? 'genie-mic-icon' : 'genie-mic-stop'} aria-hidden="true" />
              </button>
              <button type="button" className="secondary genie-voice-button" aria-label="Read replies"
                title={voice.speaksReplies ? 'Turn off spoken replies' : 'Turn on spoken replies'}
                aria-pressed={voice.speaksReplies} disabled={!voice.capabilities?.speech} onClick={voice.toggleReplies}>
                <span className="genie-speaker-icon" aria-hidden="true" />
              </button>
            </div>
          </div>
          <textarea id="genie-message" ref={composer} value={draft} onChange={(event) => setDraft(event.target.value)} disabled={historyStatus !== 'ready'}
            onKeyDown={composerKey} rows={1} maxLength={1_000} placeholder="What would you like?" />
          <button className="primary" type="submit" disabled={controlsDisabled || voice.micState !== 'idle' || !draft.trim()}>Send</button>
          {voiceStatus && <p className="genie-voice-status" role="status">{voiceStatus}</p>}
        </form>
      </section>
      <CartPanel cart={cart} busy={controlsDisabled} expanded={cartExpanded} error={cartError} close={closeCart} dismiss={() => setCartExpanded(false)}
        showPreview={preview ? showPreview : undefined}
        send={(text) => { setCartExpanded(false); void send(text); }}
        onGroupAdd={({ id, dish, quantity }) => {
          setCartExpanded(false);
          void send(`Add ${quantity} × ${dish} from my group suggestions`, id);
        }} />
    </main>
  );
}
