/* route-pages.spec.ts — each tool's code is loaded when it is opened (plan 205).
 *
 * Against the production bundle, because the dev server doesn't split files the
 * same way. Every Supabase request is answered in the browser: a signed-in
 * account with a household and empty tables.
 *
 * Registering any route turns Chromium's HTTP cache off, so a tool that opens
 * without network here does so from the code already in the page, not from a
 * cached file.
 */
import { gzipSync } from 'node:zlib'
import { test, expect, type Page, type Response } from '@playwright/test'

/** A page on the slow CI runners can take far longer to open than the default. */
const OPEN = { timeout: 30_000 }
// Room for a test to wait that long more than once.
test.describe.configure({ timeout: 90_000 })

interface Tool {
  path: string
  /** The page's level-1 heading, different for every tool. */
  heading: string
  /** Where the page's own heading isn't the first level. */
  level?: number
  /** The name of its file in `dist/bk-assets`, without the hash. */
  file: string
}

/** The tools with a card on the home page. */
const TOOLS: Tool[] = [
  { path: '/bolanekoll', heading: 'Bolånekoll', file: 'Bolanekoll' },
  { path: '/manadsavslut', heading: 'Månadsavslut', file: 'Manadsavslut' },
  { path: '/hushallsbudget', heading: 'Hushållsbudget', file: 'Hushallsbudget' },
  { path: '/loner', heading: 'Löner', file: 'Loner' },
  { path: '/bostadskalkyl', heading: 'Bostadskalkyl', file: 'Bostadskalkyl' },
  { path: '/konsultkalkyl', heading: 'Konsultkalkyl', file: 'Konsultkalkyl' },
  { path: '/huskalendern', heading: 'Huskalendern', file: 'Huskalendern' },
  { path: '/husplanen', heading: 'Husplanen', file: 'Husplanen' },
  { path: '/cv', heading: 'CV-redigerare', file: 'CvEditor' },
  { path: '/lonevaxling', heading: 'Löneväxling', file: 'Lonevaxling' },
  { path: '/student-loan', heading: 'Studielån', file: 'StudentLoan' },
]

/** One home in Bostadskalkyl, which has an address of its own. */
const CALCULATOR: Tool = { path: '/bostadskalkyl/new', heading: 'Ny bostad', level: 2, file: 'Bostadskalkyl' }

/** The tool used where one is enough. */
const TOOL = TOOLS.find((tool) => tool.path === '/huskalendern')!

/** Matches one built file whatever its hash. */
const builtFile = (name: string) => new RegExp(`/bk-assets/${name}-[\\w-]{8}\\.js$`)

const card = (page: Page, tool: Tool) => page.locator(`a.app-card[href="#${tool.path}"]`)
const heading = (page: Page, tool: Tool) => page.getByRole('heading', { level: tool.level ?? 1, name: tool.heading, exact: true })

async function expectHome(page: Page) {
  await expect(page).toHaveURL(/#\/$/, OPEN)
  await expect(page.locator('a.app-card')).toHaveCount(TOOLS.length, OPEN)
}

// ── The mocked backend ───────────────────────────────────────────────────────

/** A session supabase-js accepts from storage without asking the network. */
function fakeSession(): string {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const exp = 4102444800 // 2100-01-01, so it is never refreshed
  const user = {
    id: 'user-e2e', aud: 'authenticated', role: 'authenticated', email: 'e2e@local.test',
    app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z',
  }
  const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: user.id, role: 'authenticated', exp }), 'e2e-signature'].join('.')
  return JSON.stringify({
    access_token: jwt, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'e2e-refresh', user,
  })
}

/** Signs in and answers for Supabase. Returns a switch for the network, because
 *  `setOffline` alone doesn't stop requests that are answered by a route. */
