# 慢资源冷开与交接验证

用浏览器（Playwright + 原生 Chromium）对 `frontend` 做端到端验证，覆盖冷开性能与
慢资源 → 阻塞清单的交接规则。

## 前置

1. 先构建并启动前端（生产构建，贴近冷开真实口径）：

   ```bash
   cd ../frontend
   npm ci
   npm run build
   npm run preview -- --port 4173 --host 127.0.0.1
   ```

2. 本目录复用工作站全局 Playwright，并把它软链进 `node_modules`：

   ```bash
   ln -sfn /usr/local/lib/node_modules/playwright node_modules/playwright
   ln -sfn /usr/local/lib/node_modules/playwright/node_modules/playwright-core node_modules/playwright-core
   ```

   浏览器二进制用环境变量 `CHROME_BIN` 覆盖，默认指向
   `/opt/s11-playwright-browsers/chromium-1194/chrome-linux/chrome`。

## 运行

```bash
npm test          # 13 项主验证（功能 + 性能）
npm run edge      # 种子完整性 / 草稿跨刷新 / 重置等边界
```

## 性能口径

- **冷开列表构建单主线程任务 < 50ms**，两个互为印证的口径：
  - 应用埋点 `lt:query:sync`：查询提交到同步处理结束（筛选+赋值+调度）这一个主线程
    任务的真实时长，不含跨帧空闲；
  - 浏览器 LongTask 观察器：落在列表构建窗口（首个 `lt:query:start` 之后）内的最长任务。
  - 窗口之前出现的 >50ms 长任务是 V8 对 JS 包的一次性解析/求值（框架冷启），在受限容器里
    会偏大，不属于列表构建，仅作环境信息打印。
  - `lt:query:duration`（查询提交 → 下一帧 ready）含帧调度间隙，只作功能就绪跨度展示。
- **第三次查询到可选/可交接 ≤ 300ms**：页面可操作后按约 40ms 间隔提交三次查询，
  取最后一次 `lt:query:duration`，并断言结果单选可用、交接按钮可点。
- 2400 条记录通过虚拟滚动只挂载视口附近的行（实测约 27 个 DOM 行），DOM 节点数恒定；
  全量统计在空闲帧（`lt:stats`）执行，冷开关键路径不做整表遍历、不做同步大写入。

## 功能覆盖

- 同 URL 多笔请求同屏可查；选中 A 后筛选往返，同位置的 B 不顶替 A。
- A 离开当前筛选范围时提示「历史选择优先」，并说明与当前可见范围的优先级。
- 跨页面交接携带原始采样批次/时序/登记编号，阻塞清单与慢资源锚定同一次采样。
- 原采样撤回或无法定位时，阻塞入口拒绝签出凭据，同名请求不能接手。
- 调查中断后可从草稿恢复继续定位。
