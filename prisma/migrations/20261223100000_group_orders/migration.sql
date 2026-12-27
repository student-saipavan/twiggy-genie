CREATE TABLE "group_invites" (
    "id" UUID NOT NULL,
    "host_id" UUID NOT NULL,
    "restaurant_id" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "suggestion_count" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "group_invites_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "group_invites_host_id_fkey" FOREIGN KEY ("host_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "group_invites_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "group_suggestions" (
    "id" UUID NOT NULL,
    "invite_id" UUID NOT NULL,
    "dish_id" TEXT NOT NULL,
    "guest_name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "group_suggestions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "group_suggestions_invite_id_fkey" FOREIGN KEY ("invite_id") REFERENCES "group_invites"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "group_suggestions_dish_id_fkey" FOREIGN KEY ("dish_id") REFERENCES "dishes"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "group_invites_host_id_key" ON "group_invites"("host_id");
CREATE INDEX "group_invites_expires_at_idx" ON "group_invites"("expires_at");
CREATE INDEX "group_suggestions_invite_id_created_at_idx" ON "group_suggestions"("invite_id", "created_at");
