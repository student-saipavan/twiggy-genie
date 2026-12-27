import express from 'express';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import type { PrismaClient } from '../../../src/generated/prisma/client.js';
import { applyGenieEvent, isFinalOrderStatus, type GenieEvent, type GenieTurn } from '../../../src/genie-events.js';
import { accountMcpAuthorization } from '../accounts/sessions.js';
import { orderId, trackOrder, type OrderClock } from '../commerce/orders.js';
import { ownedGroupSuggestion } from '../groups/routes.js';
import { accepted, ApiError, apiErrors, authenticated, jsonBody, noStore, requireJson, requireOrigin } from '../http.js';
import { claimConversation, conversationHistory } from './conversation.js';
import { genieMcp } from './mcp-client.js';
import type { GenieInterpreter } from './model.js';
import { findUsualDish } from './order-memory.js';
import { runGenieTurn } from './turn.js';
import type { WeatherForCity } from './weather.js';

const chatInput = z.strictObject({
  text: z.string().trim().min(1).max(1_000), approval_id: z.uuidv4().optional(), group_suggestion_id: z.uuidv4().optional(),
});

export function genieRoutes(db: PrismaClient, options: {
  webOrigins: readonly string[]; clock: OrderClock; interpret?: GenieInterpreter; weatherForCity: WeatherForCity;
}) {
  const router = express.Router();
  router.use(noStore);

  function connect(request: express.Request, signal: AbortSignal, emit: (event: GenieEvent) => void) {
    const authorization = accountMcpAuthorization(request);
    if (!authorization) throw new ApiError(401, 'AUTH_REQUIRED', 'Sign in to use Genie.');
    const url = new URL(`http://127.0.0.1:${request.socket.localPort}/mcp`);
    return genieMcp(url, authorization, signal, emit);
  }

  router.get('/cart', async (request, response) => {
    await authenticated(db, request);
    const client = connect(request, AbortSignal.timeout(8_000), () => {});
    try {
      response.json(await client.call('view_cart'));
    } finally {
      await client.close();
    }
  });

  router.get('/history', async (request, response) => {
    response.json(await conversationHistory(db, await authenticated(db, request), options.clock));
  });

  router.get('/orders/:id/events', requireOrigin(options.webOrigins), async (request, response) => {
    const session = await authenticated(db, request);
    const id = accepted(orderId, request.params.id);
    let order = await trackOrder(db, session, id, options.clock);
    if (response.destroyed) return;

    const disconnect = new AbortController();
    const onClose = () => disconnect.abort();
    response.once('close', onClose);
    const signal = AbortSignal.any([disconnect.signal, AbortSignal.timeout(55_000)]);
    response.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
    response.flushHeaders();

    try {
      response.write(`retry: 1000\ndata: ${JSON.stringify(order)}\n\n`);
      let lastWriteAt = Date.now();
      while (!isFinalOrderStatus(order.status) && !signal.aborted) {
        await delay(1_000, undefined, { signal });
        const next = await trackOrder(db, session, id, options.clock);
        if (signal.aborted) break;
        if (next.status !== order.status) {
          await authenticated(db, request);
          if (signal.aborted) break;
          order = next;
          response.write(`data: ${JSON.stringify(order)}\n\n`);
          lastWriteAt = Date.now();
        } else if (Date.now() - lastWriteAt >= 15_000) {
          response.write(': keep-alive\n\n');
          lastWriteAt = Date.now();
        }
      }
    } catch (error) {
      if (!signal.aborted && !(error instanceof ApiError)) {
        console.warn('Genie order updates were interrupted', { kind: error instanceof Error ? error.name : 'UnknownError' });
      }
    } finally {
      response.off('close', onClose);
      if (!response.destroyed) response.end();
    }
  });

  router.post('/chat', requireOrigin(options.webOrigins), requireJson, jsonBody, async (request, response) => {
    const { user } = await authenticated(db, request);
    const input = accepted(chatInput, request.body);
    const conversation = await claimConversation(db, user);
    const disconnect = new AbortController();
    const onClose = () => disconnect.abort();
    response.once('close', onClose);
    const signal = AbortSignal.any([disconnect.signal, AbortSignal.timeout(55_000)]);
    const sentAt = options.clock().toISOString();
    let turn: GenieTurn = { user: input.text, assistant: '', tools: [], sentAt };
    const emit = (event: GenieEvent) => {
      if ((event.type === 'delta' || event.type === 'error') && !turn.replyAt) {
        event = { ...event, sentAt, replyAt: options.clock().toISOString() };
      }
      turn = applyGenieEvent(turn, event);
      if (!disconnect.signal.aborted && !response.writableEnded) response.write(`${JSON.stringify(event)}\n`);
    };
    const client = connect(request, signal, emit);
    response.set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' });
    response.flushHeaders();
    let usage = { input_tokens: 0, output_tokens: 0 };
    try {
      usage = await runGenieTurn(input, conversation.state, client.call, emit, {
        ...options, signal, defaultBudgetPaise: user.profile.budget * 100,
        city: user.profile.city,
        usualDish: (restaurant) => findUsualDish(db, user, options.clock(), restaurant),
        groupSuggestion: (id) => ownedGroupSuggestion(db, id, user.id, options.clock()),
      });
    } catch (error) {
      if (!disconnect.signal.aborted) {
        if (!(error instanceof ApiError)) console.error('Twiggy Genie turn failed', { kind: error instanceof Error ? error.name : 'UnknownError' });
        emit({ type: 'error', message: error instanceof ApiError ? error.message : 'Genie could not finish that request. Check your cart and try again.' });
      }
    } finally {
      try {
        if (disconnect.signal.aborted) {
          turn.error ??= 'The reply was interrupted. Review your cart before continuing.';
          turn.replyAt ??= options.clock().toISOString();
          turn.tools = turn.tools.map((tool) => tool.status === 'running' ? { ...tool, status: 'error' } : tool);
        }
        await conversation.release(turn);
      } catch (error) {
        console.error('Twiggy Genie could not save the conversation', { kind: error instanceof Error ? error.name : 'UnknownError' });
        emit({ type: 'preview', preview: null });
        emit({ type: 'error', message: 'Genie could not save this turn. Review your cart before continuing.' });
      }
      await client.close();
      emit({ type: 'done', usage });
      response.off('close', onClose);
      response.end();
    }
  });
  router.use(apiErrors('GENIE_UNAVAILABLE', 'Genie is unavailable. Try again.'));
  return router;
}
