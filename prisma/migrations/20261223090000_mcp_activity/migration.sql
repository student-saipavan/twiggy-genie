CREATE TYPE "McpToolName" AS ENUM (
    'search_restaurants', 'get_menu', 'add_to_cart', 'view_cart',
    'preview_order', 'place_order', 'track_order', 'cancel_order'
);

CREATE TYPE "McpOutcome" AS ENUM ('SUCCEEDED', 'REJECTED', 'FAILED');

CREATE TABLE "mcp_activity" (
    "id" SERIAL NOT NULL,
    "user_id" UUID NOT NULL,
    "tool" "McpToolName" NOT NULL,
    "session_kind" "SessionKind" NOT NULL,
    "outcome" "McpOutcome" NOT NULL,
    "result_code" TEXT,
    "order_id" UUID,
    "duration_ms" INTEGER NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mcp_activity_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mcp_activity_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "mcp_activity_occurred_at_id_idx" ON "mcp_activity"("occurred_at", "id");
CREATE INDEX "mcp_activity_user_id_idx" ON "mcp_activity"("user_id");
