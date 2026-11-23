// Test data for DB tests. Every row gets a unique suffix so files and reruns
// never collide; cleanup() removes what this file created (wallets, wallet
// transactions and orders cascade from the user).
import { randomUUID } from 'crypto'
import { prisma } from '@/src/be/shared/db/prisma'

export function createFactory() {
  const users: string[] = []
  const packages: string[] = []
  const tag = () => randomUUID().slice(0, 8)

  return {
    async user(name = 'DB test user') {
      const u = await prisma.user.create({ data: { name, email: `dbtest-${tag()}@example.test` } })
      users.push(u.id)
      return u
    },

    async wallet(userId: string, balance: number) {
      return prisma.wallet.create({ data: { userId, balance } })
    },

    async pendingOrder(userId: string, coinAmount = 100, bonusAmount = 10) {
      const pkg = await prisma.tCoinPackage.create({ data: { name: `DB test ${tag()}`, coinAmount, priceVnd: 10_000 } })
      packages.push(pkg.id)
      return prisma.topupOrder.create({
        data: {
          code: `TCOINT${tag().toUpperCase()}`, userId, packageId: pkg.id, provider: 'SEPAY',
          amountVnd: 10_000, coinAmount, bonusAmount, transferContent: 'DBTEST', status: 'PENDING',
          expiresAt: new Date(Date.now() + 15 * 60_000),
        },
      })
    },

    async cleanup() {
      if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } })
      if (packages.length) await prisma.tCoinPackage.deleteMany({ where: { id: { in: packages } } })
    },
  }
}

/** Bank transaction data as the webhook / poller / admin confirm would pass it. */
export const bankTxn = (matchedBankTxnId: string | null = null) => ({
  provider: 'SEPAY',
  matchedBankTxnId: matchedBankTxnId as string,
  matchedBankAccount: '0000',
  matchedBankAmount: 10_000,
  matchedBankContent: 'DBTEST',
  rawPayload: null,
})