async function mockBackend(page: Page) {
  let offline = false
  await page.addInitScript(
    (session) => {
      if (window.location.protocol !== 'about:') window.localStorage.setItem('sb-localhost-auth-token', session)
    },
    fakeSession(),
  )
  await page.route('http://localhost:54321/**', (route) => {
    if (offline) return route.abort('internetdisconnected')
    const path = new URL(route.request().url()).pathname
    if (path === '/rest/v1/rpc/claim_household') return route.fulfill({ json: 'hh-e2e' })
    if (path === '/rest/v1/rpc/household_identity') {
      return route.fulfill({ json: {
        household_id: '00000000-aaaa-4aaa-8aaa-000000000001', my_person_id: null, my_profile_name: null, people: [],
      } })
    }
    if (path.startsWith('/rest/')) {
      if (route.request().method() !== 'GET') return route.fulfill({ status: 201, body: '' })
      // With the row count, as from the real server. Without it a list counts as not read.
      return route.fulfill({ json: [], headers: { 'content-range': '*/0', 'access-control-expose-headers': 'content-range' } })
    }
    if (path.startsWith('/functions/')) return route.fulfill({ status: 503, body: '' })
    return route.fulfill({ json: {} })
  })
  return async (value: boolean) => {
    offline = value
    await page.context().setOffline(value)
  }
}

function trackPageErrors(page: Page): Error[] {
  const errors: Error[] = []
  page.on('pageerror', (e) => {
    // The browser's note that a page was left before its transition had started.
    // The router skips it on purpose. Only a slow computer gets back that fast.
    if (e.name === 'AbortError' && e.message.startsWith('Transition was skipped')) return
    errors.push(e)
  })
  return errors
}

/** Turns the background download off the way the app itself does, for a browser
 *  that asks to save data. Then a tool's file is only fetched when it is asked for. */
async function withoutBackgroundDownload(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'connection', { configurable: true, get: () => ({ saveData: true }) })
  })
}

// ── Opening every tool ───────────────────────────────────────────────────────

for (const tool of TOOLS) {
  test(`${tool.path} opens from its card and by direct link, and back returns home`, async ({ page }) => {
    const errors = trackPageErrors(page)
    await mockBackend(page)
    await page.goto('/#/')

    await card(page, tool).click()
    await expect(heading(page, tool)).toBeVisible(OPEN)
    await page.goBack()
    await expectHome(page)

    // A direct link: leave the app first, so that it is loaded from nothing.
    await page.goto('about:blank')
    await page.goto(`/#${tool.path}`)
    await expect(heading(page, tool)).toBeVisible(OPEN)
    expect(errors).toEqual([])
  })
}

test('a new home opens from the list and by direct link, and back returns', async ({ page }) => {
  const errors = trackPageErrors(page)
  await mockBackend(page)
  const dashboard = TOOLS.find((tool) => tool.path === '/bostadskalkyl')!
  await page.goto('/#/')
  await card(page, dashboard).click()
  await page.getByRole('button', { name: 'Lägg till', exact: true }).click()
  await page.getByRole('menuitem', { name: /^Räkna utan att spara/ }).click()
  await expect(heading(page, CALCULATOR)).toBeVisible(OPEN)
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'Lägg till den första bostaden' })).toBeVisible(OPEN)
  await page.goBack()
  await expectHome(page)

  await page.goto('about:blank')
  await page.goto(`/#${CALCULATOR.path}`)
  await expect(heading(page, CALCULATOR)).toBeVisible(OPEN)
  expect(errors).toEqual([])
})

// ── The top bar ──────────────────────────────────────────────────────────────

for (const [name, viewport] of [['phone', { width: 390, height: 844 }], ['computer', { width: 1440, height: 900 }]] as const) test.describe(`on a ${name}`, () => {
  test.use({ viewport })

  /** Makes the page longer than the screen, as with nothing saved most tools fit on it, and
   *  scrolls. Tried again until it holds: a tool may replace its elements when the data is in. */
  const scrollDown = (page: Page) => expect.poll(() => page.evaluate(() => {
    if (!document.getElementById('e2e-spacer')) {
      const spacer = document.createElement('div')
      spacer.id = 'e2e-spacer'
      spacer.style.cssText = 'flex: none; height: 3000px'
      document.querySelector('.page-header')!.parentElement!.append(spacer)
    }
    window.scrollTo(0, 900)
    return Math.round(window.scrollY)
  })).toBe(900)
  const top = (page: Page, selector: string) =>
    page.locator(selector).evaluate((el) => Math.round(el.getBoundingClientRect().top))

  // Husplanen fills the window and has a bar of its own. On a computer the
  // calculators do too: their columns scroll under a bar that never moves.
  const fixed = ['/husplanen', ...(name === 'computer' ? ['/konsultkalkyl', '/lonevaxling', '/student-loan'] : [])]
  for (const tool of TOOLS.filter((t) => !fixed.includes(t.path))) {
    test(`${tool.path} keeps its top bar in view when scrolled`, async ({ page }) => {
      await mockBackend(page)
      await page.goto(`/#${tool.path}`)
      await expect(heading(page, tool)).toBeVisible(OPEN)
      await scrollDown(page)
      await expect.poll(() => top(page, '.page-header')).toBe(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width)
    })
  }

  test('the top bar stops below the offline banner', async ({ page }) => {
    const setOffline = await mockBackend(page)
    await page.goto(`/#${TOOL.path}`)
    await expect(heading(page, TOOL)).toBeVisible(OPEN)
    await setOffline(true)
    const banner = page.locator('.offline-banner')
    await expect(banner).toBeVisible()
    await scrollDown(page)
    const height = await banner.evaluate((el) => Math.round(el.getBoundingClientRect().height))
    expect(height).toBeGreaterThan(0)
    await expect.poll(() => top(page, '.page-header')).toBe(height)
  })
})

