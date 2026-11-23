-- Additive only: one new table for the license-admin TOTP factor.
-- Rollback: DROP TABLE "AdminMfaFactor"; (no existing table is touched)

-- CreateTable
CREATE TABLE "AdminMfaFactor" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "secretEncrypted" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3),
    "lastUsedStep" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdminMfaFactor_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AdminMfaFactor_userId_key" ON "AdminMfaFactor"("userId");

-- AddForeignKey
ALTER TABLE "AdminMfaFactor" ADD CONSTRAINT "AdminMfaFactor_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
