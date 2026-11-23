'use client'

// License detail: status, scopes, quota, deployments, recent audit, and the
// state-machine actions that are legal from the current status.

import { useCallback, useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/src/fe/components/ui/button'
import { Input } from '@/src/fe/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/src/fe/components/ui/dialog'
import {
  api,
  fmtDate,
  STATUS_LABEL,
  STATUS_STYLE,
  type AuditEntry,
  type Deployment,
  type License,
} from './api'

type Action = 'approve' | 'reject' | 'suspend' | 'reactivate' | 'revoke' | 'renew'

const ACTIONS: Record<Action, { label: string; from: License['status'][]; needs: 'reason' | 'date' | 'approve' | null; danger?: boolean }> = {
  approve: { label: 'Phê duyệt', from: ['PENDING'], needs: 'approve' },
  reject: { label: 'Từ chối', from: ['PENDING'], needs: 'reason', danger: true },
  suspend: { label: 'Tạm dừng', from: ['ACTIVE'], needs: 'reason', danger: true },
  reactivate: { label: 'Kích hoạt lại', from: ['SUSPENDED'], needs: null },
  renew: { label: 'Gia hạn', from: ['ACTIVE', 'EXPIRED', 'SUSPENDED'], needs: 'date' },
  revoke: { label: 'Thu hồi', from: ['PENDING', 'ACTIVE', 'SUSPENDED', 'EXPIRED'], needs: 'reason', danger: true },
}

const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10)

