# 加载时序图

登记页面加载时序剖面，记录首次加载至交互就绪的完整资源序列。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 加载序列 | `timeline` | 加载序列 | 页面路径、起始时刻、就绪时刻 |
| DNS解析 | `dns` | DNS解析 | 解析域名、解析耗时、返回地址 |
| TCP连接 | `tcp` | TCP连接 | 目标地址、握手耗时、复用标记 |
| TLS握手 | `ssl` | TLS握手 | 证书域名、协议版本、握手耗时 |
| 首字节时间 | `ttfb` | 首字节时间 | 请求URL、TTFB毫秒、服务响应 |
| 首次绘制 | `fcp` | 首次绘制 | 绘制元素、绘制时刻、屏幕占比 |
| 最大绘制 | `lcp` | 最大绘制 | 元素标签、呈现时刻、加载来源 |
| 首次输入 | `fid` | 首次输入 | 事件类型、输入延迟、处理耗时 |
| 交互就绪 | `tti` | 交互就绪 | 就绪时刻、长任务数、阻塞因素 |
| 慢资源 | `slow` | 慢资源 | 资源路径、加载耗时、阻塞影响 |
| 加载优先级 | `priority` | 加载优先级 | 资源路径、请求优先级、获取次序 |
| 阻塞清单 | `block` | 阻塞清单 | 阻塞资源、阻塞类型、阻塞时长 |
| 渲染阶段 | `render` | 渲染阶段 | 阶段名称、开始时刻、结束时刻 |
| 内存回收 | `gc` | 内存回收 | 回收类型、回收时刻、释放体积 |
| 事件处理 | `event` | 事件处理 | 事件类型、捕获时间、处理耗时 |
| 聚合分析 | `summary` | 聚合分析 | 页面路径、采样次数、中位耗时 |
| 阈值监控 | `threshold` | 阈值监控 | 指标名称、预设阈值、达标判定 |
| 导出报告 | `export` | 导出报告 | 报告格式、覆盖日期、生成时刻 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `load-timeline:entries:v2` 这一项，或调用 `resetModule(模块)`。

## 慢资源冷开与阻塞交接

慢资源（`slow`）按同一测试工作站的一次浏览器采样预置 **2400 条**确定性数据
（`src/data/slow-seed.ts`，批次 `SAMPLE-2400`），每条带稳定的「采样批次 + 采样时序」。

- 列表用虚拟滚动（`src/components/VirtualTable.vue`）只挂载视口附近的行，2400 条也只产生
  恒定数量的 DOM 节点；全量统计放到空闲帧，冷开关键路径不做大数组遍历与同步落盘
  （首次业务写入才持久化）。
- 选择只锚定记录稳定 id（即采样时序），与行的当前位置无关：筛选往返后同 URL 的另一笔请求
  不会顶替已选的 A；A 离开当前筛选范围时按「历史选择优先」给出说明
  （`src/domain/handoff.ts`、`src/components/SlowHandoffPanel.vue`）。
- 交接草稿持久化在 `localStorage` 的 `load-timeline:slow-block-handoff:v1`
  （`src/data/handoff-store.ts`），中断后可在阻塞清单页恢复继续定位。
- 阻塞清单（`block`）的来源采样字段只读、由交接带入；原采样已撤回、删除或无法定位时，
  「确认阻塞」会被 `local-service.ts` 的 hold 规则拦截，不能签出阻塞凭据。

性能埋点（Performance API，可在 DevTools 性能记录里按名称检索）：
`lt:seed-build`、`lt:seed-load`、`lt:query:sync`（单个同步查询任务）、
`lt:query:duration`（查询提交→下一帧可选/可交接就绪，含帧调度）、
`lt:stats`（空闲帧统计）、`lt:cold:ready`。浏览器端验证脚本见仓库同级 `perf-tests/` 目录。
