// ============================================
// DB tests — TCoin money paths against real PostgreSQL
// ============================================
// These properties depend on row locks and constraints, so mocks cannot
// prove them: they need a real database.

import { describe, it, expect, afterAll } from 'vitest'
import { Prisma } from '@prisma/client'
import { prisma } from '@/src/be/shared/db/prisma'
import { markOrderPaid } from '@/src/be/services/topup-order.service'
import { debitWallet } from '@/src/be/modules/tcoin/tcoin.repository'
import { createFactory, bankTxn } from './factory'

const f = createFactory()
afterAll(async () => {
  await f.cleanup()
  await prisma.$disconnect()
})

const credits = (orderId: string) =>
  prisma.walletTransaction.findMany({ where: { referenceId: orderId, type: 'TOPUP' } })

describe('markOrderPaid (top-up credit)', () => {
  it('5 concurrent deliveries of one payment credit the wallet exactly once (10 rounds)', async () => {
    for (let round = 0; round < 10; round++) {
      const user = await f.user()
      const order = await f.pendingOrder(user.id, 100, 10)

      // Webhook retries, the SePay API poll, the reconcile cron and an admin
      // confirm can all land at once. Individual calls may be rejected under
      // contention (they are retried and become no-ops); what matters is the
      // money.
      await Promise.allSettled([0, 1, 2, 3, 4].map((i) => markOrderPaid(order.id, bankTxn(i === 0 ? `bank-${order.id}` : null))))

      expect(await credits(order.id)).toHaveLength(1)
      expect((await prisma.wallet.findUnique({ where: { userId: user.id } }))?.balance).toBe(110)
      expect((await prisma.topupOrder.findUnique({ where: { id: order.id } }))?.status).toBe('PAID')
    }
  })

  it('a delivery for an order that is already PAID changes nothing', async () => {
    const user = await f.user()
    const order = await f.pendingOrder(user.id, 50, 0)
    await markOrderPaid(order.id, bankTxn())
    await markOrderPaid(order.id, bankTxn())

    expect(await credits(order.id)).toHaveLength(1)
    expect((await prisma.wallet.findUnique({ where: { userId: user.id } }))?.balance).toBe(50)
  })

  it('one bank transaction cannot pay two different orders', async () => {
    const user = await f.user()
    const first = await f.pendingOrder(user.id)
    const second = await f.pendingOrder(user.id)
    const sameTxn = `bank-shared-${first.id}`

    await markOrderPaid(first.id, bankTxn(sameTxn))
    const err = await markOrderPaid(second.id, bankTxn(sameTxn)).catch((e: unknown) => e)

    expect(err).toBeInstanceOf(Prisma.PrismaClientKnownRequestError)
    expect((err as Prisma.PrismaClientKnownRequestError).code).toBe('P2002')
    // The failed attempt rolled back completely: second order unpaid, no credit for it.
    expect((await prisma.topupOrder.findUnique({ where: { id: second.id } }))?.status).toBe('PENDING')
    expect(await credits(second.id)).toHaveLength(0)
  })

  it('an expired order is refused and nothing is credited', async () => {
    const user = await f.user()
    const order = await f.pendingOrder(user.id)
    await prisma.topupOrder.update({ where: { id: order.id }, data: { status: 'EXPIRED' } })

    await expect(markOrderPaid(order.id, bankTxn())).rejects.toThrow(/EXPIRED/)
    expect(await credits(order.id)).toHaveLength(0)
  })
})

describe('debitWallet (TCoin spend)', () => {
  it('concurrent spends never overdraw: 5 × 30 from 100 → exactly 3 succeed, balance 10', async () => {
    const user = await f.user()
    const wallet = await f.wallet(user.id, 100)

    const results = await Promise.allSettled(
      [0, 1, 2, 3, 4].map((i) => debitWallet(wallet.id, 30, 'SPEND', `db test spend ${i}`)),
    )
    const ok = results.filter((r) => r.status === 'fulfilled')
    const refused = results.filter((r) => r.status === 'rejected')

    expect(ok).toHaveLength(3)
    for (const r of refused) expect(String((r as PromiseRejectedResult).reason)).toMatch(/INSUFFICIENT_BALANCE/)
    expect((await prisma.wallet.findUnique({ where: { id: wallet.id } }))?.balance).toBe(10)
    expect(await prisma.walletTransaction.count({ where: { walletId: wallet.id, direction: 'debit' } })).toBe(3)
  })

  it('records balanceBefore/After that chain correctly', async () => {
    const user = await f.user()
    const wallet = await f.wallet(user.id, 100)
    await debitWallet(wallet.id, 40, 'SPEND', 'first')
    await debitWallet(wallet.id, 25, 'SPEND', 'second')

    const txns = await prisma.walletTransaction.findMany({ where: { walletId: wallet.id }, orderBy: { createdAt: 'asc' } })
    expect(txns.map((t) => [t.balanceBefore, t.balanceAfter])).toEqual([[100, 60], [60, 35]])
  })
})
