CREATE TABLE "genie_turns" (
    "id" SERIAL NOT NULL,
    "user_id" UUID NOT NULL,
    "content" JSONB NOT NULL,
    CONSTRAINT "genie_turns_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "genie_turns_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "genie_conversations"("user_id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "genie_turns_user_id_id_idx" ON "genie_turns"("user_id", "id");
