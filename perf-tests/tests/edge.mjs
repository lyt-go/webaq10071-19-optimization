import { chromium } from 'playwright'
const browser = await chromium.launch({ headless: true,
  executablePath: '/opt/s11-playwright-browsers/chromium-1194/chrome-linux/chrome',
  args: ['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage'] })
const out = []
// 1. 种子完整性与同 URL 时序唯一性（动作触发落盘后校验）
{
  const ctx = await browser.newContext(); const page = await ctx.newPage()
  await page.goto('http://127.0.0.1:4173/slow', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="result-total"]')
  out.push(['冷开主存储不落盘', await page.evaluate((k) => localStorage.getItem(k) === null, 'load-timeline:entries:v2')])
  // 用一次动作触发 saveRows 落盘
  await page.locator('[data-testid="action-1-提交确认"]').click()
  await page.waitForFunction(() => document.querySelector('[data-testid="row-1"]')?.getAttribute('data-status') === '待确认')
  const d = await page.evaluate(() => {
    const slow = JSON.parse(localStorage.getItem('load-timeline:entries:v2')).slow
    const seqs = slow.map(r => r.采样时序)
    const groups = {}
    for (const r of slow) (groups[r.资源路径] ??= []).push(r.采样时序)
    return { count: slow.length, unique: new Set(seqs).size === seqs.length,
      hasDupPath: Object.values(groups).some(g => g.length > 1), batch: slow[0].采样批次 }
  })
  out.push(['2400条且时序唯一', d.count === 2400 && d.unique])
  out.push(['存在同URL多笔且批次一致', d.hasDupPath && d.batch === 'SAMPLE-2400'])
  await ctx.close()
}
// 2. 草稿跨刷新恢复
{
  const ctx = await browser.newContext(); const page = await ctx.newPage()
  await page.goto('http://127.0.0.1:4173/slow', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="select-2"]')
  await page.locator('[data-testid="select-2"]').click()
  await page.goto('http://127.0.0.1:4173/block', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="block-handoff-panel"]')
  await page.reload({ waitUntil: 'domcontentloaded' })
  const code = await page.locator('[data-testid="draft-code"]').first().textContent()
  out.push(['刷新后草稿仍可恢复', code === 'SLOW-0002'])
  await ctx.close()
}
// 3. 重置慢资源恢复 2400 条
{
  const ctx = await browser.newContext(); const page = await ctx.newPage()
  await page.goto('http://127.0.0.1:4173/slow', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="result-total"]')
  page.once('dialog', d => d.accept())
  await page.locator('button:has-text("重置本模块")').click()
  await page.waitForFunction(() => document.querySelector('[data-testid="result-total"]')?.textContent.includes('2400'))
  out.push(['重置后回到2400条', (await page.locator('[data-testid="result-total"]').textContent()).includes('2400')])
  await ctx.close()
}
for (const [name, ok] of out) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
await browser.close()
process.exitCode = out.every(([, ok]) => ok) ? 0 : 1
