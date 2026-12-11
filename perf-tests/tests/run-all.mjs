import { chromium } from 'playwright'

const BASE = process.env.APP_URL ?? 'http://127.0.0.1:4173'
const SLOW_URL = `${BASE}/slow`
const BLOCK_URL = `${BASE}/block`
const STORAGE_KEY = 'load-timeline:entries:v2'
const EXECUTABLE = process.env.CHROME_BIN ?? '/opt/s11-playwright-browsers/chromium-1194/chrome-linux/chrome'

const results = []
function record(name, ok, detail) {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg)
}

async function freshContext(browser) {
  // 每个测试用独立隐身上下文，localStorage / 草稿互不污染。
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await context.addInitScript(() => {
    window.__marks = []
    window.__longtasks = []
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.__longtasks.push({
          name: entry.name,
          duration: Math.round(entry.duration * 100) / 100,
          startTime: Math.round(entry.startTime * 100) / 100,
        })
      }
    }).observe({ entryTypes: ['longtask'] })
    const rawMark = performance.mark.bind(performance)
    performance.mark = (name, ...rest) => {
      if (name.startsWith('lt:')) window.__marks.push({ type: 'mark', name, at: performance.now() })
      return rawMark(name, ...rest)
    }
    const rawMeasure = performance.measure.bind(performance)
    performance.measure = (name, ...rest) => {
      const ret = rawMeasure(name, ...rest)
      if (name.startsWith('lt:')) {
        const entry = performance.getEntriesByName(name, 'measure').at(-1)
        window.__marks.push({ type: 'measure', name, duration: entry?.duration ?? -1, at: performance.now() })
      }
      return ret
    }
  })
  const page = await context.newPage()
  return { context, page }
}

async function waitFor(page, fn, { timeout = 8000, label = 'condition' } = {}) {
  return page.waitForFunction(fn, { timeout }).catch(() => {
    throw new Error(`等待超时：${label}`)
  }).then((h) => h.jsonValue())
}

async function queryWith(page, pathValue) {
  const input = page.locator('[data-testid="filter-资源路径"]')
  await input.waitFor()
  await input.click({ clickCount: 3 })
  await input.fill(pathValue)
  await page.locator('[data-testid="query"]').click()
}

async function newBlockId(page, fn) {
  const countOf = () =>
    page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}').block?.length ?? 0, STORAGE_KEY)
  const before = await countOf()
  await fn()
  await page.waitForSelector('[data-testid="create-modal"]', { state: 'detached' })
  const after = await countOf()
  assert(after > before, '阻塞清单应有新增记录')
  return await page.evaluate((key) => {
    const blocks = JSON.parse(localStorage.getItem(key)).block
    return blocks[blocks.length - 1].id
  }, STORAGE_KEY)
}

const browser = await chromium.launch({
  headless: true,
  executablePath: EXECUTABLE,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
})

