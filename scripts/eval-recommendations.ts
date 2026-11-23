// ============================================
// Offline evaluation of the recommender (F09) — Precision@K, Recall@K
// ============================================
//   npm run eval:recommendations                          # simulated users, seed 42
//   npm run eval:recommendations -- --source db           # real data in the DB
//   npm run eval:recommendations -- --users 500 --seed 7 --k 10 --out result.json
// The simulated source generates users in memory on the real catalog and
// writes nothing to the database.

import { writeFileSync } from 'node:fs'
import { runEvaluation, type EvaluationSource } from '../src/be/modules/recommendations/evaluation.service'
import { prisma } from '../src/be/shared/db/prisma'

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

const LABELS: Record<string, string> = {
  popular: 'Phổ biến',
  genre: 'Thể loại (thuật toán cũ)',
  content: 'Content-based',
  hybrid: 'Lai (CB + CF + phổ biến)',
}

async function main() {
  const source = (arg('source') ?? 'simulated') as EvaluationSource
  if (source !== 'db' && source !== 'simulated') throw new Error('--source must be db or simulated')
  const report = await runEvaluation({
    source,
    k: Number(arg('k') ?? 10),
    users: Number(arg('users') ?? 200),
    seed: Number(arg('seed') ?? 42),
  })

  console.log(
    `Source: ${report.source}${report.simulation ? ` (users=${report.simulation.users}, seed=${report.simulation.seed})` : ''}` +
      ` | movies=${report.movies} users=${report.users} interactions=${report.interactions}` +
      ` | evaluated users=${report.evaluatedUsers}, avg relevant=${report.avgRelevant} | ${report.durationMs} ms`,
  )
  console.table(
    report.results.map((r) => ({
      'Cấu hình': LABELS[r.config] ?? r.config,
      [`Precision@${report.k}`]: r.precision,
      [`Recall@${report.k}`]: r.recall,
      'Hit rate': r.hitRate,
    })),
  )
  if (report.evaluatedUsers === 0) console.log('Chưa có người dùng nào đủ 5 tương tác — không đánh giá được trên nguồn này.')

  const out = arg('out')
  if (out) {
    writeFileSync(out, JSON.stringify(report, null, 2))
    console.log(`Saved ${out}`)
  }
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
