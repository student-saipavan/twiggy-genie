import express from 'express';
import { z } from 'zod';
import type { PrismaClient } from '../../../src/generated/prisma/client.js';
import type { GenieEvent } from '../../../src/genie-events.js';
import { accountMcpAuthorization } from '../accounts/sessions.js';
import type { OrderClock } from '../commerce/orders.js';
import { accepted, ApiError, apiErrors, authenticated, jsonBody, noStore, requireJson, requireOrigin } from '../http.js';
import { claimConversation } from './conversation.js';
import { genieMcp } from './mcp-client.js';
import type { GenieInterpreter } from './model.js';
import { runGenieTurn } from './turn.js';

const chatInput = z.strictObject({ text: z.string().trim().min(1).max(1_000), approval_id: z.uuidv4().optional() });

export function genieRoutes(db: PrismaClient, options: {
  webOrigins: readonly string[]; clock: OrderClock; interpret?: GenieInterpreter;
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

  router.post('/chat', requireOrigin(options.webOrigins), requireJson, jsonBody, async (request, response) => {
    const { user } = await authenticated(db, request);
    const input = accepted(chatInput, request.body);
    const conversation = await claimConversation(db, user.id);
    const disconnect = new AbortController();
    const onClose = () => disconnect.abort();
    response.once('close', onClose);
    const signal = AbortSignal.any([disconnect.signal, AbortSignal.timeout(55_000)]);
    const emit = (event: GenieEvent) => {
      if (!disconnect.signal.aborted && !response.writableEnded) response.write(`${JSON.stringify(event)}\n`);
    };
    const client = connect(request, signal, emit);
    response.set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' });
    response.flushHeaders();
    let usage = { input_tokens: 0, output_tokens: 0 };
    try {
      usage = await runGenieTurn(input, conversation.state, client.call, emit, { ...options, signal });
    } catch (error) {
      if (!disconnect.signal.aborted) {
        if (!(error instanceof ApiError)) console.error('Twiggy Genie turn failed', { kind: error instanceof Error ? error.name : 'UnknownError' });
        emit({ type: 'error', message: error instanceof ApiError ? error.message : 'Genie could not finish that request. Check your cart and try again.' });
      }
    } finally {
      try {
        await conversation.release();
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
