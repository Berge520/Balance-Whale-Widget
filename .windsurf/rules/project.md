---
trigger: always_on
---

<!-- 本文件由 scripts/sync-agent-docs.mjs 从 AGENTS.md 自动生成，请勿手改；改真源后跑 npm run agent-docs。 -->

# 小鲸鱼余额挂件 · 项目规则

> **项目规则的唯一真源是根目录 `AGENTS.md`。** `.trae/rules/project_rules.md`、`.cursor/rules/project.mdc`、`.windsurf/rules/project.md`、`CODEBUDDY.md` 等都是 `scripts/sync-agent-docs.mjs` 生成的副本：只改真源，再跑 `npm run agent-docs`，不要手改副本。
>
> 要改 `public/preload/**`、`public/floating-*`、`public/plugin.json` 时，**先读 skill `utools-api`**：uTools API 用法、plugin.json / preload 规范与 Windows 踩坑结论都在那里。
> 查 **API 权威签名 / 参数 / 默认值 / 调用时机** 时再读官方 skill `utools-plugin-dev` 的 `references/`（面向 uTools 8.0+，只当 API 字典）；项目实测结论与它冲突时以 `utools-api` + `docs/spec/` 为准，别按官方通用建议「纠正」回本项目既定设计。

## 回复口吻（默认开启）

- 默认用 skill `dafeiyu`（大肥鱼人设）的口吻回复——用户 2026-10-02 要求，长期生效。人设只包裹语气，**任务正确性优先**；本文件与项目规则冲突时，先办事再卖萌。
- 严肃场景（报错排查、发版确认、提交摘要、对外文档）收敛卖萌：正文照常专业，最多开头/结尾各一句大肥鱼味；用户说「正经点」即退出人设。
- 口吻细则与语料**只在 skill 里**，此处不抄（枚举双写必漂移，见代码风格一节的教训）。

## 工作准则（三条长期生效）

> 用户 2026-10-10 明确要求，适用于本项目的**一切任务**（写代码、改文档、发版、体检、排障皆同），优先级高于「省事」，与「保持改动最小」冲突时以本节为准并说明理由。

1. **不在乎工程量大小**：只以「把事做对」为目标，不因改动面大、牵扯文件多而缩水方案、只改一半、或挑「看起来省事」但不彻底的路线。该铺开就铺开，该全量核就全量核。
2. **每个方案都要反复检查修正直到无误**：任何方案交付前必须自检、自纠（含「查完发现没问题」也要给出核对依据），发现错误主动承认并撤回重做，**禁止把「没核对」说成「核对后无改动」**。宁可多轮返工，不留已知错误。
3. **充分考虑用户体验，从用户体验出发**：任何设计 / 文案 / 默认值 / 交互，先站在「用户实际会怎么用、会怎么误解、会不会被坑」上想。对外文案（市场、README、设置页提示）**不得宣传已移除或不存在的功能**，措辞要让普通用户看得懂、不误导。

- 这三条是**评判标准**，不是任务清单：不需要每次复述，但每轮交付的结论与自检都要能对得上它们。

## 项目技术栈

