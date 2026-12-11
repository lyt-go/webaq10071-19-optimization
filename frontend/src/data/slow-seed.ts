import type { EntryRow } from './types'

// 慢资源冷开预置：同一测试工作站的同一次浏览器采样（批次 SAMPLE-2400）共 2400 条。
// 每条记录带稳定的「采样时序」序号；同一资源路径会在不同时序重复出现，
// 值班人据此区分同 URL 的两笔请求（A/B），而不是按行的当前位置认领。
export const SLOW_SAMPLE_ID = 'SAMPLE-2400'
export const SLOW_SEED_TOTAL = 2400

const RESOURCE_PATHS = [
  '/assets/vendor-bundle.js',
  '/assets/main-app.js',
  '/assets/styles.css',
  '/assets/hero-image.jpg',
  '/assets/font-set.woff2',
  '/assets/icons-sprite.svg',
  'https://cdn.example.com/hero-image.jpg',
  'https://analytics.example.com/sdk.js',
]

const OWNERS = ['王鹏', '李敏', '赵刚', '陈晓']
const VERSIONS = ['v2.3.0', 'v2.3.1', 'v2.4.0', 'v2.4.1']
const IMPACTS = [
  '阻塞首屏渲染，关键渲染路径被推迟',
  '拉长最大内容绘制，主图迟迟不可见',
  '解析器暂停等待资源，文档解析被阻塞',
  '占用网络通道，后续关键请求排队',
  '字体未就绪，文字绘制被整体延后',
  '执行时长挤占主线程，交互输入延迟',
]
const EXTENSIONS = ['.js', '.css', '.jpg', '.woff2', '.svg']

// 已撤回的记录占比很小，用来验证「原采样已撤回就不能签出阻塞凭据」。
function statusFor(seq: number): Pick<EntryRow, 'status' | 'pending' | 'abnormal'> {
  if (seq % 97 === 0) return { status: '已撤回', pending: false, abnormal: true }
  if (seq % 11 === 0) return { status: '待确认', pending: true, abnormal: false }
  if (seq % 23 === 0) return { status: '草稿', pending: true, abnormal: false }
  return { status: '已确认', pending: false, abnormal: seq % 5 === 0 }
}

// 确定性生成：不依赖随机数，任何工作站拿到的 2400 条时序与字段都一致。
export function buildSlowSeed(total: number = SLOW_SEED_TOTAL): EntryRow[] {
  performance.mark?.('lt:seed-build:start')
  const rows: EntryRow[] = []
  for (let i = 0; i < total; i++) {
    const seq = i + 1
    const path = RESOURCE_PATHS[i % RESOURCE_PATHS.length]
    const loadTime = 800 + ((i * 337) % 4600)
    const impact = `${IMPACTS[i % IMPACTS.length]}（采样批次${SLOW_SAMPLE_ID} 时序#${seq}）`
    const state = statusFor(seq)
    rows.push({
      id: seq,
      ...state,
      采样批次: SLOW_SAMPLE_ID,
      采样时序: seq,
      资源路径: path,
      加载耗时: String(loadTime),
      阻塞影响: impact,
      登记编号: `SLOW-${String(seq).padStart(4, '0')}`,
      负责人: OWNERS[i % OWNERS.length],
      生效版本: VERSIONS[i % VERSIONS.length],
      附注: `${EXTENSIONS.find((ext) => path.includes(ext)) ?? '其他'}资源，冷开预置第${seq}笔`,
    })
  }
  performance.measure?.('lt:seed-build', 'lt:seed-build:start')
  return rows
}
