// ============================================
// DB tests — Prisma 7 + @prisma/adapter-pg runtime against real PostgreSQL
// ============================================

import { describe, it, expect, afterAll } from 'vitest'
import { Prisma } from '@prisma/client'
import { prisma, createPrismaClient } from '@/src/be/shared/db/prisma'
import { createFactory } from './factory'

const f = createFactory()
afterAll(async () => {
  await f.cleanup()
  await prisma.$disconnect()
})

describe('Prisma runtime on PostgreSQL', () => {
  it('connects to PostgreSQL 16+ with UTF-8 and round-trips Vietnamese text', async () => {
    const [row] = await prisma.$queryRaw<{ ver: number; enc: string }[]>`
      SELECT current_setting('server_version_num')::int AS ver, current_setting('server_encoding') AS enc`
    expect(row.ver).toBeGreaterThanOrEqual(160000)
    expect(row.enc).toBe('UTF8')

    const user = await f.user('Nguyễn Thị Ánh Dương — ưu đãi ở Đà Nẵng')
    const back = await prisma.user.findUnique({ where: { id: user.id } })
    expect(back?.name).toBe('Nguyễn Thị Ánh Dương — ưu đãi ở Đà Nẵng')
  })

  it('rolls back an interactive transaction on error', async () => {
    const user = await f.user()
    await f.wallet(user.id, 100)

    await prisma.$transaction(async (tx) => {
      await tx.wallet.update({ where: { userId: user.id }, data: { balance: { increment: 1000 } } })
      throw new Error('rollback on purpose')
    }).catch(() => {})

    expect((await prisma.wallet.findUnique({ where: { userId: user.id } }))?.balance).toBe(100)
  })

  it('reports a unique violation as PrismaClientKnownRequestError P2002', async () => {
    const user = await f.user()
    const err = await prisma.user.create({ data: { name: 'dup', email: user.email } }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Prisma.PrismaClientKnownRequestError)
    expect((err as Prisma.PrismaClientKnownRequestError).code).toBe('P2002')
  })

  it('stores Prisma.JsonNull as SQL JSON null', async () => {
    const user = await f.user()
    const wallet = await f.wallet(user.id, 0)
    const t = await prisma.walletTransaction.create({
      data: {
        walletId: wallet.id, userId: user.id, type: 'TEST', amount: 1,
        balanceBefore: 0, balanceAfter: 1, metadata: Prisma.JsonNull,
      },
    })
    expect((await prisma.walletTransaction.findUnique({ where: { id: t.id } }))?.metadata).toBeNull()
  })

  it('caps the pool at connection_limit from DATABASE_URL (as on Render: 5)', async () => {
    const base = new URL(process.env.TEST_DATABASE_URL!)
    base.searchParams.set('connection_limit', '3')
    base.searchParams.set('application_name', 'terence-dbtest-pool')
    const client = createPrismaClient(base.toString())
    try {
      // 12 queries that each hold a connection for 100 ms.
      await Promise.all(Array.from({ length: 12 }, () => client.$queryRaw`SELECT pg_sleep(0.1)::text AS s`))
      const [row] = await client.$queryRaw<{ n: bigint }[]>`
        SELECT count(*)::bigint AS n FROM pg_stat_activity WHERE application_name = 'terence-dbtest-pool'`
      expect(Number(row.n)).toBeGreaterThan(0)
      expect(Number(row.n)).toBeLessThanOrEqual(3)
    } finally {
      await client.$disconnect()
    }
  })
})
