CREATE TABLE "genie_conversations" (
    "user_id" UUID NOT NULL,
    "context" JSONB NOT NULL DEFAULT '{}',
    "lease_id" UUID,
    "lease_expires_at" TIMESTAMP(3),
    CONSTRAINT "genie_conversations_pkey" PRIMARY KEY ("user_id"),
    CONSTRAINT "genie_conversations_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
