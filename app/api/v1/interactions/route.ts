// ============================================
// POST /api/v1/interactions — implicit feedback batch (F09)
// ============================================
// Body: { events: [{ movieId, episodeId?, eventType, watchSeconds?, completion?, source? }] }
// eventType: impression | click | play | progress | complete | skip | favorite | dismiss
// The weight is computed on the server (interaction.weights.ts, design mục 5.2).

import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { created, parseAndValidate, tooManyRequests, unauthorized, withErrorHandler } from '@/src/be/shared/api-handler'
import { rateLimit } from '@/src/be/shared/rate-limit'
import { interactionBatchSchema } from '@/src/be/modules/interactions/interaction.schema'
import { recordInteractions } from '@/src/be/modules/interactions/interaction.service'

// The player flushes every ~15s; 60 batches/min leaves room for several tabs.
const limiter = rateLimit({ windowMs: 60_000, maxRequests: 60 })

export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await getServerSession(authOptions)
  const userId = session?.user?.id
  if (!userId) return unauthorized()

  const { allowed } = await limiter.check(`interactions:${userId}`)
  if (!allowed) return tooManyRequests()

  const parsed = await parseAndValidate(req, interactionBatchSchema)
  if (parsed.error) return parsed.error

  const result = await recordInteractions(userId, parsed.data.events)
  return created(result)
})
