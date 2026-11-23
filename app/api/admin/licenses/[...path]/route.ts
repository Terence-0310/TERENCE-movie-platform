// ============================================
// /api/admin/licenses/* — license management for the dashboard
// ============================================
// A thin, allow-listed bridge to the license server admin API. Every call:
//   proxy.ts            session cookie + CSRF origin check (/api/admin/*)
//   requireLicenseAdmin RBAC license.manage + MFA step-up for this session
//   license server      verifies the signed assertion again, requires amr 'otp',
//                       validates input and writes the audit trail
// Only the operations below are forwarded; anything else is a 404.

import { NextResponse, type NextRequest } from 'next/server'
import { licenseAdminFetch } from '@/src/be/modules/licensing/admin-client'
import { requireLicenseAdmin } from '@/src/be/modules/licensing/admin-guard'

type Params = { params: Promise<{ path: string[] }> }

const LIC = 'lic_[a-f0-9]{32}'
const DEP = 'dep_[a-f0-9]{32}'
const ROUTES: Record<'GET' | 'POST' | 'PATCH', RegExp[]> = {
  GET: [/^overview$/, /^licenses$/, new RegExp(`^licenses/${LIC}$`), /^deployments$/, /^audit$/],
  POST: [
    /^licenses$/,
    new RegExp(`^licenses/${LIC}/(approve|reject|suspend|reactivate|revoke|renew)$`),
    new RegExp(`^deployments/${DEP}/revoke$`),
  ],
  PATCH: [new RegExp(`^licenses/${LIC}$`)],
}
const QUERY_KEYS = ['status', 'q', 'limit', 'offset', 'licenseId', 'deploymentId', 'result']
const MAX_BODY = 16 * 1024

async function forward(request: NextRequest, { params }: Params, method: 'GET' | 'POST' | 'PATCH') {
  const { path } = await params
  const subPath = path.join('/')
  if (!ROUTES[method].some((r) => r.test(subPath))) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 })
  }

  const auth = await requireLicenseAdmin()
  if (auth instanceof NextResponse) return auth

  const query = new URLSearchParams()
  for (const key of QUERY_KEYS) {
    const v = request.nextUrl.searchParams.get(key)
    if (v) query.set(key, v.slice(0, 120))
  }
  const qs = query.toString()

  let body = ''
  if (method !== 'GET') {
    const text = await request.text()
    if (text.length > MAX_BODY) return NextResponse.json({ error: 'payload_too_large' }, { status: 413 })
    if (text) {
      try {
        body = JSON.stringify(JSON.parse(text))
      } catch {
        return NextResponse.json({ error: 'invalid_json' }, { status: 400 })
      }
    }
  }

  const result = await licenseAdminFetch(method, `/admin/v1/${subPath}${qs ? `?${qs}` : ''}`, body, auth.actor)
  return NextResponse.json(result.body, { status: result.status, headers: { 'Cache-Control': 'no-store' } })
}

export const GET = (req: NextRequest, ctx: Params) => forward(req, ctx, 'GET')
export const POST = (req: NextRequest, ctx: Params) => forward(req, ctx, 'POST')
export const PATCH = (req: NextRequest, ctx: Params) => forward(req, ctx, 'PATCH')