// ── A file that is gone, as after a deploy ───────────────────────────────────

test('a missing tool file reloads once, then shows the error page until it is back', async ({ page }) => {
  const errors = trackPageErrors(page)
  await mockBackend(page)
  // Page loads are counted, not requests for the file: the background download
  // asks for it too, and must never reload.
  let loads = 0
  page.on('load', () => { loads++ })
  const file = builtFile(TOOL.file)
  await page.route(file, (route) => route.fulfill({ status: 404, body: '' }))

  const backgroundAsked = () => page.waitForResponse(file, { timeout: 60_000 })

  const first = backgroundAsked()
  await page.goto('/#/')
  await expectHome(page)
  await first
  expect(loads).toBe(1)

  const second = backgroundAsked()
  const reloaded = page.waitForEvent('load')
  await card(page, TOOL).click()
  await reloaded
  await expectHome(page)
  await second

  await card(page, TOOL).click()
  await expect(page.getByRole('alert').getByRole('heading', { name: 'Något gick fel' })).toBeVisible(OPEN)
  expect(loads).toBe(2)

  await page.unroute(file)
  await page.getByRole('button', { name: 'Försök igen' }).click()
  await expect(heading(page, TOOL)).toBeVisible(OPEN)
  expect(loads).toBe(3)
  expect(errors).toEqual([])
})

// ── Offline ──────────────────────────────────────────────────────────────────

test('after the background download every tool opens offline', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = trackPageErrors(page)
  const setOffline = await mockBackend(page)
  const pages = [...TOOLS, CALCULATOR]

  // Done when every tool's file has arrived and no other is still on its way.
  const pending = new Set<string>()
  const arrived: string[] = []
  page.on('request', (r) => { if (r.url().includes('/bk-assets/')) pending.add(r.url()) })
  page.on('requestfinished', (r) => { if (pending.delete(r.url())) arrived.push(r.url()) })
  page.on('requestfailed', (r) => { pending.delete(r.url()) })

  await page.goto('/#/')
  await expectHome(page)
  await expect.poll(
    () => pages.filter((tool) => !arrived.some((url) => builtFile(tool.file).test(url))).map((tool) => tool.file),
    { timeout: 60_000 },
  ).toEqual([])
  await expect.poll(() => [...pending], OPEN).toEqual([])

  await setOffline(true)
  for (const tool of TOOLS) {
    await card(page, tool).click()
    await expect(heading(page, tool), tool.path).toBeVisible(OPEN)
    await page.goBack()
    await expectHome(page)
  }
  // No card of its own, so go to its address.
  await page.evaluate((path) => { window.location.hash = path }, CALCULATOR.path)
  await expect(heading(page, CALCULATOR)).toBeVisible(OPEN)
  expect(errors).toEqual([])
})

test('a tool that was not fetched shows the offline page, and opens once back online', async ({ page }) => {
  const errors = trackPageErrors(page)
  const setOffline = await mockBackend(page)
  await withoutBackgroundDownload(page)
  let loads = 0
  page.on('load', () => { loads++ })
  await page.goto('/#/')
  await expectHome(page)

  await setOffline(true)
  await card(page, TOOL).click()
  await expect(page.getByRole('alert').getByRole('heading', { name: 'Du är offline' })).toBeVisible(OPEN)
  await page.goBack()
  await expectHome(page)

  await setOffline(false)
  // Chromium remembers that the import failed and refuses it for as long as the
  // page lives, so the app's one reload is what gets the file again.
  const reloaded = page.waitForEvent('load')
  await card(page, TOOL).click()
  await reloaded
  await expectHome(page)
  expect(loads).toBe(2)

  await card(page, TOOL).click()
  await expect(heading(page, TOOL)).toBeVisible(OPEN)
  expect(loads).toBe(2)
  expect(errors).toEqual([])
})

