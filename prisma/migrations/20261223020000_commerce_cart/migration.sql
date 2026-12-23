-- AlterTable
ALTER TABLE "profiles" ADD COLUMN     "delivery_lat" DOUBLE PRECISION,
ADD COLUMN     "delivery_lng" DOUBLE PRECISION;

-- CreateTable
CREATE TABLE "carts" (
    "user_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "max_total_paise" INTEGER,
    "max_eta_minutes" INTEGER,
    "requested_diet" "Diet",
    "allergens" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "carts_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "cart_items" (
    "cart_user_id" UUID NOT NULL,
    "dish_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "cart_items_pkey" PRIMARY KEY ("cart_user_id","dish_id")
);

-- CreateIndex
CREATE INDEX "cart_items_dish_id_idx" ON "cart_items"("dish_id");

-- AddForeignKey
ALTER TABLE "carts" ADD CONSTRAINT "carts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_cart_user_id_fkey" FOREIGN KEY ("cart_user_id") REFERENCES "carts"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_dish_id_fkey" FOREIGN KEY ("dish_id") REFERENCES "dishes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Preserve the difference between a verified empty allergen list and missing data.
ALTER TABLE "dishes" ALTER COLUMN "allergens" SET NOT NULL;
ALTER TABLE "carts" ALTER COLUMN "allergens" SET NOT NULL;

ALTER TABLE "profiles" ADD CONSTRAINT "profiles_delivery_pin_check" CHECK (
    ("delivery_lat" IS NULL AND "delivery_lng" IS NULL)
    OR ("delivery_lat" IS NOT NULL AND "delivery_lng" IS NOT NULL
        AND "delivery_lat" BETWEEN -90 AND 90 AND "delivery_lng" BETWEEN -180 AND 180)
);

ALTER TABLE "carts" ADD CONSTRAINT "carts_version_check" CHECK ("version" >= 0);
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_quantity_check" CHECK ("quantity" BETWEEN 1 AND 50);
