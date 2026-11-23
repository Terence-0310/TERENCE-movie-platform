'use client'

// /dashboard/licenses — License Activation management (SUPER_ADMIN by default).
// Data lives in the separate license server; this page talks only to
// /api/admin/licenses/* which adds RBAC, MFA step-up and request signing.

import { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  Clock,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react'
import { Button } from '@/src/fe/components/ui/button'
import { Input } from '@/src/fe/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/src/fe/components/ui/card'
import { MfaGate, type MfaState } from './_components/MfaGate'
import { LicenseDetailDialog } from './_components/LicenseDetailDialog'
import {
  api,
  fmtDate,
  STATUS_LABEL,
  STATUS_STYLE,
  type AuditEntry,
  type Deployment,
  type License,
  type Overview,
  type Page,
} from './_components/api'

type Tab = 'licenses' | 'deployments' | 'audit' | 'security'
const TABS: { id: Tab; label: string }[] = [
  { id: 'licenses', label: 'Licenses' },
  { id: 'deployments', label: 'Deployments' },
  { id: 'audit', label: 'Nhật ký' },
  { id: 'security', label: 'Sự kiện bảo mật' },
]

export default function LicensesPage() {
  const [mfa, setMfa] = useState<MfaState | null>(null)
  const [mfaError, setMfaError] = useState<string | null>(null)

  const loadMfa = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/licenses/mfa', { cache: 'no-store' })
      const json = await res.json()
      if (!res.ok) throw new Error(json.message || json.error || `Lỗi ${res.status}`)
      setMfa(json)
    } catch (e) {
      setMfaError((e as Error).message)
    }
  }, [])

  useEffect(() => {
    loadMfa()
  }, [loadMfa])

  const lock = async () => {
    await fetch('/api/admin/licenses/mfa', { method: 'DELETE' })
    loadMfa()
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><KeyRound className="w-6 h-6 text-primary" /> License Activation</h1>
          <p className="text-muted-foreground">Phê duyệt, gia hạn và thu hồi quyền truy cập dịch vụ production của các deployment</p>
        </div>
        {mfa?.stepUp && (
          <Button variant="outline" size="sm" onClick={lock} className="gap-1">
            <Lock className="w-3 h-3" /> Khoá phiên
          </Button>
        )}
      </div>

      {mfaError && <div className="rounded-lg bg-red-500/10 border border-red-500/30 px-4 py-3 text-sm text-red-400">{mfaError}</div>}
      {!mfa && !mfaError && <Spinner />}
      {mfa && !mfa.stepUp && <MfaGate state={mfa} onUnlocked={loadMfa} />}
      {mfa?.stepUp && <LicenseConsole onLocked={loadMfa} />}
    </div>
  )
}

function LicenseConsole({ onLocked }: { onLocked: () => void }) {
  const [tab, setTab] = useState<Tab>('licenses')
  const [overview, setOverview] = useState<Overview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  const guard = useCallback(
    (e: unknown) => {
      const err = e as { code?: string; message?: string }
      if (err.code === 'mfa_required') onLocked()
      else setError(err.message ?? 'Lỗi không xác định')
    },
    [onLocked],
  )

  const loadOverview = useCallback(async () => {
    try {
      setOverview(await api<Overview>('overview'))
      setError(null)
    } catch (e) {
      guard(e)
    }
  }, [guard])

  useEffect(() => {
    loadOverview()
  }, [loadOverview, refreshKey])

  const refresh = () => setRefreshKey((k) => k + 1)

  return (
    <>
      {error && (
        <div className="rounded-lg bg-red-500/10 border border-red-500/30 px-4 py-3 text-sm text-red-400 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}

      <div className="grid gap-4 grid-cols-2 lg:grid-cols-6">
        <Stat icon={KeyRound} label="Tổng license" value={overview?.licenses.total} />
        <Stat icon={ShieldCheck} label="Đang hoạt động" value={overview?.licenses.ACTIVE} tone="text-emerald-400" />
        <Stat icon={Clock} label="Chờ duyệt" value={overview?.licenses.PENDING} tone="text-amber-400" />
        <Stat icon={XCircle} label="Đã thu hồi" value={overview?.licenses.REVOKED} tone="text-red-400" />
        <Stat icon={Server} label="Deployment hoạt động" value={overview?.deployments.active} tone="text-blue-400" />
        <Stat icon={ShieldAlert} label="Sự kiện bảo mật 24h" value={overview?.securityEvents24h} tone="text-orange-400" />
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-border">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
              tab === t.id ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {t.label}
          </button>
        ))}
        <div className="ml-auto pb-1">
          <Button variant="outline" size="icon" onClick={refresh} aria-label="Tải lại">
            <RefreshCw className="w-4 h-4" />
          </Button>
        </div>
      </div>

      {tab === 'licenses' && <LicensesTab key={refreshKey} onOpen={setSelected} onError={guard} onCreated={refresh} />}
      {tab === 'deployments' && <DeploymentsTab key={refreshKey} onOpen={setSelected} onError={guard} />}
      {tab === 'audit' && <AuditTab key={refreshKey} onError={guard} />}
      {tab === 'security' && <AuditTab key={refreshKey} onError={guard} result="DENIED" />}

      <LicenseDetailDialog
        licenseId={selected}
        allScopes={overview?.scopes ?? []}
        onClose={() => setSelected(null)}
        onChanged={refresh}
      />
    </>
  )
}

