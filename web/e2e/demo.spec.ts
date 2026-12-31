/* demo.spec.ts — demo mode on a device where a real household is signed in.
 *
 * The only things that matter here are the promises to whoever turns it on: none
 * of the household's own data is on any page, no request leaves for its server,
 * and all of it is back, unchanged, afterwards. The real data is a mocked backend
 * whose every text is REAL.
 */
import { test, expect, type Page } from '@playwright/test'

const REAL = 'Hemligt värde'
const PATHS = [
  '/', '/bolanekoll', '/manadsavslut', '/hushallsbudget', '/loner', '/bostadskalkyl', '/konsultkalkyl', '/huskalendern',
  '/husplanen', '/cv', '/lonevaxling', '/student-loan',
]
const OPEN = { timeout: 30_000 }
test.describe.configure({ timeout: 120_000 })

function session(): string {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const exp = 4102444800
  const user = {
    id: 'user-e2e', aud: 'authenticated', role: 'authenticated', email: 'real@local.test',
    app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z',
  }
  return JSON.stringify({
    access_token: [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: user.id, role: 'authenticated', exp }), 'e2e-signature'].join('.'),
    token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'e2e-refresh', user,
  })
}

const HOUSE_ITEM = {
  id: 'real-1', created_at: '2026-01-01T00:00:00Z', type: 'log', title: REAL, category: 'övrigt', date: '2026-01-01', cost: 1,
  vendor: null, interval_years: null, remind_days: 60, notes: null, revision: 1,
}

/** A signed-in household with one entry. Returns the requests made to its server. */
async function realHousehold(page: Page): Promise<string[]> {
  const requests: string[] = []
  // Once, like a real sign-in: what is there after that is up to the app.
  await page.goto('/bk-assets/')
  await page.evaluate((value) => localStorage.setItem('sb-localhost-auth-token', value), session())
  await page.route('http://localhost:54321/**', (route) => {
    const path = new URL(route.request().url()).pathname
    requests.push(path)
    if (path === '/rest/v1/rpc/claim_household') return route.fulfill({ json: 'hh-e2e' })
    if (path.startsWith('/rest/v1/rpc/')) return route.fulfill({ json: null })
    const rows = path === '/rest/v1/house_items' ? [HOUSE_ITEM] : []
    return route.fulfill({
      json: rows,
      headers: { 'content-range': rows.length ? '0-0/1' : '*/0', 'access-control-expose-headers': 'content-range' },
    })
  })
  return requests
}

const banner = (page: Page) => page.getByText('Demoläge: alla uppgifter är påhittade')
const stored = (page: Page) => page.evaluate(() => {
  // A fresh frame has the storage of the device, also when the page's own is replaced.
  const frame = document.body.appendChild(document.createElement('iframe'))
  const all = JSON.stringify({ ...frame.contentWindow!.localStorage })
  frame.remove()
  return all
})

test('demo mode shows none of the real data, sends nothing, and gives everything back', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const requests = await realHousehold(page)
  await page.goto('/#/huskalendern?view=done')
  await expect(page.getByText(REAL).first()).toBeVisible(OPEN)
  await page.goto('/#/')
  await expect(page.locator('a.app-card')).toHaveCount(PATHS.length - 1, OPEN)
  const before = await stored(page)
  expect(before).toContain(REAL)

  await page.getByRole('button', { name: 'Hushåll', exact: true }).click()
  await page.getByRole('switch', { name: 'Visa påhittade uppgifter' }).click()
  await expect(banner(page)).toBeVisible(OPEN)
  requests.length = 0

  for (const path of PATHS) {
    await page.goto(`/#${path}`)
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible(OPEN)
    await expect(banner(page)).toBeVisible()
    await expect(page.getByText(REAL)).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), path).toBe(true)
  }
  // Still a demo when the app is opened again.
  await page.goto('/#/huskalendern?view=done')
  await expect(page.getByText('Målat altanen').first()).toBeVisible(OPEN)
  await page.reload()
  await expect(banner(page)).toBeVisible(OPEN)
  expect(requests).toEqual([])
  expect(errors).toEqual([])
  // The real app may have cached a little more after `before`, but nothing is lost or made up.
  const during = await stored(page)
  expect(JSON.parse(during)).toMatchObject(JSON.parse(before))
  expect(during).not.toMatch(/Robin|Exempel/)

  await page.getByRole('button', { name: 'Avsluta', exact: true }).click()
  await page.getByRole('button', { name: 'Visa riktiga uppgifter' }).click()
  await expect(page).toHaveURL(/#\/$/, OPEN)
  await expect(banner(page)).toHaveCount(0, OPEN)
  await page.goto('/#/huskalendern?view=done')
  await expect(page.getByText(REAL).first()).toBeVisible(OPEN)
  await expect(page.getByText('Målat altanen')).toHaveCount(0)
})
