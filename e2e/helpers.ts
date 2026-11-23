import { expect, type APIRequestContext, type Page } from '@playwright/test'
import { randomUUID } from 'crypto'

/** A seeded, published movie with a playable episode (src/dta/prisma/seed.ts). */
export const DEMO_MOVIE = {
  slug: process.env.E2E_MOVIE_SLUG || 'tu-chien-tren-khong',
  title: process.env.E2E_MOVIE_TITLE || 'Tử Chiến Trên Không',
}

export type TestUser = { name: string; email: string; password: string }

let shared: TestUser | null = null

/**
 * One fresh account per test run, created through the public signup API (no
 * seed credentials needed). Signup is rate-limited to 5/min per IP, so tests
 * share this account instead of registering one each — otherwise repeated
 * local runs against a reused server hit HTTP 429.
 */
export async function e2eUser(request: APIRequestContext): Promise<TestUser> {
  if (shared) return shared
  const id = randomUUID().slice(0, 8)
  const user = { name: `E2E ${id}`, email: `e2e-${id}@example.test`, password: `E2e-${randomUUID()}` }
  const res = await request.post('/api/auth/register', { data: user })
  expect(res.status(), await res.text()).toBeLessThan(300)
  shared = user
  return user
}

/** Sign in through the login page, the way a visitor does. */
export async function loginViaUi(page: Page, user: TestUser) {
  await page.goto('/login')
  await page.getByPlaceholder('Nhập tài khoản hoặc email của bạn').fill(user.email)
  await page.getByPlaceholder('Nhập mật khẩu').fill(user.password)
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'))
  await expect(page.getByText(user.name, { exact: true }).first()).toBeVisible()
}