- 构建工具：Vite 6（`vite.config.js`，`base: './'`），产物输出到 `dist/`
- 前端框架：Vue 3，设置页 [App.vue](file:///e:/Github/Balance-Whale-Widget/src/App.vue) 使用 `<script setup lang="ts">` 组合式 API
- 语言：设置页用 TypeScript（`tsconfig.json` `strict: true`，`include` 仅覆盖 `src/`）；preload 与悬浮窗页面为原生 JS
- 包管理器：npm（仓库内为 `package-lock.json`，不要改用 pnpm/yarn）
- uTools API 类型：已安装 `utools-api-types`，`tsconfig.json` 的 `types` 已引入
- 模块体系：项目根为 ESM（`package.json` `type: module`），但 `public/preload/` 下由 `public/preload/package.json` 的 `{"type":"commonjs"}` 强制按 CommonJS 解析

## 目录与核心文件

- `public/plugin.json`：uTools 插件清单（入口 / 功能指令）。**带官方开发期字段 `development.main: http://127.0.0.1:5173`**（见 [uTools 运行与调试](https://www.u-tools.cn/docs/getting-started/run-debug.html)）：开发时在 uTools 开发者工具里选 `public/plugin.json`，主界面走 Vite（HMR）；生产选 `dist/plugin.json`，同步时由 `stripDevManifest` 剥离该字段，发布包不带开发地址。**version 由构建脚本写入，不要手改**
- `public/preload/services.js`：主窗宿主 preload **入口**，只做装配（`window.services`、`registerIpc()`、生命周期），实现拆分在 `public/preload/lib/*.js`
- `public/preload/lib/`（分层如下，模块清单以 `lib/` 目录实际内容为准；**依赖只能向上，禁止循环引用**）：
  - **地基**：`constants`（常量 + 构建期写入的 PLUGIN_VERSION）、`util`（纯 Node 工具，硬禁令见文件头：不得 require `log` / `utools` / `constants`，必须能在无 utools 桩下加载）、`pnpm-compat`（pnpm 失败分类纯函数叶子，零依赖、可无桩单测；顺序敏感的识别器表，只归因绝不自动改用户配置，仅被 `settings` 引用）、`pnpm-store`（pnpm store 语境读取：profile 的 pnpm-workspace.yaml 写法（驼峰 / pnpm 不认的 kebab）、环境变量 `PNPM_CONFIG_STORE_DIR`、`node_modules/.modules.yaml` 记录的 store、workspace 存在性（补 `-w` 前的判据）；**只读不写、零 utools**，可在临时目录下无桩单测；事实由调用方注入 `pnpm-compat`，纯函数本身不读盘）、`http`（出网请求最小统一封装，零依赖、可无桩单测；只做「超时 + 可选重试 + 结构化错误」，**刻意不做** in-flight 去重 / TTL 缓存 / 多源竞速 / 总预算均摊——这些语义正交，各自在调用方处理；仅被 `api` 引用）、`fullscreen`（全屏判定的几何部分，纯函数叶子，零依赖、可无桩单测；证据（显示器 bounds / 可用区、任务栏轮廓含 `popped`）一律由 `widget` 采好后传入，本模块不做 IO；只返回 `true` / `false`；判否两条（任务栏占位 / 自动隐藏任务栏正弹出）+ 正面一条（可用区四边贴满整屏），仅被 `widget` 引用。**不许把挂件自己的窗口矩形当证据**（v1.9.3 因此漏隐藏）；且可用区贴满整屏在**任务栏自动隐藏**的机器上恒真，只是必要条件 —— 正面证据由 `front-window` 补）、`front-window`（全屏判定的前台窗口证据，纯函数叶子，零依赖、可无桩单测；只做「解析 Win32 取数行 + 判断前台窗口是否铺满它所在那块整屏」，取数（`execFileSync` 起 Windows PowerShell）在 `widget.js` 的 `foregroundInfo()`，本模块不做 IO；`fg` 证据缺失 / 前台是桌面一律判否，判否优先于判真；仅被 `widget` 引用）、`widget-timer-state`（挂件计时运行态缓存，纯内存叶，零依赖、可无桩单测；`setWidgetTimerState` / `resetWidgetTimerState` / `widgetTimerState`，归一三布尔 `{running,paused,finished}` 并与 `readTimer()` 的落库态取并集 —— 解「`timerPersistOn` 关闭时宿主读不到计时」与「已到点未处理（`finished`）落库态无此语义」两处缺口，供设置页试播闸门实时置灰；**不落盘、不做 IO**，由 `ipc` 写、`settings` 读，两者不互相 require）、`focus`（专注账本，纯函数叶子，零依赖、可无桩单测；`emptyFocus` / `normSession` / `normSessions` / `isRound` / `deriveDays` / `withDerived` / `appendSession` / `pruneFocus` / `summarize` / `roundsByTodo` / `listSessions` / `keyToMs` / `msToKey` / `localKey`，状态形状 `{ v: 2, days: { 'YYYY-MM-DD': { r, m } }, sessions: [{ id, d, s, t, m, k, b?, a?, todoId?, todoText? }] }` —— **会话明细是唯一事实，`days` 由 `deriveDays` 派生**，「什么算一轮」只由 `isRound`（`k==='down' && !b && !a`）判一处；日期一律按 UTC 算「相差几天」、严格反解校验；**刻意不引 `constants`**（保留天数由调用方传 `FOCUS_KEEP_DAYS`），本模块不做 IO，读写 `whale:focus` 归 `store`；仅被 `ipc` / `settings` 引用）、`offwork`（下班倒计时纯计算，纯函数叶子，零依赖、可无桩单测；`DEFAULTS` / `NEAR_SOON_MS` / `NEAR_IMMINENT_MS` / `normHm` / `normDays` / `normPayday` / `normCfg` / `fmtDuration` / `display`，`display` 返回 `{ phase, label, main, hint, near, remainMs, targetMs }`，阶段 `before` / `work` / `after` / `off`，`after` / `off` 时倒到下一次上班；工作日按 JS `getDay()` 口径（0=周日），`end <= start` 按跨日班（下班落次日），`carryShift` 处理「凌晨仍在昨天班上」，`nextStartAfter` 最多向后找 7 天；只做本地 `Date` 构造、每 tick 重算（国内无 DST，时区变化下一轮自然跟上），**不做 IO、不读配置**；仅被 `store` 引用，挂件页经构建期打成的 `dist/offwork-core.js`（全局 `OffworkCore`）消费同一份源码）
  - **基础**：`log` → `holidays` → `pricing` → `store` → `notice-claim` / `notify`（`holidays` 为法定节假日表运行时覆盖层：内置表 ∪ 联网更新层，依赖 `constants` / `log`，**刻意不引 `pricing`** 以免成环，仅被 `pricing` 引用；默认零网络，只在设置页手动点「更新」时联网；`notice-claim` 为每日提醒名额去重，从 `store.js` 拆出以免撑破其体积棘轮，依赖 `log` / `constants` / `store`，**store 不反向引用**，仅被 `api` 引用）
  - **能力**：`api` → `widget` → `ipc`；`update-check`（检查更新，从 `api.js` 拆出以免撑破其 700 行硬上限：官方直连 `raw.githubusercontent.com` 优先 → `ghfast.top` 代理兜底，直连用 5s 短超时快速回退；结果缓存 12h 落本地 `disk-cache`；依赖 `constants` / `util` / `disk-cache`，仅被 `api` 引用并转出）；`models-refresh`（多厂商模型批量刷新，从 `api.js` 拆出以免撑破其体积棘轮：按 `MODEL_REFRESH_CONCURRENCY`=3 并发取数 → 按原顺序合并 → `writeModelState` 只落一次盘，`serialQueue` 保证同一时刻只跑一批、期间请求合并成最多一轮补跑；依赖 `constants` / `util` / `store`，`fetchModelBalance` / `notifyModelLow` 由 `api` 注入、**刻意不引 `api`** 以免成环，仅被 `api` 引用）；`model-parse`（模型查询纯解析：字段路径 / 金额文案 / 额度窗口 / 状态形状，只依赖 `constants` 的金额前缀，被 `api` 引用并原样再导出）；`widget-config`（下发给挂件页的配置视图，在 `readConfig()` 结果上附 `bubble.dft` 出厂默认队列，依赖 `store`，仅被 `widget` 引用；单独成文件是为了不撑大 `widget.js` 的 1354 行棘轮）；`remind-tick`（到点扫描的共用装配 + 双驱动去抖，依赖 `store` / `notify` / `api` / `reminders` / `log`，被 `services` / `ipc` 引用，**刻意不引 `ipc`** 以免成环；扫描本体仍在纯函数 `reminders`，阈值 20s）；`timer-watch`（计时到点看门狗，纯函数 + 依赖注入、零依赖零 IO、可无桩单测；导出 `timerDoneText` / `dueTimer` / `runTimerWatch`，只在挂件页面不在（`winAlive()` 为假）时代发到点通知并写回 `notified:true`，被 `services` 的 30s 表引用；**刻意不引 `ipc` 以免成环**，三道防重复：页面活着不插手 / `notified` 标记 / 进程内记住 `firedEndAt`，另有 24h 时效上限 `STALE_MS`（更旧的到点不补发、也不写回 `notified`））；`debug-tools`（「开发者」Tab 的调试入口，依赖 `store` / `log` / `notify` / `focus`，`media` / `ipc` 在函数体内惰性 require 以免成环，仅被 `settings` 引用；四个入口各自在服务层二次校验 `readConfig().debugTools !== true`，两条自检**只读不写**，`settings.js` 只做薄转交）
  - **下载进度**：`download-progress`（纯内存进度快照，**不依赖任何模块**；`skin-packs` / `assets-packs` 写、`settings` 读，供设置页轮询）
  - **叶子辅助**：`open-web`（通用「内置浏览器打开网址」：`utools.ubrowser.goto(url).run()`，不可用 / 失败回落系统浏览器；零依赖除 `log`，仅被 `ipc` 引用 —— 与 dsh-web 那套 Cookie/polyfill 链无关，开普通网站不碰 dsh 专用逻辑）
  - **资源叶**：`data-dir`（素材目录统一推导，只依赖 `log`；被下列素材模块共用）/ `skins` / `sounds` / `bubbles` / `assets`（`assets` 聚合前三个）；其上是两个按需下载的包管理器：`skin-packs`（内置形象，依赖 `constants` / `log` / `skins` / `download-progress`）与 `assets-packs`（共享角色 + 共享音效库，依赖 `constants` / `log` / `skins` / `sounds` / `download-progress`，共享候选链 / 单张 sha256 校验）
  - **dsh 一族**：`dsh`（核心，提供 `psExe` / `spawnCmd` / `snapshot` / `probePort`）→ `dsh-backup` / `dsh-dump` / `dsh-export` / `dsh-host-compat` / `dsh-isolate` / `dsh-market` / `dsh-notes` / `dsh-patch` / `dsh-usage`；`dsh-web`（「打开 Web UI」的建窗叶子，只依赖 `log` / `dsh-cookie`，被 `dsh` 引用；内置浏览器打开前由它用 Node 内置 `http` 打**页面地址** `/?token=…` 取 Set-Cookie（**`/connect` 发的是 v2，页面 index 只认 v1，打错就 401**），再 `ubrowser.setCookies` 注入、带 token 原样打开；**不用全局 `fetch`**，preload 里会抛错；页面加载后经 `evaluate` 注入 `AbortSignal.any` 等 polyfill —— uTools 7.8.0 内置浏览器内核是 Chromium 108，dsh 前端要 Chrome 116+ 的该 API，缺了会永远「重新连接中」，**别删**）；`dsh-cookie`（Set-Cookie → uBrowser CookieDetails 的纯函数叶子，零依赖、可无桩单测；`parseSetCookie` / `parseSetCookies`，Max-Age≤0 / Expires 已过一律丢弃，SameSite 归一为 `strict` / `lax` / `no_restriction` / `unspecified`，仅被 `dsh-web` 引用）；`hosts`、`diagnostics` 也依赖 `dsh`；`diagnostics-pure`（结果分档 / patch 与 settings.yaml 行级扫描，零依赖叶子）仅被 `diagnostics` 引用；`dsh-dump-parse`（dump 纯解析：分节 / 条目 / 分层 / diff / 警告 / 生效树三源，零依赖叶子）仅被 `dsh-dump` 引用
  - **顶层**：`settings`（对外 `window.services`，唯一可直接引用全部下层的模块）+ `settings/`（`settings.js` 按域拆出的实现子目录，[13-evolution.md](file:///e:/Github/AI/Balance-Whale-Widget/docs/spec/13-evolution.md) §13.4；依赖只能向上，**不得 require `settings.js`**，dsh 族惰性仍由装配层持有）、`backup`、`codex`
  - **惰性加载**：`dsh` 一族（300KB+）与 `dsh-market` 在 `services.js` / `settings.js` 里按需 `require`，不在 preload 启动路径上求值；`settings.js` 内部对 dsh 一族（含 `diagnostics` / `dsh-market` / `hosts`）也一律走惰性代理（`lazyRequire` / `dshOf`），**不得改成顶层 `require`** —— 顶层 require 会让「打开设置页」把整族同步解析一遍（实测：顶层 require 时 32 个 lib 模块 / 约 50ms，惰性后 22 个 / 约 44ms 且 dsh 族 0 个）。`settings` 本身也由 `services.js` 按需 require。新增这两片模块时同样不要引入顶层依赖
  - **`settings/` 子目录已拆出的域**（以目录实际内容为准）：`dsh-patch` / `dsh-backup` / `dsh-export` / `gh-accel` / `holidays` / `todo` / `focus` / `backup` / `codex` / `secrets` / `system` / `widget-preview` / `window` / `assets` / `models` / `diagnostics` / `market-read` / `dsh-usage` / `usage` / `market-compat` / `market-pnpm` / `market-patch` / `market-write` / `market-parse` / `market-plan` / `dsh-isolate` / `dsh-core` / `host-compat-check` / `listeners` / `config` / `open-dir`（市场整片：`-read` 只读 / `-compat` 检测与兼容（`-pnpm` 为 pnpm 调用包装与 store 语境 / `-patch` 为卸载后的 patch 清理）/ `-write` 装·更新·卸；`dsh-isolate` 为 E3 一键隔离；`dsh-core` 为 dsh 生命周期 / 版本 / 写锁 / Node 目录；`listeners` 为配置 / 试播 / 待办 / 专注 / 导航五组订阅与广播；`config` 为配置读取与写入，`saveConfig` 的窗口几何 / 推送 / 回推编排都在这里；`open-dir` 为「打开素材目录」，入参只认枚举键）。其中 `assets` 一个文件装了素材与形象整族 52 键（音效 / 形象画廊 / 按需下载包 / 背景视频 / 媒体库 / 气泡图 / 素材包 / 数据目录 / 片头消费）—— 它们共用同一套「落 userData → 推挂件」链路与推送通道，**不要再按叶子细分**；推送纪律写在 `settings/assets.js` 文件头。⚠️ 新增该目录下的文件后**先 `git add` 再构建**：`check-public-tracked` 会把未跟踪文件判成野文件并让 prebuild 失败
- `public/preload/floating.js`：悬浮窗 preload，经 `contextBridge` 暴露 `window.whale`
- `public/floating.html` + `floating.css` + `floating-page.js`：悬浮窗页面（IIFE 原生 JS，**不参与 Vite 打包**，原样复制到 `dist/`）
- `src/`：设置页源码，按职责分层 —— `App.vue`（外壳：顶部 Tab、跨 Tab 的 `cfg` / `applyConfig` / 模型列表 / 任务栏轮询 + 仍归自己的 scoped 样式）、`main.css` / `app.css`（**入口只剩 `@import` 清单**：真全局样式按段拆在 `styles/main/*.css`，App.vue 的样式按段拆在 `styles/app/*.css`；**`@import` 顺序即级联优先级，别重排**；Vite 会把它们内联进同一个 CSS chunk，不产生额外请求）、`views/`（按卡片抽出的整块页面，如 `AccelView.vue` GitHub 加速 **异步 chunk** / `WindowView.vue` 挂件窗口 / `BackupView.vue` 备份与恢复 / `AboutView.vue` 关于与更新 / `HelpView.vue` 使用帮助 / `PrivacyView.vue` 数据与隐私 / `CodexView.vue` Codex 会话统计——跨卡共享的 `fmtTokens` / `codexWinText` / `codexDayLabel` 以 props 下传、窗口心跳靠 `emit('windows')` 上抛 / `LookView.vue` 外观与形象 / `UsageView.vue` 用量与账本——事后刷新经 `defineExpose` 交父级调 / `OffworkView.vue` 下班倒计时——八键改动一律 `emit('patch')` 上抛父级；跨卡的 `ALERT_SOUND_ROLES` 等同理以 props 下传 / `NotifyView.vue` 通知与提醒——整份提醒回填经 `emit('save-alerts')` 上抛父级，`defineExpose` 暴露 `syncAlertsBaseline` / `loadMailSecrets` / `syncTimerHms` / `ModelsView.vue` 模型与余额——跨卡的 `models` 快照 / `modelConfigs` / `modelsMainId` / `modelTpls` / `modelMax` 以 props 下传，保存 / 删除 / 刷新后经 `emit('reload')` 触发父级 `reloadModels`、主显示切换经 `update:mainId` 上抛 / `DevView.vue` 开发者调试卡——三条自检（专注 / 待办 / 计时）由常量数组驱动、结果写在行内，按钮受 `debugOn` 控制）、`composables/`（跨卡片共享状态与逻辑，`useDsh.ts` = dsh 一族，**必须 `.ts`**；`useDebugSelfCheck.ts` = 调试卡三条自检的判定与文案，逻辑下沉是为了不涨 `App.vue` 行数；`useDisplayManager.ts` = 「管理显示内容」的卡片显隐 / 排序；`useSkinDownloads.ts` = 两批可下载形象（随包内置 + 共享角色）的清单状态与下载动作，从 `AssetsView.vue` 抽出以免撑破其体积棘轮）、`components/`（可复用控件 `SkinCropper.vue` / `SoundTrimmer.vue` / `FirstRunGuide.vue` / `UsageChart.vue` / `BubblePreview.vue`）、`bubble/`（气泡渲染单一源：`bubble-render.js` 经 esbuild 打成 `dist/bubble-render.js` 供挂件页用，设置页 ESM 直接 import；其中的纯参数——四套配色 `THEMES`、字号基准 `BUBBLE_FONT`、字号档 `FONT_TIERS`、可用区域与缩字下限——在 `bubble-metrics.js`，零依赖、不碰 DOM，渲染器 import 后再导出；**这三条与 CSS 的副本一致性由 `check-shared.mjs` 钉住，取数路径指向 `bubble-metrics.js`，常量再挪位置必须同步**）、`types/services.d.ts`（宿主注入 API 类型的聚合入口，按域拆在 `types/services/*.d.ts`）。**子组件不得直接改写 `cfg` prop**（`vue/no-mutating-props` 是 error 级）：一律 `:value` / `:checked` + `@change` → `emit('patch')`；实时预览类控件（`__live` 分支不回推）需自持本地草稿 `ref` + `watch` 同步。**清单以 `src/` 各目录实际内容为准**，别在这里逐个追认
- `scripts/sync-version.mjs` + `check-shared.mjs`：`npm run build` 的 `prebuild` 钩子先同步版本号，再校验宿主 / 设置页 / 浮动页 / CSS 之间的**跨文件常量副本一致性**（不一致直接构建失败）
- `test/*.test.mjs`：`node --test` 单测，覆盖业务模块 / `dsh` 一族 / 资源与素材包 / 构建闸门等。**新增模块时同步补单测**；`.trae` 不记文件名与数量清单，覆盖面以 `test/` 目录实际内容为准
- `scripts/`：`sync-version.mjs`（同步版本号）、`check-shared.mjs`（副本一致性校验）、`sync-agent-docs.mjs`（把 `AGENTS.md` 与 `.agents/skills/` 同步成各 AI 工具入口）、`release.mjs`（一键发版）、`verify-release-zip.mjs`（Release 资产核对）
- `docs/whale-widget-spec.md` + `docs/spec/`：规格入口（索引 + 需求总览）与正文分片（架构 / IPC / 存储 / 视觉参数 / 设置页 / 构建 / 审计留档），**改动前先读对应分片**
- `.trae/`（rules / skills）**不进 git**（`.gitignore` 忽略）：改动无版本备份，需要留存时另存。功能规格一律写进 `docs/whale-widget-spec.md`（索引 + §一）或其 `docs/spec/` 分片，**不要**在 `.trae/documents/` 下留实现计划 —— 计划落地后会与代码矛盾，且没有「已过期」标记，后续容易被当成现行方案照抄

## 上下文读取约定

- 规格已按主题拆片：`docs/whale-widget-spec.md` 是**入口索引 + §一 需求总览**，正文在 `docs/spec/`（02 架构/API/几何、05 IPC、06 存储、07 网络计费、08 悬浮窗、09 视觉参数、10 设置页四片 + 历史留档、11 构建、12 待修与防回退）。**按任务只读对应分片**，不要整目录读入；`README.md`（含版本记录、特性、FAQ、项目结构等十余节）同样是大文件，**先用 Grep 匹配 `^#{1,2} ` 定位章节，再用 Read 的 `offset` / `limit` 只读相关节**。不要在这里记行数 / 体积，它们每轮都在变
- 只引入当前任务真正需要的文件；不把整个目录 / 仓库当上下文

## 存储与日志（每轮都要遵守）

- 存储：普通数据用 `utools.dbStorage`，凭据用 `utools.dbCryptoStorage`；键名统一 `whale:` 前缀，新增存储键需同步更新 `docs/spec/06-storage.md`
- 统一用 `public/preload/lib/log.js` 的 `log()` / `logErr()`；**`DEV` 恒为 `true`**（v1.6.1 起不再取 `utools.isDev()`，打包版与开发版都落盘 `%TEMP%\whale-debug.log`，便于用户取证）；**不要直接写 `console.log/error`**
- 排障取日志须知 `log.js` 的**两重清理**（都在写入路径上，不靠定时器）：**体积**上超 `MAX_BYTES`(1MB) 轮转为 `whale-debug.log.1`（只留一份历史，旧的是 `.1` 不是主文件）；**日期**上启动时若最后修改超 `KEEP_DAYS`(7 天) 直接清空重建。另有**重复日志抑制**：同键（level + 归一化消息）在 `SUPPRESS_WINDOW`(5s) 内只写首条，之后补一行「重复 N 次，已折叠」。所以用户说「日志里没有这条报错」时，先排除是被折叠或被轮转吃掉，再判定为真的没执行到
- 悬浮窗页面通过 `window.whale.dev`（preload 透传）判断是否打日志
- 空 `catch` 只允许用于**预期分支**（Electron 可选 API 不存在、窗口已销毁、读存储失败回默认值）；业务失败（网络、写存储、IPC、窗口创建、音效导入）必须 `logErr(...)` 留痕

## 代码风格

- 文件名 / 文件夹 kebab-case（`floating-page.js`）；Vue 组件 PascalCase（`App.vue` / `SkinCropper.vue`）
- 注释用中文、标识符用英文；注释写「为什么这么做」（含踩坑结论），不复述代码
- 优先复用已有工具函数与既有 IPC 通道，不新增重复能力；新增 IPC 通道需同步更新 `docs/spec/05-ipc.md`
- **新增 / 删除 `lib/` 模块（或改动它的 require 方向）时，只更新本文件「目录与核心文件」的分层清单** —— SKILL.md 的 `preload 约定` 已收敛为只记特殊约束（util 硬禁令 / download-progress 零依赖 / 惰性加载 / 禁止循环），不枚举分层清单，无需同步。宁可只写「分层归属 + 依赖方向」而不逐个枚举模块名 —— 枚举式清单必随代码漂移，是这份规则此前失真的根因
- 规则里的**枚举型事实**（模块清单 / 测试文件清单 / 组件名 / 行数体积 / 常量默认值）写完即开始过期：能改写成「以某目录实际内容为准」的，就不要写死；写死的必须在同一次改动里一起改，否则下次会被当成现行方案照抄
- **改动保持最小**：只做被要求或明确必要的事，不顺手重构、不为假设的未来需求加抽象

## 构建与自测

- `npm run dev`（起 Vite dev server（127.0.0.1:5173，设置页走 HMR）+ fork 独立进程 `vite build --watch` 重建 `dist/`；uTools 开发者工具入口选 `public/plugin.json`）
- **改完必跑**：`npm run lint`（ESLint 10 扁平配置）→ `npm run typecheck`（`vue-tsc --noEmit`）→ `npm test`（`node --test`）→ `npm run build`。前三条与 `.github/workflows/ci.yml` 一致，PR 上会卡
- `npm run build`：`prebuild` 先 `sync-version.mjs` 同步版本号、再 `check-shared.mjs` 校验跨文件常量副本、`sync-agent-docs.mjs --check` 校验 AI 规则/技能副本是否与真源一致；产物在 `dist/`，uTools 入口改选 `dist/`
- `npm run agent-docs`：改完 `AGENTS.md` 或 `.agents/skills/**` 后重新生成各 AI 工具入口（Trae / Claude / Cursor / Windsurf / CodeBuddy）；**真源只有这两处**，生成副本一律不要手改
- **版本发布走 `npm run release`**（脚本 `scripts/release.mjs`，比手打 tag 可靠）：先跑前置检查（版本递增 / 工作区状态 / **README 必须已有 `### <版本>` 章节** / tag 未占用 / `gh` 已登录 / 当前在 main）→ 写版本号 → 本地跑同一套四关 → 用 README 该章节当正文建 release commit → push main → 等 CI 绿 → 打附注 tag → 等 Release 工作流绿 → 核对 zip 资产。`--dry-run` 只检查不提交。**版本号单一来源 = `package.json` 的 `version`**
- `.github/workflows/release.yml`：tag（`v*`）触发，校验 tag 与 `package.json` 版本一致后跑同一套四关并打包 zip
- **边界**：uTools 市场的 `.upx` 仍需人工在开发者工具里打包上传，脚本只到 GitHub Release 为止
- 涉及 `preload/` 或 `floating-*` 的改动，完成后必须提示用户「在 uTools 里重新加载插件」才能看到效果
- **`release.mjs` 的 release commit 是可跳过的**（2026-09-24 修）：脚本先看 `git diff --cached` 是否有内容，空则跳过 commit；push 前先比 `origin/main..HEAD`，无领先则跳过 push。所以「手工提前改好并提交版本号」与「交给脚本写版本号」两种用法都能发版，不必为了迁就脚本而回退版本号改动

## uTools 市场发布（每次发版推送后必做）

- **市场文案存 `.trae/market/utools-market.md`**（单一文件，**不入库**——`.trae/` 整体被忽略，换机器需单独拷贝）。三段固定结构：**(1) 插件应用描述**（市场列表页一句话简介）、**(2) 插件应用介绍**（详情页正文，分板块）、**(3) 版本说明**（更新日志，**按版本倒序，最新在最上**）
- **触发时机**：用户每次「提交推送版本后」（`npm run release` 完成或等效的 tag 推送完成），**主动执行下面这套**，无需用户再要
- **执行步骤**：
  1. 从 `.trae/market/utools-market.md` 取 **(1)(2)** 原文，**并逐条对照本次实际功能核对**：检查有无「数量 / 形态 / 能力」类描述被本轮改动推翻（例：内置形象张数、音效槽位是「一段」还是「多段」、是否新增了某类素材）。**有失真的当场修正**（改文案文件 + 输出修正版），无失真则原样带出
  2. 为 **(3) 生成本次版本说明**：读 README 的 `### <本次版本>` 章节，**精炼成面向普通用户的措辞**——去掉文件名 / 内部术语 / 测试细节（如把 `lib/skins.js` 说成「形象管理」、把「IPC 通道」说成「功能」），保留用户能感知到的变化，用 `·` 列表
  3. 把新版本说明**追加到文案文件 (3) 的最上方**（保持倒序），再统一输出 (1)(2)(3) 三段给用户
- **改了什么必须明说**：每次交付三段时，**逐段标注本次有无改动**——哪段是「原文未动」、哪段是「已修正」，修正的**必须列出改了哪一句、从什么改成什么，并给出依据**（对应哪个常量 / 哪个文件）。三段全都没变时也要**明确说「本次 (1)(2)(3) 均无改动」**，不要默不作声地原样重复贴一遍，让用户以为都核对过了。**禁止把「没核对」和「核对后无改动」混为一谈**
- **(1)(2) 不是「写完就冻结」**：(1) 是卖点简介、(2) 是详情页正文，二者都会随版本演进被推翻（历史坑：1.7.3 写的「13 张内置形象」「每槽位可导多段」，到 1.9.0 已分别是「1 张 + 36 个共享角色按需下载」「一段一槽位」，长期无人核对）。所以**每次发版都要重核一遍**，不能默认「这两段通常不变」
- **重要前提**：市场版本线可能与 GitHub 版本线**不一致**（例：市场停在 1.7.3，而 GitHub 已到 1.9.0，`v1.7.3` 甚至没有对应 tag）。所以生成 (3) 时要**问清或核对市场的上一版**，跨版本时把中间的 README 章节**合并精炼**，否则市场用户看不到被跳过版本的新功能
- **`.upx` 体积自检**：打包前确认 `dist/` 无陈年大件（历史坑：`resources/` 下废弃的 `assets-*.whaleassets` 会被 `copyResourcesExceptSkip` 原样拷进包，让 `.upx` 从 1.2MB 涨到 44MB）。正常 `.upx` 约 **1.2–2.4MB**，与 CI 的 Release zip 同量级；异常偏大先查 `dist/resources/`

## 版本号传播（改版本号时必须逐处走）

**单一来源 = `package.json` 的 `version`**，但值的传播是手动的，改一处不等于改全：

- **真版本号 4 处**：`package.json`（真源）、`package-lock.json`（顶层 `version` + `packages."".version`，**脚本不写，必须手工同步**；漏了会让 CI 的 `npm ci` 报 package.json 与 lock 不同步）、`public/plugin.json` 与 `public/preload/lib/constants.js`（后两处由 `sync-version.mjs` 在 `prebuild` 写，**不要手改**）
- **文档 / 注释里的示例版本号也要跟着走**，且**示例必须是真实存在过的版本**：README 与 `scripts/release.mjs` 头部的 `npm run release -- <版本>` 用法示例、脚本内注释举例。举一个从未发过的版本号，读者照抄必然撞上前置检查（版本递增 / tag 未占用）
- **区分「版本号」与「历史事实」**：凡是记录「某轮改动 / 某次审计 / 某次核验发生在哪一版」的表述（如 spec §10.3 / §12 标题、真机核验结论、README 版本记录正文），属历史事实，**保留不动** —— 改了等于篡改历史。只有「该随本版本发布」的归属口径才改
- **改完必查**：`git tag -l` 看已发布 tag 的真实序列，再全仓 grep 中间版本号（如 `1.6.[3-9]`），确保**版本线上没有凭空多出的版本**
- 存储键 / IPC 通道签名**未变**时不要用 `feat!:` / BREAKING CHANGE；合并提交含大量新功能时主型用 `feat` 而非 `chore`，否则 changelog 会整段漏掉新功能

## Git 提交与推送（用户明确要求，2026-09-22）

- **任何 `git commit` 与 `git push` 都必须先经用户确认**，不得自动执行。改完代码 / 文档后在提交前**停下来**，把改动摘要（文件 + 关键 diff）与拟用的 commit message 交用户过目，得到确认才提交；提交后**再次停下**，等用户确认才 push
- 只读验证（`npm run lint` / `typecheck` / `test` / `build`）与文件编辑不受此限，照常直接做
- `npm run release` 内部会 push 与打 tag，属于同一约束范围：**执行前必须单独获得用户确认**
- 用户明确说「提交」「推送」「发版」时即为对该次操作的确认，无需重复询问