// ── A slow connection ────────────────────────────────────────────────────────

test('a slow tool shows the line, and further taps navigate only once', async ({ page }) => {
  const errors = trackPageErrors(page)
  await mockBackend(page)
  await withoutBackgroundDownload(page)
  await page.route(builtFile(TOOL.file), async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3000))
    await route.continue()
  })
  await page.goto('/#/')
  await expectHome(page)
  const historyLength = () => page.evaluate(() => window.history.length)
  const before = await historyLength()

  await card(page, TOOL).dblclick()
  const line = page.getByRole('progressbar', { name: 'Öppnar…' })
  await expect(line).toBeVisible()
  // Still on the home page while the file is on its way, where a tap on another
  // card must not take over. (The router would merge two taps on the same card
  // by itself.)
  await expect(page).toHaveURL(/#\/$/)
  await card(page, TOOLS[0]).click()

  await expect(heading(page, TOOL)).toBeVisible(OPEN)
  await expect(line).toHaveCount(0)
  expect(await historyLength()).toBe(before + 1)
  await page.goBack()
  await expectHome(page)
  expect(errors).toEqual([])
})

// ── Motion ───────────────────────────────────────────────────────────────────

test('with motion on, a tool stands still when it opens, and shows every block that is scrolled to', async ({ page }) => {
  const errors = trackPageErrors(page)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 390, height: 844 })
  await mockBackend(page)
  await page.goto('/#/')
  await expectHome(page)
  await page.locator('a[href="#/konsultkalkyl"]').first().click()
  const waiting = page.locator('[data-reveal="wait"]')
  await expect(waiting).not.toHaveCount(0)
  // What was seen while the page grew out of its card doesn't come in once more.
  await expect(page.locator('.section').first()).not.toHaveAttribute('data-reveal')

  await page.mouse.move(195, 500)
  await expect(async () => {
    await page.mouse.wheel(0, 500)
    await expect(waiting).toHaveCount(0, { timeout: 100 })
  }).toPass({ timeout: 15_000 })
  for (const block of await page.locator('[data-reveal="in"]').all()) await expect(block).toHaveCSS('opacity', '1')
  expect(errors).toEqual([])
})

// ── Size ─────────────────────────────────────────────────────────────────────

/* The home page waits for this much JavaScript before it can be used. Tools are
 * in files of their own so that it doesn't grow with every tool (550 kB when
 * they were all in the first file). Over the limit? Look for an import that pulls
 * a tool, or something only a tool needs, into Home, AppShell or what they
 * import, and load it with the tool instead (lib/route-pages.ts). Raise the
 * limit only if the home page itself really needs the new code. */
const LIMIT_KB = 310

test(`the home page needs at most ${LIMIT_KB} kB of JavaScript (gzip)`, async ({ page }) => {
  await mockBackend(page)
  // Otherwise the tools' shared files would be counted too.
  await withoutBackgroundDownload(page)
  const scripts: Response[] = []
  page.on('response', (r) => { if (new URL(r.url()).pathname.endsWith('.js')) scripts.push(r) })
  await page.goto('/#/')
  await expectHome(page)

  // The 3D scene behind the heading loads after the page and isn't waited for.
  // With reduced motion, as here, it isn't loaded at all.
  const needed = scripts.filter((r) => !/\/(HeroScene|react-three-fiber)[^/]*\.js$/.test(r.url()))
  expect(needed.some((r) => builtFile('index').test(r.url()))).toBe(true)
  const sizes = await Promise.all(needed.map(async (r) => gzipSync(await r.body(), { level: 9 }).length))
  const kB = sizes.reduce((sum, size) => sum + size, 0) / 1000
  test.info().annotations.push({ type: 'home page JavaScript', description: `${kB.toFixed(1)} kB` })
  console.log(`Home page JavaScript: ${kB.toFixed(1)} kB gzip in ${needed.length} files`)
  expect(kB).toBeLessThanOrEqual(LIMIT_KB)
})
