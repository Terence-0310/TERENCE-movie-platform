// ============================================
// Unit Tests — markOrderPaid: one credit per order, one transaction
// ============================================
// Guards two properties of the top-up credit path:
//   1. The PENDING → PAID transition is conditional, so a concurrent duplicate
//      delivery (webhook retry / API poll / cron / admin confirm) that loses
//      the race is treated as "already paid" and credits nothing.
//   2. The wallet credit runs on the SAME transaction client as the order
//      update (no nested $transaction): both commit or roll back together.

import { describe, it, expect, vi, beforeEach } from 'vitest'

const tx = {
  topupOrder: { findUnique: vi.fn(), updateMany: vi.fn(), findUniqueOrThrow: vi.fn() },
  wallet: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  walletTransaction: { findFirst: vi.fn(), create: vi.fn() },
}
const transaction = vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx))

vi.mock('@/lib/db/prisma', () => ({
  prisma: {
    $transaction: (cb: (t: typeof tx) => unknown) => transaction(cb),
    wallet: { findUnique: vi.fn().mockResolvedValue({ balance: 150 }), create: vi.fn() },
    user: { findUnique: vi.fn().mockResolvedValue(null) },
    tCoinPackage: { findUnique: vi.fn().mockResolvedValue(null) },
  },
}))
vi.mock('@/src/be/shared/realtime/notify', () => ({ notifyUser: vi.fn() }))

import { markOrderPaid } from '@/src/be/services/topup-order.service'

const pendingOrder = {
  id: 'ord-1', userId: 'user-1', code: 'TCOINABC12345', status: 'PENDING',
  coinAmount: 100, bonusAmount: 50, amountVnd: 10000, packageId: 'pkg-1',
}
const txn = {
  provider: 'SEPAY', matchedBankTxnId: 'bank-1', matchedBankAccount: '000',
  matchedBankAmount: 10000, matchedBankContent: 'TCOINABC12345',
  rawPayload: null, // falsy → stored as JsonNull, no encryption key needed
}

describe('markOrderPaid', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    tx.topupOrder.findUnique.mockResolvedValue(pendingOrder)
    tx.topupOrder.findUniqueOrThrow.mockResolvedValue({ ...pendingOrder, status: 'PAID' })
    tx.wallet.findUnique.mockResolvedValue({ id: 'w-1', userId: 'user-1', balance: 0 })
    tx.wallet.update.mockResolvedValue({ id: 'w-1', userId: 'user-1', balance: 150 })
    tx.walletTransaction.findFirst.mockResolvedValue(null)
    tx.walletTransaction.create.mockResolvedValue({ id: 'wt-1' })
  })

  it('credits coin + bonus exactly once, inside a single transaction', async () => {
    tx.topupOrder.updateMany.mockResolvedValue({ count: 1 })

    const res = await markOrderPaid('ord-1', txn)

    expect(res.status).toBe('PAID')
    expect(transaction).toHaveBeenCalledTimes(1) // no nested $transaction
    expect(tx.topupOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'ord-1', status: 'PENDING' } }),
    )
    expect(tx.wallet.update).toHaveBeenCalledWith({
      where: { userId: 'user-1' },
      data: { balance: { increment: 150 } },
    })
    expect(tx.walletTransaction.create).toHaveBeenCalledOnce()
  })

  it('a delivery that loses the race to a concurrent one credits nothing', async () => {
    // Both read PENDING, but the other delivery flipped the row first.
    tx.topupOrder.updateMany.mockResolvedValue({ count: 0 })
    tx.topupOrder.findUnique
      .mockResolvedValueOnce(pendingOrder)
      .mockResolvedValueOnce({ ...pendingOrder, status: 'PAID' })

    const res = await markOrderPaid('ord-1', txn)

    expect(res.status).toBe('PAID')
    expect(tx.wallet.update).not.toHaveBeenCalled()
    expect(tx.walletTransaction.create).not.toHaveBeenCalled()
  })

  it('an order already PAID on first read is a no-op', async () => {
    tx.topupOrder.findUnique.mockResolvedValue({ ...pendingOrder, status: 'PAID' })

    const res = await markOrderPaid('ord-1', txn)

    expect(res.status).toBe('PAID')
    expect(tx.topupOrder.updateMany).not.toHaveBeenCalled()
    expect(tx.wallet.update).not.toHaveBeenCalled()
  })

  it('refuses expired/cancelled orders even if the status changed mid-flight', async () => {
    tx.topupOrder.updateMany.mockResolvedValue({ count: 0 })
    tx.topupOrder.findUnique
      .mockResolvedValueOnce(pendingOrder)
      .mockResolvedValueOnce({ ...pendingOrder, status: 'EXPIRED' })

    await expect(markOrderPaid('ord-1', txn)).rejects.toThrow(/EXPIRED/)
    expect(tx.wallet.update).not.toHaveBeenCalled()
  })
})
