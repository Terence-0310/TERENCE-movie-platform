'use client'

// ============================================
// /dashboard/recommendations — chất lượng gợi ý (F09, mockup MK04)
// ============================================
// Shows the offline evaluation from GET /api/admin/recommendations/evaluation:
// Precision@10, Recall@10 and hit rate of the 4 configurations, on real data
// or on simulated users (generated in memory, nothing written to the DB).

import { useCallback, useEffect, useState } from 'react'
import { RefreshCw, Sparkles, Database, FlaskConical } from 'lucide-react'
import { Button } from '@/src/fe/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/src/fe/components/ui/card'

type Source = 'simulated' | 'db'

interface ConfigResult { config: string; precision: number; recall: number; hitRate: number }
interface Report {
  source: Source
  k: number
  users: number
  movies: number
  interactions: number
  evaluatedUsers: number
  avgRelevant: number
  results: ConfigResult[]
  computedAt: string
  durationMs: number
  simulation?: { users: number; seed: number }
}

const LABELS: Record<string, { name: string; note: string }> = {
  popular: { name: 'Phổ biến', note: 'Phim được xem nhiều nhất' },
  genre: { name: 'Thể loại', note: 'Thuật toán cũ (đếm thể loại/quốc gia)' },
  content: { name: 'Content-based', note: 'Hồ sơ nội dung + IDF' },
  hybrid: { name: 'Lai', note: 'CB + CF + phổ biến, đa dạng hóa' },
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`

export default function RecommendationQualityPage() {
  const [source, setSource] = useState<Source>('simulated')
  const [report, setReport] = useState<Report | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (refresh = false) => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/recommendations/evaluation?source=${source}${refresh ? '&refresh=1' : ''}`)
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) throw new Error(json?.error || `Lỗi ${res.status}`)
      setReport(json.data as Report)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không tải được kết quả')
      setReport(null)
    } finally {
      setLoading(false)
    }
  }, [source])

  useEffect(() => { load() }, [load])

  const best = report?.results.reduce((a, b) => (b.precision > a.precision ? b : a), report.results[0])
  const maxP = Math.max(0.0001, ...(report?.results.map((r) => r.precision) ?? [0]))

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-foreground">
            <Sparkles className="h-6 w-6 text-primary" /> Chất lượng gợi ý
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Đánh giá offline: 20% phim mới nhất của mỗi người dùng làm tập kiểm tra, phim liên quan là phim có trọng số ≥ 1.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-border p-0.5" role="tablist" aria-label="Nguồn dữ liệu">
            {([['simulated', 'Mô phỏng', FlaskConical], ['db', 'Dữ liệu thật', Database]] as const).map(([value, label, Icon]) => (
              <button
                key={value}
                role="tab"
                aria-selected={source === value}
                onClick={() => setSource(value)}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition ${source === value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}
              >
                <Icon className="h-4 w-4" /> {label}
              </button>
            ))}
          </div>
          <Button variant="outline" size="sm" onClick={() => load(true)} disabled={loading}>
            <RefreshCw className={`mr-1.5 h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Tính lại
          </Button>
        </div>
      </div>

      {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-400">{error}</p>}

      {report && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              ['Người dùng được đánh giá', `${report.evaluatedUsers} / ${report.users}`],
              ['Số phim', String(report.movies)],
              ['Số tương tác', report.interactions.toLocaleString('vi-VN')],
              ['Phim liên quan TB / người', String(report.avgRelevant)],
            ].map(([label, value]) => (
              <Card key={label} className="border-border bg-card">
                <CardContent className="p-4">
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <p className="mt-1 text-xl font-bold text-foreground">{value}</p>
                </CardContent>
              </Card>
            ))}
          </div>

          {report.evaluatedUsers === 0 ? (
            <p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">
              Chưa có người dùng nào đủ 5 tương tác trên nguồn này nên chưa tính được chỉ số. Hãy xem tab “Mô phỏng”.
            </p>
          ) : (
            <Card className="border-border bg-card">
              <CardHeader>
                <CardTitle className="text-base">So sánh 4 cấu hình (K = {report.k})</CardTitle>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Cấu hình</th>
                      <th className="py-2 pr-3 font-medium">Precision@{report.k}</th>
                      <th className="py-2 pr-3 font-medium">Recall@{report.k}</th>
                      <th className="py-2 font-medium">Hit rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.results.map((r) => (
                      <tr key={r.config} className="border-b border-border/50 last:border-0">
                        <td className="py-3 pr-3">
                          <p className="font-medium text-foreground">
                            {LABELS[r.config]?.name ?? r.config}
                            {best?.config === r.config && <span className="ml-2 rounded bg-primary/15 px-1.5 py-0.5 text-[11px] text-primary">cao nhất</span>}
                          </p>
                          <p className="text-xs text-muted-foreground">{LABELS[r.config]?.note}</p>
                        </td>
                        <td className="py-3 pr-3">
                          <div className="flex items-center gap-2">
                            <div className="h-2 w-28 overflow-hidden rounded-full bg-muted">
                              <div className="h-full rounded-full bg-primary" style={{ width: `${(r.precision / maxP) * 100}%` }} />
                            </div>
                            <span className="tabular-nums text-foreground">{pct(r.precision)}</span>
                          </div>
                        </td>
                        <td className="py-3 pr-3 tabular-nums text-foreground">{pct(r.recall)}</td>
                        <td className="py-3 tabular-nums text-foreground">{pct(r.hitRate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          )}

          <p className="text-xs text-muted-foreground">
            {report.source === 'simulated' && report.simulation
              ? `Dữ liệu mô phỏng: ${report.simulation.users} người dùng, seed ${report.simulation.seed}, sinh trong bộ nhớ trên danh mục phim thật (không ghi vào CSDL). `
              : 'Dữ liệu thật: lịch sử xem, yêu thích, đánh giá và phản hồi ngầm trong 180 ngày. '}
            Tính lúc {new Date(report.computedAt).toLocaleString('vi-VN')} ({report.durationMs} ms), lưu cache 1 giờ.
          </p>
        </>
      )}
    </div>
  )
}
