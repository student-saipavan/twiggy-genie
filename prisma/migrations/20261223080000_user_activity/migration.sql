CREATE TYPE "UserActivityType" AS ENUM (
    'ACCOUNT_CREATED', 'SIGNED_IN', 'SIGNED_OUT', 'PROFILE_UPDATED', 'MCP_TOKEN_CREATED',
    'GENIE_MESSAGE', 'CART_UPDATED', 'ORDER_PLACED', 'ORDER_CANCELLED'
);

CREATE TABLE "user_activity" (
    "id" SERIAL NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "UserActivityType" NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "order_id" UUID,
    CONSTRAINT "user_activity_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "user_activity_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "user_activity_user_id_occurred_at_id_idx" ON "user_activity"("user_id", "occurred_at", "id");

INSERT INTO "user_activity" ("user_id", "type", "occurred_at")
SELECT "id", 'ACCOUNT_CREATED', "created_at" FROM "users" WHERE "email" IS NOT NULL;

INSERT INTO "user_activity" ("user_id", "type", "occurred_at", "order_id")
SELECT o."user_id", 'ORDER_PLACED'::"UserActivityType", o."placed_at", o."id"
FROM "orders" o JOIN "users" u ON u."id" = o."user_id" WHERE u."email" IS NOT NULL
UNION ALL
SELECT o."user_id", 'ORDER_CANCELLED'::"UserActivityType", o."cancelled_at", o."id"
FROM "orders" o JOIN "users" u ON u."id" = o."user_id" WHERE u."email" IS NOT NULL AND o."cancelled_at" IS NOT NULL;
