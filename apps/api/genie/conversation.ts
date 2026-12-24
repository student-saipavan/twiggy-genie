import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { PrismaClient } from '../../../src/generated/prisma/client.js';
import { ApiError } from '../http.js';
import { foodRequest } from './intent.js';

const conversationSchema = z.strictObject({
  pending: z.strictObject({
    approvalId: z.uuidv4(),
    confirmationId: z.uuidv4(),
    expiresAt: z.iso.datetime(),
  }).optional(),
  options: z.strictObject({ ids: z.array(z.string().regex(/^D\d{4}$/)).max(3), food: foodRequest }).optional(),
  pendingSearchBudgetPaise: foodRequest.shape.max_total_paise,
  lastOrderId: z.uuidv4().optional(),
});

export type GenieConversation = z.output<typeof conversationSchema>;

export async function claimConversation(db: PrismaClient, userId: string) {
  await db.genieConversation.createMany({ data: { userId }, skipDuplicates: true });
  const now = new Date();
  const leaseId = randomUUID();
  const [record] = await db.genieConversation.updateManyAndReturn({
    where: { userId, OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }] },
    data: { leaseId, leaseExpiresAt: new Date(now.getTime() + 90_000) },
  });
  if (!record) throw new ApiError(409, 'GENIE_BUSY', 'Genie is finishing another message for this account. Try again in a moment.');
  const state = conversationSchema.parse(record.context);

  return {
    state,
    async release() {
      await db.genieConversation.updateMany({
        where: { userId, leaseId },
        data: { context: conversationSchema.parse(state), leaseId: null, leaseExpiresAt: null },
      });
    },
  };
}
