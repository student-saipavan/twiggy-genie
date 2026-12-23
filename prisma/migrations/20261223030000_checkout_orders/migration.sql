CREATE TABLE "order_confirmations" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "cart_version" INTEGER NOT NULL,
    "quote" JSONB NOT NULL,
    "second_approval" BOOLEAN NOT NULL DEFAULT false,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_confirmations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "order_confirmations_cart_version_check" CHECK ("cart_version" > 0),
    CONSTRAINT "order_confirmations_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "order_confirmations_user_id_idx" ON "order_confirmations"("user_id");
CREATE INDEX "order_confirmations_expires_at_idx" ON "order_confirmations"("expires_at");

CREATE TABLE "orders" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "receipt" JSONB NOT NULL,
    "placed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_at" TIMESTAMP(3),

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "orders_cancelled_at_check" CHECK ("cancelled_at" >= "placed_at"),
    CONSTRAINT "orders_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "orders_user_id_idx" ON "orders"("user_id");