export function LicenseDetailDialog({
  licenseId,
  allScopes,
  onClose,
  onChanged,
}: {
  licenseId: string | null
  allScopes: { id: string; description: string }[]
  onClose: () => void
  onChanged: () => void
}) {
  const [data, setData] = useState<{ license: License; deployments: Deployment[]; audit: AuditEntry[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<Action | 'scopes' | 'revoke-deployment' | null>(null)
  const [action, setAction] = useState<Action | null>(null)
  const [reason, setReason] = useState('')
  const [date, setDate] = useState(inDays(90))
  const [scopes, setScopes] = useState<string[]>([])
  const [quota, setQuota] = useState({ perMinute: 60, perDay: 20000 })

  const load = useCallback(async () => {
    if (!licenseId) return
    setError(null)
    try {
      const d = await api<{ license: License; deployments: Deployment[]; audit: AuditEntry[] }>(`licenses/${licenseId}`)
      setData(d)
      setScopes(d.license.scopes)
      setQuota({ perMinute: d.license.quotaPerMinute, perDay: d.license.quotaPerDay })
    } catch (e) {
      setError((e as Error).message)
    }
  }, [licenseId])

  useEffect(() => {
    setData(null)
    setAction(null)
    load()
  }, [load])

  const run = async (name: Action | 'scopes' | 'revoke-deployment', fn: () => Promise<unknown>) => {
    setPending(name)
    setError(null)
    try {
      await fn()
      setAction(null)
      setReason('')
      await load()
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    }
    setPending(null)
  }

  const submitAction = () => {
    if (!action || !data) return
    const spec = ACTIONS[action]
    const expiresAt = new Date(`${date}T23:59:59`).toISOString()
    const body =
      spec.needs === 'reason' ? { reason } :
      spec.needs === 'date' ? { expiresAt } :
      spec.needs === 'approve' ? { expiresAt, scopes, quotaPerMinute: quota.perMinute, quotaPerDay: quota.perDay } :
      {}
    run(action, () => api(`licenses/${data.license.id}/${action}`, { method: 'POST', body }))
  }

  const l = data?.license

  return (
    <Dialog open={!!licenseId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {l?.name ?? 'License'}
            {l && <span className={`rounded-md border px-2 py-0.5 text-xs ${STATUS_STYLE[l.status]}`}>{STATUS_LABEL[l.status]}</span>}
          </DialogTitle>
          <DialogDescription className="font-mono text-xs break-all">{licenseId}</DialogDescription>
        </DialogHeader>

        {error && <div className="rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-sm text-red-400">{error}</div>}

        {!data ? (
          <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="space-y-5 text-sm">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Field label="Chủ sở hữu" value={l!.ownerEmail} />
              <Field label="Hết hạn" value={fmtDate(l!.expiresAt)} />
              <Field label="Quota / phút" value={String(l!.quotaPerMinute)} />
              <Field label="Quota / ngày" value={l!.quotaPerDay.toLocaleString()} />
            </div>
            {l!.statusReason && <Field label="Lý do trạng thái" value={l!.statusReason} />}

            {/* Scopes */}
            <section className="space-y-2">
              <h3 className="font-semibold">Phạm vi (scopes)</h3>
              <div className="flex flex-wrap gap-2">
                {allScopes.map((s) => (
                  <label key={s.id} title={s.description} className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={l!.status === 'REVOKED'}
                      checked={scopes.includes(s.id)}
                      onChange={(e) => setScopes((v) => (e.target.checked ? [...v, s.id] : v.filter((x) => x !== s.id)))}
                    />
                    <span className="font-mono text-xs">{s.id}</span>
                  </label>
                ))}
              </div>
              {l!.status !== 'REVOKED' && l!.status !== 'PENDING' && (
                <div className="flex flex-wrap items-end gap-2">
                  <NumberField label="Quota / phút" value={quota.perMinute} onChange={(v) => setQuota((q) => ({ ...q, perMinute: v }))} />
                  <NumberField label="Quota / ngày" value={quota.perDay} onChange={(v) => setQuota((q) => ({ ...q, perDay: v }))} />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending !== null}
                    onClick={() =>
                      run('scopes', () =>
                        api(`licenses/${l!.id}`, { method: 'PATCH', body: { scopes, quotaPerMinute: quota.perMinute, quotaPerDay: quota.perDay } }),
                      )
                    }
                  >
                    {pending === 'scopes' && <Loader2 className="w-3 h-3 animate-spin mr-1" />}Lưu scopes & quota
                  </Button>
                </div>
              )}
            </section>

            {/* Actions */}
            <section className="space-y-2">
              <h3 className="font-semibold">Thao tác</h3>
              <div className="flex flex-wrap gap-2">
                {(Object.keys(ACTIONS) as Action[])
                  .filter((a) => ACTIONS[a].from.includes(l!.status))
                  .map((a) => (
                    <Button key={a} size="sm" variant={ACTIONS[a].danger ? 'destructive' : 'default'} onClick={() => setAction(a)}>
                      {ACTIONS[a].label}
                    </Button>
                  ))}
              </div>
              {action && (
                <div className="rounded-lg border border-border bg-muted/40 p-3 space-y-3">
                  <p className="font-medium">{ACTIONS[action].label} license</p>
                  {ACTIONS[action].needs === 'reason' && (
                    <Input placeholder="Lý do (bắt buộc, ≥ 3 ký tự)" className="bg-muted border-border" value={reason} onChange={(e) => setReason(e.target.value)} />
                  )}
                  {(ACTIONS[action].needs === 'date' || ACTIONS[action].needs === 'approve') && (
                    <label className="flex items-center gap-2">
                      <span className="text-muted-foreground">Hết hạn ngày</span>
                      <Input type="date" className="w-auto bg-muted border-border" min={inDays(1)} value={date} onChange={(e) => setDate(e.target.value)} />
                    </label>
                  )}
                  {ACTIONS[action].needs === 'approve' && (
                    <p className="text-xs text-muted-foreground">Scopes đang chọn ở trên sẽ được cấp: {scopes.join(', ') || '(không có)'}</p>
                  )}
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant={ACTIONS[action].danger ? 'destructive' : 'default'}
                      disabled={pending !== null || (ACTIONS[action].needs === 'reason' && reason.trim().length < 3)}
                      onClick={submitAction}
                    >
                      {pending === action && <Loader2 className="w-3 h-3 animate-spin mr-1" />}Xác nhận
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setAction(null)}>Huỷ</Button>
                  </div>
                </div>
              )}
            </section>

            {/* Deployments */}
            <section className="space-y-2">
              <h3 className="font-semibold">Deployments ({data.deployments.length})</h3>
              {data.deployments.map((d) => (
                <div key={d.id} className="rounded-lg bg-muted/50 p-3 flex flex-col sm:flex-row sm:items-center gap-2 justify-between">
                  <div className="min-w-0">
                    <p className="font-medium">{d.name} <span className="text-muted-foreground">· {d.environment}{d.domain ? ` · ${d.domain}` : ''}</span></p>
                    <p className="font-mono text-xs text-muted-foreground break-all">{d.id} · key {d.fingerprint}</p>
                    <p className="text-xs text-muted-foreground">Lần cuối: {fmtDate(d.lastSeenAt)}{d.revokeReason ? ` · ${d.revokeReason}` : ''}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className={`rounded-md border px-2 py-0.5 text-xs ${STATUS_STYLE[d.status]}`}>{STATUS_LABEL[d.status]}</span>
                    {d.status !== 'REVOKED' && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={pending !== null}
                        onClick={() => {
                          const why = window.prompt('Lý do thu hồi deployment này?')
                          if (why && why.trim().length >= 3) {
                            run('revoke-deployment', () => api(`deployments/${d.id}/revoke`, { method: 'POST', body: { reason: why.trim() } }))
                          }
                        }}
                      >
                        Thu hồi
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </section>

            {/* Audit */}
            <section className="space-y-2">
              <h3 className="font-semibold">Lịch sử gần đây</h3>
              <div className="space-y-1 max-h-60 overflow-y-auto">
                {data.audit.map((e) => (
                  <div key={e.id} className="flex items-center justify-between gap-3 rounded bg-muted/40 px-3 py-1.5 text-xs">
                    <span className="font-mono">{e.action}</span>
                    <span className={e.result === 'SUCCESS' ? 'text-emerald-400' : 'text-red-400'}>{e.result}{e.reason ? ` · ${e.reason}` : ''}</span>
                    <span className="text-muted-foreground whitespace-nowrap">{fmtDate(e.at)}</span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-muted/50 px-3 py-2 min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-medium break-all">{value}</p>
    </div>
  )
}

function NumberField({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Input type="number" min={1} className="w-32 bg-muted border-border" value={value} onChange={(e) => onChange(Math.max(1, Number(e.target.value) || 1))} />
    </label>
  )
}
