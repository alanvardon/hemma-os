// node viewer/shots.mjs <out-dir> <cameras> [preset]   Photographs the prototype from the stills' cameras.
import { chromium } from '@playwright/test'

const [out, cams, preset = 'midday', extra = ''] = process.argv.slice(2)
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu'] })
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } })
page.on('console', (m) => { if (m.type() !== 'debug' && !/favicon|vite/.test(m.text())) console.log(m.type(), m.text().slice(0, 600)) })
page.on('pageerror', (e) => console.log('PAGE ERROR', e.message))
for (const c of cams) {
  await page.goto(`http://127.0.0.1:5198/?cam=${c}&light=${preset}${extra}`)
  await page.waitForSelector('html[data-ready]', { timeout: 60000 })
  await page.waitForTimeout(1200)
  await page.screenshot({ path: `${out}/${c}-${preset}${extra.replace(/\W/g, '')}.png` })
}
await browser.close()
