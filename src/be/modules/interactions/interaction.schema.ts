// ============================================
// Validation — POST /api/v1/interactions
// ============================================

import { z } from 'zod'
import { INTERACTION_EVENT_TYPES } from './interaction.weights'

/** Max events accepted in one batch (client buffers and flushes). */
export const MAX_BATCH_SIZE = 50

export const interactionEventSchema = z.object({
  // DB cuid or slug — resolved to Movie.id by the service.
  movieId: z.string().trim().min(1).max(200),
  episodeId: z.string().trim().min(1).max(64).nullish(),
  eventType: z.enum(INTERACTION_EVENT_TYPES),
  watchSeconds: z.number().int().min(0).max(24 * 60 * 60).optional(),
  completion: z.number().min(0).max(1).optional(),
  source: z
    .string()
    .trim()
    .max(20)
    .regex(/^[a-z0-9_-]+$/, 'source chỉ gồm chữ thường, số, "_" hoặc "-"')
    .nullish(),
})

export const interactionBatchSchema = z.object({
  events: z.array(interactionEventSchema).min(1).max(MAX_BATCH_SIZE),
})

export type InteractionEventInput = z.infer<typeof interactionEventSchema>
export type InteractionBatchInput = z.infer<typeof interactionBatchSchema>