function LicensesTab({ onOpen, onError, onCreated }: { onOpen: (id: string) => void; onError: (e: unknown) => void; onCreated: () => void }) {
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [page, setPage] = useState<Page<License> | null>(null)
  const [creating, setCreating] = useState(false)
  const [form, setForm] = useState({ name: '', ownerEmail: '' })

  const load = useCallback(async () => {
    const params = new URLSearchParams({ limit: '50' })
    if (q.trim()) params.set('q', q.trim())
    if (status) params.set('status', status)
    try {
      setPage(await api<Page<License>>(`licenses?${params}`))
    } catch (e) {
      onError(e)
    }
  }, [q, status, onError])

  useEffect(() => {
    const t = setTimeout(load, 250)
    return () => clearTimeout(t)
  }, [load])

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      const license = await api<License>('licenses', { method: 'POST', body: { ...form, scopes: [] } })
      setCreating(false)
      setForm({ name: '', ownerEmail: '' })
      onCreated()
      onOpen(license.id)
    } catch (err) {
      onError(err)
    }
  }

  return (
    <Card className="bg-card border-border">
      <CardContent className="p-4 space-y-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="flex-1 relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input placeholder="Tìm theo tên, email, mã license…" className="pl-9 bg-muted border-border" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <select className="px-3 py-2 bg-muted border border-border rounded-lg text-sm" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Tất cả trạng thái</option>
            {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <Button onClick={() => setCreating((v) => !v)} className="gap-1"><Plus className="w-4 h-4" /> Tạo license</Button>
        </div>

        {creating && (
          <form onSubmit={create} className="flex flex-col sm:flex-row gap-2 rounded-lg border border-border bg-muted/40 p-3">
            <Input required placeholder="Tên (vd. Đối tác A — staging)" className="bg-muted border-border" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <Input required type="email" placeholder="Email chủ sở hữu" className="bg-muted border-border" value={form.ownerEmail} onChange={(e) => setForm({ ...form, ownerEmail: e.target.value })} />
            <Button type="submit">Tạo (Chờ duyệt)</Button>
          </form>
        )}

        {!page ? <Spinner /> : page.items.length === 0 ? (
          <Empty text="Chưa có license nào." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="py-2 pr-3 font-medium">License</th>
                  <th className="py-2 pr-3 font-medium">Trạng thái</th>
                  <th className="py-2 pr-3 font-medium hidden md:table-cell">Scopes</th>
                  <th className="py-2 pr-3 font-medium hidden sm:table-cell">Hết hạn</th>
                  <th className="py-2 font-medium hidden lg:table-cell">Tạo lúc</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((l) => (
                  <tr key={l.id} onClick={() => onOpen(l.id)} className="border-b border-border/50 hover:bg-muted/50 cursor-pointer">
                    <td className="py-2 pr-3">
                      <p className="font-medium">{l.name}</p>
                      <p className="text-xs text-muted-foreground">{l.ownerEmail}</p>
                    </td>
                    <td className="py-2 pr-3"><StatusPill status={l.status} /></td>
                    <td className="py-2 pr-3 hidden md:table-cell font-mono text-xs">{l.scopes.join(' ') || '—'}</td>
                    <td className="py-2 pr-3 hidden sm:table-cell">{fmtDate(l.expiresAt)}</td>
                    <td className="py-2 hidden lg:table-cell text-muted-foreground">{fmtDate(l.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="pt-3 text-xs text-muted-foreground">{page.total} license</p>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function DeploymentsTab({ onOpen, onError }: { onOpen: (licenseId: string) => void; onError: (e: unknown) => void }) {
  const [q, setQ] = useState('')
  const [page, setPage] = useState<Page<Deployment> | null>(null)

  const load = useCallback(async () => {
    const params = new URLSearchParams({ limit: '50' })
    if (q.trim()) params.set('q', q.trim())
    try {
      setPage(await api<Page<Deployment>>(`deployments?${params}`))
    } catch (e) {
      onError(e)
    }
  }, [q, onError])

  useEffect(() => {
    const t = setTimeout(load, 250)
    return () => clearTimeout(t)
  }, [load])

  return (
    <Card className="bg-card border-border">
      <CardContent className="p-4 space-y-4">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input placeholder="Tìm theo tên, domain, deployment id…" className="pl-9 bg-muted border-border" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {!page ? <Spinner /> : page.items.length === 0 ? <Empty text="Chưa có deployment nào." /> : (
          <div className="space-y-2">
            {page.items.map((d) => (
              <div key={d.id} onClick={() => onOpen(d.licenseId)} className="rounded-lg bg-muted/50 hover:bg-muted p-3 cursor-pointer flex flex-col sm:flex-row sm:items-center gap-2 justify-between">
                <div className="min-w-0">
                  <p className="font-medium">{d.name} <span className="text-muted-foreground text-sm">· {d.environment}{d.domain ? ` · ${d.domain}` : ''}</span></p>
                  <p className="font-mono text-xs text-muted-foreground break-all">{d.id} · key {d.fingerprint}</p>
                </div>
                <div className="flex items-center gap-3 shrink-0 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1"><Activity className="w-3 h-3" /> {fmtDate(d.lastSeenAt)}</span>
                  <StatusPill status={d.status} />
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function AuditTab({ onError, result }: { onError: (e: unknown) => void; result?: 'DENIED' }) {
  const [page, setPage] = useState<Page<AuditEntry> | null>(null)

  useEffect(() => {
    const params = new URLSearchParams({ limit: '100' })
    if (result) params.set('result', result)
    api<Page<AuditEntry>>(`audit?${params}`).then(setPage, onError)
  }, [result, onError])

  return (
    <Card className="bg-card border-border">
      <CardHeader>
        <CardTitle className="text-lg">{result ? 'Truy cập bị từ chối' : 'Nhật ký license'} ({page?.total ?? 0})</CardTitle>
      </CardHeader>
      <CardContent>
        {!page ? <Spinner /> : page.items.length === 0 ? <Empty text="Không có sự kiện." /> : (
          <div className="space-y-1">
            {page.items.map((e) => (
              <div key={e.id} className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-1 rounded-lg bg-muted/40 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <span className="font-mono text-xs">{e.action}</span>{' '}
                  <span className={e.result === 'SUCCESS' ? 'text-emerald-400' : 'text-red-400'}>{e.result}</span>
                  {e.reason && <span className="text-muted-foreground"> · {e.reason}</span>}
                  <p className="text-xs text-muted-foreground break-all">
                    {e.actorType}{e.actorId ? ` ${e.actorId}` : ''}
                    {e.licenseId ? ` · ${e.licenseId}` : ''}
                    {e.ip ? ` · ${e.ip}` : ''}
                    {Object.keys(e.metadata).length > 0 && ` · ${Object.entries(e.metadata).map(([k, v]) => `${k}=${v}`).join(' ')}`}
                  </p>
                </div>
                <span className="text-xs text-muted-foreground whitespace-nowrap">{fmtDate(e.at)}</span>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function Stat({ icon: Icon, label, value, tone = '' }: { icon: React.ElementType; label: string; value?: number; tone?: string }) {
  return (
    <Card className="bg-card border-border">
      <CardContent className="p-4">
        <Icon className={`w-4 h-4 mb-2 ${tone || 'text-muted-foreground'}`} />
        <p className={`text-2xl font-bold ${tone}`}>{value ?? '—'}</p>
        <p className="text-xs text-muted-foreground">{label}</p>
      </CardContent>
    </Card>
  )
}

function StatusPill({ status }: { status: string }) {
  return <span className={`inline-block rounded-md border px-2 py-0.5 text-xs ${STATUS_STYLE[status] ?? ''}`}>{STATUS_LABEL[status] ?? status}</span>
}

function Spinner() {
  return (
    <div className="flex justify-center py-12">
      <div className="animate-spin w-8 h-8 border-2 border-primary border-t-transparent rounded-full" />
    </div>
  )
}

function Empty({ text }: { text: string }) {
  return <p className="py-10 text-center text-sm text-muted-foreground">{text}</p>
}
