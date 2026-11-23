'use client'

// TOTP gate in front of license management: enrol once, then enter a current
// code to unlock the page for 10 minutes (step-up cookie, server-enforced).

import { useState } from 'react'
import { KeyRound, Loader2, ShieldCheck } from 'lucide-react'
import { Button } from '@/src/fe/components/ui/button'
import { Input } from '@/src/fe/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/src/fe/components/ui/card'

export interface MfaState {
  enrolled: boolean
  pendingEnrollment: boolean
  stepUp: boolean
}

export function MfaGate({ state, onUnlocked }: { state: MfaState; onUnlocked: () => void }) {
  const [enrollment, setEnrollment] = useState<{ secret: string; otpauthUri: string } | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const call = async (body: unknown) => {
    const res = await fetch('/api/admin/licenses/mfa', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(json.message || json.error || `Lỗi ${res.status}`)
    return json
  }

  const enroll = async () => {
    setBusy(true)
    setError(null)
    try {
      setEnrollment(await call({ action: 'enroll' }))
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }

  const verify = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await call({ action: 'verify', code })
      onUnlocked()
    } catch (err) {
      setError((err as Error).message)
      setCode('')
    }
    setBusy(false)
  }

  const needsEnrollment = !state.enrolled && !enrollment

  return (
    <Card className="bg-card border-border max-w-lg mx-auto">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <ShieldCheck className="w-5 h-5 text-primary" /> Xác thực hai lớp
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Quản lý license có thể cấp hoặc thu hồi quyền truy cập dịch vụ production, nên mỗi phiên cần
          một mã TOTP từ ứng dụng xác thực (Google Authenticator, Authy, 1Password…).
        </p>

        {needsEnrollment ? (
          <Button onClick={enroll} disabled={busy} className="gap-2">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
            {state.pendingEnrollment ? 'Tạo lại khoá bí mật' : 'Thiết lập xác thực hai lớp'}
          </Button>
        ) : (
          <>
            {enrollment && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm space-y-2">
                <p className="font-medium text-amber-400">Thêm tài khoản vào ứng dụng xác thực (chỉ hiển thị một lần):</p>
                <p className="text-muted-foreground">Khoá bí mật:</p>
                <code className="block break-all rounded bg-muted px-2 py-1 font-mono text-xs select-all">{enrollment.secret}</code>
                <p className="text-muted-foreground">Hoặc URI otpauth:</p>
                <code className="block break-all rounded bg-muted px-2 py-1 font-mono text-[11px] select-all">{enrollment.otpauthUri}</code>
              </div>
            )}
            <form onSubmit={verify} className="flex gap-2">
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                placeholder="Mã 6 số"
                className="bg-muted border-border font-mono tracking-widest"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              />
              <Button type="submit" disabled={busy || code.length !== 6}>
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Xác nhận'}
              </Button>
            </form>
          </>
        )}

        {error && (
          <div className="rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-sm text-red-400">{error}</div>
        )}
      </CardContent>
    </Card>
  )
}