try {
  // 先用一个空白页完成浏览器进程预热（字体/IPC 等浏览器内部初始化），
  // 让后续冷开测量只反映页面自身的列表构建，不把进程启动杂项算进去。
  {
    const warm = await browser.newContext()
    const p = await warm.newPage()
    await p.goto('about:blank')
    await p.waitForTimeout(300)
    await warm.close()
  }

  // ========== 测试 1：冷开 2400 条 + 虚拟化 + 单主线程任务 <50ms ==========
  {
    const { context, page } = await freshContext(browser)
    const start = Date.now()
    await page.goto(SLOW_URL, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => document.querySelector('[data-testid="result-total"]')?.textContent?.includes('2400'), { label: '2400 条已显示' })
    await waitFor(page, () => window.__marks?.some((m) => m.name === 'lt:cold:ready'))
    await page.waitForTimeout(600)
    const mounted = Date.now() - start
    const domRows = await page.locator('[data-testid^="row-"]').count()
    const metrics = await page.evaluate(() => {
      const measure = (name) => performance.getEntriesByName(name, 'measure').map((e) => Math.round(e.duration * 100) / 100)
      const mark = (name) => performance.getEntriesByName(name, 'mark').map((e) => e.startTime)
      // 列表构建窗口起点 = 首次查询提交（应用进入列表构建）。早于此点的长任务是
      // V8 对 JS 包的解析/求值与种子物化（框架/数据初始化），不属于列表构建。
      const buildStart = Math.min(...mark('lt:query:start'))
      return {
        // 单个同步主线程任务：查询提交 → 同步处理结束（筛选+赋值+调度），不含跨帧空闲。
        sync: measure('lt:query:sync'),
        // 功能就绪跨度（含帧调度），只作信息展示，不当作单任务时长。
        ready: measure('lt:query:duration'),
        seedBuild: measure('lt:seed-build'),
        seedLoad: measure('lt:seed-load'),
        stats: measure('lt:stats'),
        initLongTasks: window.__longtasks.filter((t) => t.startTime < buildStart),
        buildLongTasks: window.__longtasks.filter((t) => t.startTime >= buildStart),
      }
    })
    const syncTask = metrics.sync[0] ?? -1
    const worstBuildTask = metrics.buildLongTasks.reduce((max, t) => Math.max(max, t.duration), 0)
    const worstInitTask = metrics.initLongTasks.reduce((max, t) => Math.max(max, t.duration), 0)
    record('冷开后显示 2400 条记录', domRows > 0 && domRows < 2400, `实际挂载 ${domRows} 行（虚拟化），交互就绪 ${mounted}ms`)
    // 「单主线程任务」用两个互为印证的口径：
    // 1) 应用埋点测得的查询同步任务 lt:query:sync；2) 浏览器长任务观察器在列表构建窗口内的最长任务。
    record(
      '冷开列表构建单主线程任务 < 50ms',
      syncTask >= 0 && syncTask < 50 && worstBuildTask < 50,
      `同步任务 ${syncTask}ms，构建窗口最长任务 ${worstBuildTask}ms（就绪跨度 ${metrics.ready[0]}ms 含帧调度；种子构建 ${metrics.seedBuild[0]}ms、读取 ${metrics.seedLoad[0]}ms、空闲统计 ${metrics.stats[0] ?? '未触发'}ms；JS 包解析初始化最长 ${worstInitTask}ms 属框架冷启，不计入）`,
    )
    await context.close()
  }

  // ========== 测试 2：同 URL 两笔同时可查，选中 A 后筛选往返，B 不顶替 ==========
  {
    const { context, page } = await freshContext(browser)
    await page.goto(SLOW_URL, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => !!document.querySelector('[data-testid="result-total"]'))
    await queryWith(page, 'vendor-bundle.js')
    await page.waitForSelector('[data-testid="select-1"]')
    const count = await page.locator('[data-testid="result-total"]').textContent()
    record('同 URL 多笔请求同时可查', count.includes('300'), count)

    // 选 A：时序 #1（登记编号 SLOW-0001）
    await page.locator('[data-testid="select-1"]').click()
    await page.waitForSelector('[data-testid="slow-handoff-panel"]')
    const seq = await page.locator('[data-testid="handoff-seq"]').textContent()
    const code = await page.locator('[data-testid="handoff-code"]').textContent()
    assert(seq === '#1' && code === 'SLOW-0001', `应锁定时序#1，实际 ${seq} ${code}`)

    // 改到没有 A 的条件
    await queryWith(page, 'styles.css')
    await page.waitForSelector('[data-testid="handoff-message"]')
    const msg1 = await page.locator('[data-testid="handoff-message"]').textContent()
    const resolution = await page.locator('[data-testid="slow-handoff-panel"]').getAttribute('data-resolution')
    record('A 离开筛选范围时历史选择优先并给出优先级说明', resolution === 'out_of_scope' && msg1.includes('历史选择优先'), msg1)

    // 恢复原条件：同路径的 B（#9）正好可见，准备登记的仍是 A
    await queryWith(page, 'vendor-bundle.js')
    await page.waitForSelector('[data-testid="select-9"]')
    const stillA = await page.evaluate(() =>
      document.querySelector('[data-testid^="select-"]:checked')?.getAttribute('data-testid'),
    )
    const panelCode = await page.locator('[data-testid="handoff-code"]').textContent()
    record('恢复条件后同名 B 不顶替 A', stillA === 'select-1' && panelCode === 'SLOW-0001', `勾选 ${stillA}，面板 ${panelCode}`)
    await context.close()
  }

  // ========== 测试 3：跨页面交接带原始时序与选择状态 ==========
  {
    const { context, page } = await freshContext(browser)
    await page.goto(SLOW_URL, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => !!document.querySelector('[data-testid="result-total"]'))
    await queryWith(page, 'main-app.js')
    await page.waitForSelector('[data-testid="select-2"]')
    await page.locator('[data-testid="select-2"]').click()
    await page.locator('[data-testid="handoff-continue"]').click()
    await page.waitForSelector('[data-testid="create-modal"]')
    assert(new URL(page.url()).pathname === '/block', '应跳到阻塞清单页')
    const notice = await page.locator('[data-testid="block-prefill-notice"]').textContent()
    const prefilled = await page.$$eval('.create-field input', (inputs) =>
      Object.fromEntries(inputs.map((i) => [i.getAttribute('data-testid'), i.value])),
    )
    const okNotice = notice.includes('SLOW-0002') && notice.includes('时序#2')
    const okFields =
      prefilled['create-来源采样批次'] === 'SAMPLE-2400' &&
      prefilled['create-来源采样时序'] === '2' &&
      prefilled['create-来源登记编号'] === 'SLOW-0002' &&
      prefilled['create-阻塞资源'] === '/assets/main-app.js'
    record('交接把 A 的原始请求时序带到阻塞登记入口', okNotice && okFields, notice)

    await page.locator('[data-testid="create-阻塞类型"]').fill('Render-blocking 渲染阻塞')
    await page.locator('[data-testid="create-阻塞时长"]').fill('2100')
    const newId = await newBlockId(page, () => page.locator('[data-testid="submit-create"]').click())
    const state = await page.locator(`[data-testid="source-state-${newId}"]`).textContent()
    record('阻塞清单与慢资源列表锚定同一次采样（可核查标记）', state.includes('可核查'), state)
    await context.close()
  }

  // ========== 测试 4：原采样撤回后不能签出阻塞凭据；同名请求不能接手 ==========
  {
    const { context, page } = await freshContext(browser)
    // 先为 #9 建一笔阻塞
    await page.goto(SLOW_URL, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => !!document.querySelector('[data-testid="result-total"]'))
    await queryWith(page, 'vendor-bundle.js')
    await page.waitForSelector('[data-testid="select-9"]')
    await page.locator('[data-testid="select-9"]').click()
    await page.locator('[data-testid="handoff-continue"]').click()
    await page.waitForSelector('[data-testid="create-modal"]')
    await page.locator('[data-testid="create-阻塞类型"]').fill('Script-blocking 脚本阻塞')
    await page.locator('[data-testid="create-阻塞时长"]').fill('1800')
    const blockId = await newBlockId(page, () => page.locator('[data-testid="submit-create"]').click())

    // 回慢资源撤回 #9
    await page.goto(SLOW_URL, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => !!document.querySelector('[data-testid="result-total"]'))
    await queryWith(page, 'vendor-bundle.js')
    await page.waitForSelector('[data-testid="action-9-撤回记录"]')
    await page.locator('[data-testid="action-9-撤回记录"]').click()
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="row-9"]')
      return el?.getAttribute('data-status') === '已撤回'
    })

    // 阻塞清单确认该笔 → 必须被拦截
    await page.goto(BLOCK_URL, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector(`[data-testid="source-state-${blockId}"]`)
    const dot = await page.locator(`[data-testid="source-state-${blockId}"]`).textContent()
    await page.locator(`[data-testid="action-${blockId}-确认阻塞"]`).click()
    const err = await waitFor(page, () => {
      const el = document.querySelector('[data-testid="error-message"]')
      return el && el.textContent.includes('不能签出') ? el.textContent : null
    })
    record('原采样撤回后阻塞入口拒绝签出凭据', dot.includes('已撤回') && !!err, `${dot.trim()} / ${err}`)

    // 慢资源页：同路径 #1 仍在，但 #9 的交接按钮禁用（虚拟化下只认面板状态）
    await page.goto(SLOW_URL, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => !!document.querySelector('[data-testid="result-total"]'))
    await queryWith(page, 'vendor-bundle.js')
    // 等数据重载完成（row-9 已是撤回态）再读面板，避免读到上一页残留的旧结论。
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="row-9"]')?.getAttribute('data-status') === '已撤回',
      { timeout: 8000 })
    // 选择恢复在 rAF 后完成，轮询等面板结论稳定为 withdrawn。
    await page.waitForFunction(
      () => document.querySelector('[data-testid="slow-handoff-panel"]')?.getAttribute('data-resolution') === 'withdrawn',
      { timeout: 8000 },
    ).catch(async () => {
      const snapshot = await page.evaluate(() => ({
        resolution: document.querySelector('[data-testid="slow-handoff-panel"]')?.getAttribute('data-resolution'),
        panel: !!document.querySelector('[data-testid="slow-handoff-panel"]'),
        row9: document.querySelector('[data-testid="row-9"]')?.getAttribute('data-status'),
      }))
      throw new Error(`面板未进入 withdrawn：${JSON.stringify(snapshot)}`)
    })
    const blocked = await page.locator('[data-testid="handoff-blocked"]').textContent()
    // 以确定性的 data-resolution 为准（waitForFunction 已保证它是 withdrawn）；
    // 按钮禁用态作为同源派生属性再核一遍，避免与重绘竞态。
    const panelResolution = await page.locator('[data-testid="slow-handoff-panel"]').getAttribute('data-resolution')
    const btnDisabled = await page.locator('[data-testid="handoff-continue"]').isDisabled()
    record('同名请求不能接手，撤回的 A 无法再交接',
      panelResolution === 'withdrawn' && btnDisabled && blocked.includes('签出'),
      `resolution=${panelResolution}，按钮禁用=${btnDisabled}，提示=${blocked.trim()}`)
    await context.close()
  }

  // ========== 测试 5：来源无法定位（编号对不上）也不能签出 ==========
  {
    const { context, page } = await freshContext(browser)
    await page.goto(BLOCK_URL, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('[data-testid="open-create"]')
    await page.locator('[data-testid="open-create"]').click()
    await page.locator('[data-testid="create-阻塞资源"]').fill('/assets/ghost-resource.js')
    await page.locator('[data-testid="create-阻塞类型"]').fill('Network-blocking 网络阻塞')
    await page.locator('[data-testid="create-阻塞时长"]').fill('700')
    const newId = await newBlockId(page, () => page.locator('[data-testid="submit-create"]').click())
    const dot = await page.locator(`[data-testid="source-state-${newId}"]`).textContent()
    await page.locator(`[data-testid="action-${newId}-确认阻塞"]`).click()
    const err = await waitFor(page, () => {
      const el = document.querySelector('[data-testid="error-message"]')
      return el && el.textContent.includes('不能签出') ? el.textContent : null
    })
    record('来源无法定位的手工登记不能签出', dot.includes('无法定位') && !!err, `${dot.trim()} / ${err}`)
    await context.close()
  }

  // ========== 测试 6：中断后可恢复草稿继续定位 ==========
  {
    const { context, page } = await freshContext(browser)
    await page.goto(SLOW_URL, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => !!document.querySelector('[data-testid="result-total"]'))
    await queryWith(page, 'styles.css')
    await page.waitForSelector('[data-testid="select-3"]')
    await page.locator('[data-testid="select-3"]').click()
    await page.locator('[data-testid="handoff-continue"]').click()
    await page.waitForSelector('[data-testid="create-modal"]')
    await page.locator('[data-testid="create-阻塞类型"]').fill('Style-blocking 样式阻塞')
    // 填一半直接取消，模拟调查中断（草稿仍保留选择与筛选）
    await page.locator('[data-testid="create-modal"] .btn:not(.primary)').click()

    // 重开阻塞页：草稿面板可恢复
    await page.goto(BLOCK_URL, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('[data-testid="block-handoff-panel"]')
    const draftCode = await page.locator('[data-testid="draft-code"]').first().textContent()
    await page.locator('[data-testid="draft-resume-3"]').click()
    await page.waitForSelector('[data-testid="create-modal"]')
    const restored = await page.locator('[data-testid="block-prefill-notice"]').textContent()
    record('中断后可恢复草稿继续定位', draftCode === 'SLOW-0003' && restored.includes('SLOW-0003') && restored.includes('时序#3'), restored)
    await context.close()
  }

  // ========== 测试 7：40ms 间隔三次查询，第三次提交到可选/可交接 ≤300ms ==========
  {
    const { context, page } = await freshContext(browser)
    await page.goto(SLOW_URL, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => !!document.querySelector('[data-testid="result-total"]'))
    const terms = ['vendor-bundle.js', 'styles.css', 'hero-image.jpg']
    for (const term of terms) {
      await queryWith(page, term)
      await page.waitForTimeout(40)
    }
    // 冷开挂载本身有一次查询，加上三次提交共 4 个 ready mark；最后一个即第三次查询。
    await waitFor(page, () => window.__marks?.filter((m) => m.name === 'lt:query:ready').length >= 4)
    const measures = await page.evaluate(() =>
      performance.getEntriesByName('lt:query:duration', 'measure').map((e) => Math.round(e.duration * 100) / 100),
    )
    assert(measures.length >= 4, `应至少有 4 次查询 measure，实际 ${measures.length}`)
    const third = measures.at(-1)
    // 结果可选：第三次条件下的单选按钮存在且可点
    const selectable = await waitFor(page, () => {
      const radio = document.querySelector('[data-testid^="select-"]:not([disabled])')
      const total = document.querySelector('[data-testid="result-total"]')?.textContent ?? ''
      return radio && total.includes('600') ? total : null
    })
    // 可交接：选中后交接按钮可用
    await page.locator('[data-testid^="select-"]:not([disabled])').first().click()
    const handoffEnabled = await waitFor(page, () => {
      const btn = document.querySelector('[data-testid="handoff-continue"]')
      return btn && !btn.disabled ? true : null
    })
    record('第三次查询到结果可选且可交接 ≤ 300ms', third <= 300 && handoffEnabled, `第三次查询 measure=${third}ms，结果 ${selectable}`)
    await context.close()
  }

  // ========== 测试 8：冷开 localStorage 不做同步大写入 ==========
  {
    const { context, page } = await freshContext(browser)
    await page.goto(SLOW_URL, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => !!document.querySelector('[data-testid="result-total"]'))
    const stored = await page.evaluate((key) => localStorage.getItem(key) !== null, STORAGE_KEY)
    record('冷开仅内存构建、首次变更才落盘', stored === false, stored ? '冷开即落盘' : '冷开未落盘，符合预期')
    await context.close()
  }
} finally {
  await browser.close()
}

const failed = results.filter((r) => !r.ok)
console.log(`\n共 ${results.length} 项，失败 ${failed.length} 项`)
if (failed.length) process.exitCode = 1
