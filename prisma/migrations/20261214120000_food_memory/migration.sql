-- What "Describe a meal" learns from a user's corrections: a phrase they
-- wrote and the food they picked for it. See FoodMemory in schema.prisma.

-- CreateTable
CREATE TABLE "FoodMemory" (
    "id" SERIAL NOT NULL,
    "userId" TEXT NOT NULL,
    "phrase" TEXT NOT NULL,
    "recipeId" INTEGER,
    "fdcId" INTEGER,
    "name" TEXT NOT NULL,
    "brand" TEXT,
    "dataType" TEXT NOT NULL,
    "per100Kcal" DOUBLE PRECISION NOT NULL,
    "per100ProteinG" DOUBLE PRECISION NOT NULL,
    "per100CarbsG" DOUBLE PRECISION NOT NULL,
    "per100FatG" DOUBLE PRECISION NOT NULL,
    "servingSizeG" DOUBLE PRECISION,
    "servingLabel" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FoodMemory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FoodMemory_recipeId_idx" ON "FoodMemory"("recipeId");

-- CreateIndex
CREATE UNIQUE INDEX "FoodMemory_userId_phrase_key" ON "FoodMemory"("userId", "phrase");

-- AddForeignKey
ALTER TABLE "FoodMemory" ADD CONSTRAINT "FoodMemory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FoodMemory" ADD CONSTRAINT "FoodMemory_recipeId_fkey" FOREIGN KEY ("recipeId") REFERENCES "Recipe"("id") ON DELETE CASCADE ON UPDATE CASCADE;
