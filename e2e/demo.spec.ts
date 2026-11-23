// ============================================
// E2E — the demo path a reviewer clicks through
// ============================================
// Note: Playwright's Chromium has no H.264/AAC codecs, so the HLS demo stream
// cannot actually decode here; the player test checks that the watch page
// mounts the player and its <video> element, not that frames render.

import { test, expect } from '@playwright/test'
import { DEMO_MOVIE, e2eUser, loginViaUi } from './helpers'

// Starts from the header search, not the home rows: the home page is built
// from TMDB, which CI has no key for. Search suggestions come from the app's
// own catalog (Elasticsearch, falling back to PostgreSQL), so this path only
// needs the seeded database.
test('search → movie detail → watch page with the player', async ({ page }) => {
  await page.goto('/')
  await page.getByPlaceholder('Tìm kiếm phim...').fill(DEMO_MOVIE.title)
  const suggestion = page.locator(`a[href*="/movie/"]`).filter({ hasText: DEMO_MOVIE.title }).first()
  await expect(suggestion).toBeVisible()
  await suggestion.click()

  await expect(page).toHaveURL(/\/movie\//)
  await expect(page.getByRole('heading', { name: DEMO_MOVIE.title }).first()).toBeVisible()

  await page.getByRole('link', { name: /Xem phim/ }).first().click()
  await expect(page).toHaveURL(/\/watch\//)
  await expect(page.locator('video').first()).toBeAttached()
})

test('sign in through the login page, then sign out', async ({ page, request }) => {
  const user = await e2eUser(request)
  await loginViaUi(page, user)

  await page.getByText(user.name, { exact: true }).first().click()
  await page.getByRole('menuitem', { name: 'Đăng xuất' }).click()

  // Sign-out lands on the login page (callbackUrl: '/login') and the session is gone.
  await expect(page).toHaveURL(/\/login/)
  await expect(page.getByPlaceholder('Nhập mật khẩu')).toBeVisible()
  const session = await page.request.get('/api/auth/session').then((r) => r.json())
  expect(session?.user).toBeFalsy()
})

test('anonymous visitors are sent from /dashboard to /login', async ({ page }) => {
  await page.goto('/dashboard')
  await expect(page).toHaveURL(/\/login/)
})

test('watch party: host creates a room, a guest joins by link, chat is realtime both ways', async ({ browser, request }) => {
  const host = await browser.newContext()
  const guest = await browser.newContext()
  try {
    const hostPage = await host.newPage()
    const user = await e2eUser(request)
    await loginViaUi(hostPage, user)

    // Host opens the movie and creates a room from the player.
    await hostPage.goto(`/watch/${DEMO_MOVIE.slug}`)
    await hostPage.getByTitle('Tạo phòng xem chung').click()
    const created = hostPage.waitForResponse((r) => r.url().includes('/api/watch-party/create') && r.request().method() === 'POST')
    await hostPage.getByRole('button', { name: 'Tạo phòng ngay' }).click()
    const body = await (await created).json()
    const code: string = body.room?.code || body.room?.roomCode
    expect(code, JSON.stringify(body)).toMatch(/^[A-Z0-9]{4,}$/)
    await expect(hostPage.getByText(code).first()).toBeVisible()

    // Guest (not signed in) opens the invite link.
    const guestPage = await guest.newPage()
    await guestPage.goto(`/xem-chung/${code}`)
    await expect(guestPage).toHaveURL(new RegExp(`/watch/${DEMO_MOVIE.slug}.*room=${code}`))

    const hostChat = hostPage.getByPlaceholder('Nhập tin nhắn...')
    const guestChat = guestPage.getByPlaceholder('Nhập tin nhắn...')
    await expect(hostChat).toBeVisible()
    await expect(guestChat).toBeVisible()

    // Host → guest.
    const hello = `Xin chào từ chủ phòng ${Date.now()}`
    await hostChat.fill(hello)
    await hostChat.press('Enter')
    await expect(guestPage.getByText(hello)).toBeVisible()

    // Guest → host.
    const reply = `Khách đã vào phòng ${Date.now()}`
    await guestChat.fill(reply)
    await guestChat.press('Enter')
    await expect(hostPage.getByText(reply)).toBeVisible()
  } finally {
    await host.close()
    await guest.close()
  }
})
