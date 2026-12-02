## 十三、规模化演进计划（项目变大前的提前规划）

> 定位：这不是需求规格，也不是待修问题，而是**结构演进路线图** —— 项目继续长大时，哪些位置会先顶住、按什么顺序改、每步怎么验证。
> 每条都以实测规模为据（行数 / 方法数随时会变，**结论按「有没有超出这条量级」判断，不要拿旧数字当现行事实**）。
> 执行纪律与「构建与自测」一致：每批改动后跑 `npm run lint` → `npm run typecheck` → `npm test` → `npm run build`，体积棘轮（[check-file-size.mjs](file:///e:/Github/AI/Balance-Whale-Widget/scripts/check-file-size.mjs)）与副本校验（[check-shared.mjs](file:///e:/Github/AI/Balance-Whale-Widget/scripts/check-shared.mjs)）必须全绿。

### 13.1 为什么是这几项（判据）

长大后的真实成本不在「代码有多少行」，而在**四处集中点**：所有功能都得往里塞，塞的时候必须同时改 N 个地方，且没有任何闸门能挡住塞错。

| 集中点 | 现状（量级） | 每次加功能被迫改的地方 | 有没有闸门兜底 |
|---|---|---|---|
| `window.services` 契约 | 一个平铺接口，近 200 个方法；类型声明单文件两千余行 | 宿主导出 + 类型声明 + parity 测试 | 有（[ipc-parity.test.mjs](file:///e:/Github/AI/Balance-Whale-Widget/test/ipc-parity.test.mjs)），但只校验「有实现」 |
| 宿主门面 `settings.js` | preload 最大单文件，已顶到体积棘轮基线 | 只能往同一文件里加方法 | 有（棘轮只缩不涨），但会逼人压注释腾行 |
| 设置页状态 | `App.vue` 五千余行、`useDsh.ts` 四千行 | `cfg` / `applyConfig` / 轮询全在父级 | 有（棘轮），同上 |
| 测试与 lib 的耦合 | 单测直接 `require('../public/preload/lib/…')` 一百余处 | 拆 lib 文件就要同步改全部引用 | 无（散落在各测试文件里） |

结论：**先做「契约收敛」与「宿主门面拆层」，这两件现在成本最低、拖得越久越贵；其余按优先级排队。**

### 13.2 优先级与批次

| 批次 | 主题 | 为什么在这个位置 | 风险 | 状态 |
|---|---|---|---|---|
| P0 | 契约先行：`window.services` 收口 | 决定后面所有功能「往哪落笔」；晚做等于多迁一遍 | 低（纯扩面，可逐个域推进） | 已完成（第一批：dsh 域） |
| P1 | 宿主切面：`settings.js` 按域拆层 | 已被棘轮逼到压缩注释，不拆会持续磨损可读性 | 中（门面语义与惰性加载必须保持） | 已完成（`public/preload/lib/settings/` 下 29 个域文件，**以目录实际内容为准**；`settings.js` 已降到 **788 行**，只剩装配与薄转发 —— 剩余结构说明与「何时该再拆」见 §13.4 末） |
| P2 | 设置页去枢纽化：`useDsh.ts` 拆域、`App.vue` 下沉 | 拆分边界已有（源码内 `// ──` 域标记），纯机械 | 中（跨卡状态契约要守住） | 已完成（`useDsh.ts` 拆 7 域；第二刀 `App.vue` 下沉搬出七张 dsh 卡成 `views/Dsh*Card.vue`；第三刀连续四十一批把父级状态 / 动作逐个搬成 `src/composables/*.ts` 与 `src/constants/config-defaults.ts`，`App.vue` **5515 → 1864 行**，其中脚本 1082 / 模板 780；随后转入 views 层，第一刀把 AssetsView 的「整理」面板域搬成 `useSkinOrganizeMenu.ts`、第二刀把素材包整段搬成 `useAssetsPack.ts`、第三刀把可下载音效清单与试听通道搬成 `useSharedSounds.ts`、第四刀同批搬出下载进度 / 卡片折叠 / 素材统计三域、第五刀同批搬出音效槽位挂载 / 拖拽排序 / 形象包提示三域、第六刀转到 AccelView 同批搬出操作日志 / IP 表校验 / 来源优先级三域、第七刀在 UsageView / FocusView 同批搬出账本明细 / 模型占比 / 校准 / 待办提醒 / 删除撤回五域、第八刀转到组件层把 BubbleModPanel 的拖拽排序 / 模块库 / 预览 / 字段编辑四域搬出、第九刀把 DisplayManager 的显隐规则 / 拖拽调序 / 默认展开三域与 BubbleModPanel 展示辅助搬出（DisplayManager 已降到 700 行默认上限以下并从白名单删除）、第十刀搬出 BubbleModPanel 行草稿与 AccelView 状态卡、第十一刀搬出 AssetsView 随机 / 选中动作与素材目录、并把 A/B 侧切换并入展示域、第十二刀把 AccelView 写入编排整段搬成 `useGhAccelActions.ts`、第十三刀把资源页删除二次确认搬成 `useDeleteConfirm.ts`、第十四刀把 NotifyView 的提醒开关 / 音量 / 文案域搬成 `useNotifyAlerts.ts`、第十五刀把 `src/types/services.d.ts`（2606 行）按域拆成 `src/types/services/*.d.ts` + 聚合入口（152 个导出名前后一致）、第十六刀把 `public/preload/lib/diagnostics.js` 的纯函数层拆成 `diagnostics-pure.js`（836 → 673 行，白名单 22 → 21 条）、第十七刀把 `public/preload/lib/dsh-dump.js` 的纯解析层拆成 `dsh-dump-parse.js`（774 → 344 行，白名单 21 → 20 条）、第十八刀把 `public/preload/lib/api.js` 的模型纯解析层拆成 `model-parse.js`（851 → 694 行，白名单 20 → 19 条）、第十九刀把 `public/preload/lib/settings/market-compat.js` 的纯字符串解析拆成 `market-parse.js`（734 → 684 行，白名单 19 → 18 条）、第二十刀把 `public/preload/lib/settings/market-write.js` 的 dryRun 单据组装拆成 `market-plan.js`（735 → 675 行，白名单 18 → 17 条）、第二十一刀把 `src/bubble/bubble-render.js` 的纯参数层（配色 / 字号档 / 可用区域 / 缩字下限）拆成 `src/bubble/bubble-metrics.js`（705 → 679 行，白名单 17 → 16 条）、第二十二刀把两份样式表按块注释段整体拆成 `src/styles/main/*.css`（10 段）与 `src/styles/app/*.css`（11 段），入口只剩 `@import` 清单、产物仍是同一个 CSS chunk（`main.css` 1167 → 15 行 / `app.css` 1665 → 16 行，白名单 16 → 14 条））、第二十三刀把 `AssetsView.vue` 的「形象」卡整卡下沉成 `views/AssetsSkinsCard.vue`（两批可下载格子再抽 `views/RemoteSkinGroup.vue`），展示层归 `composables/useAssetsSkinView.ts`、音效槽位常量归 `composables/useSoundRoleConsts.ts`，格子样式收进全局 `src/styles/app/12-assets-skins.css`（`AssetsView.vue` **1806 → 1044 行**，白名单条目就地降到 1044））、第二十四刀把 `AssetsView.vue` 剩余四张卡全部整卡下沉（`AssetsOverviewCard` / `AssetsBubblesCard` / `AssetsSoundsCard`，音效卡自带 `useSoundSlots` 域），并把卡头 / 分段标题 / 段级折叠这批「子组件拿不到」的类上提到 `src/styles/main/09-card-base.css`（`AssetsView.vue` **1044 → 640 行**，低于默认上限，白名单条目整条删除 14 → 13 条））、第二十五刀把 `AccelView.vue` 的「GitHub 加速日志 + IP 来源追踪」与「获取方式（高级）」两张折叠区整块下沉成 `GhAccelLogFold.vue` / `GhAccelSourcesFold.vue`，执行中按钮态 `.btn-busy` 上提 `src/styles/main/02-buttons.css`（`AccelView.vue` **1092 → 601 行**，白名单条目整条删除 13 → 12 条））、第二十六刀把 `UsageView.vue` 的「自定义单价」与「今日模型占比」两块下沉成 `UsagePriceBox.vue` / `UsageModelShare.vue`，并把字段关键词闸门改为按文件切段（片段组件按 import 归属到唯一卡片）（`UsageView.vue` **869 → 663 行**，白名单条目整条删除 12 → 11 条））、第二十七刀把 `BubbleModPanel.vue` 展开模块的内容 + 样式编辑区整块下沉成 `BubbleModEditor.vue`（`BubbleModPanel.vue` **908 → 553 行**，白名单条目整条删除 11 → 10 条））、第二十八刀把 `FocusView.vue` 的两张待办清单（未完成 / 已完成 + 行内高级设置）整块下沉成 `views/TodoList.vue`，行内改名的聚焦随输入框搬入子组件（`FocusView.vue` **767 → 475 行**，白名单条目整条删除 10 → 9 条））、第二十九刀把 `AccelView.vue` 的「编辑 IP 表」折叠区下沉成 `views/GhAccelIpsFold.vue`（草稿表仍归父级域，输入经 `@edit-row` 上抛）（`AccelView.vue` **601 → 547 行**，白名单条数不变仍 9 条））、第三十刀把 `App.vue` 的生命周期（启动顺序 / 卸载清理）整段下沉成 `composables/useAppLifecycle.ts`（依赖全部注入，不反向引用 App；`App.vue` **1864 → 1821 行**，白名单基线同步下调））、第三十一刀把 `App.vue` 的 `openSystemAnimationSettings`（打开系统「减少动态效果」设置页）并进 `composables/useHelpActions.ts`（同属「把用户送到系统设置」一类；`App.vue` **1821 → 1814 行**，基线同步下调））、第三十二刀把 `App.vue` 的卡片导航（挂件菜单深链 + 跨卡链接）与回窗刷新两个入口下沉成 `composables/useAppNavigation.ts`（订阅仍由 `useAppLifecycle` 挂；`App.vue` **1814 → 1799 行**，基线同步下调）） |
| P3 | 模块纪律：测试统一取模块 + 文档失效标记 | 保底措施，防止前面几步做完又慢慢长回去 | 低 | 已完成（`loadLib` / `libPath` / `withStub` 已建立并完成存量迁移；仅 `log` / `legacy-cache-purge` 因需清 `require.cache` 热重载而按需保留自有 `createRequire`） |
| P4 | 数据与配置版本化（`cfgVersion` + 迁移表） | 配置字段多、无 schema 版本，未来迁移会散落成 if 判断 | 中（涉及存储，需备份与回退口径） | 第一刀已落地（`CFG_VERSION=1` + 空迁移表 + 只写盘不回读；详见 §13.7） |

### 13.3 P0 · 契约先行（`window.services` 分域）

**问题**：接口平铺。新增一个域（比如将来再加一组能力）时，方法名只能靠前缀猜归属，类型声明与 parity 测试也全在一个平面里，无法按域审阅。

**做法**（第一批已完成，后续按域照抄）：

1. 在 `settings.js` 的门面对象上**追加**一个域命名空间键，值为该域已导出方法的引用（不新建实现、不改现有方法体）。
2. **平铺旧名一律保留**，但视作「兼容别名」；新代码只允许调用命名空间路径。
3. [services.d.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/types/services.d.ts) 同步加域视图类型（`ServicesDshView` 之类），方法签名从既有声明里原样复用，不复制第二份参数表。
4. [ipc-parity.test.mjs](file:///e:/Github/AI/Balance-Whale-Widget/test/ipc-parity.test.mjs) 扩两件事：**域视图里的每个方法都必须存在且是函数**；**域视图的来源必须在其对应测试常量里登记**（防止有人把域视图指向一个不存在的名字）。
5. 设置页侧按域渐进迁移调用点：哪个卡片改用命名空间，就在同一次改动里全量改完（不留半截）。

**验收口径**：

- 新域出现在 `window.services.<domain>` 上，且 `services.dsh === services.dsh`（同一引用，幂等）。
- 平铺旧名仍然可调用，旧调用点零改动。
- parity 测试新增两条断言且通过；四道闸门全绿。

**为什么不一次全部迁到命名空间**：一次性改近 200 个方法和几百个调用点是纯风险，收益为零。先建「新代码走命名空间」的规矩，旧调用点在各自卡片重构时顺路迁。

### 13.4 P1 · 宿主切面（`settings.js` 拆层）

**目标**：`settings.js` 退化为**装配层**（导出聚合 + 惰性转发），实现按域沉到 `public/preload/lib/settings/<domain>.js`。

**硬约束**（都是既有踩坑结论，拆的时候不许破）：

- dsh 一族与 `hosts` 的**惰性加载语义不变**：仍由装配层持有 `lazyRequire`，域模块只做实现，不要自己再引 dsh 族顶层。
- **禁止循环引用**：域模块依赖只能向上（constants / util / store / api / widget），不得反向引 `settings`。
- 存储键、IPC 通道签名**一个都不变**，因此不构成本次改动的对外契约变化。
- `ipc-parity.test.mjs` 的「引用 ⊆ 实现」校验必须继续覆盖拆出去的域（它读源码文本，拆文件要同步更新读取路径的聚合方式）。

**步骤**：

1. 在评估后选一域（建议从方法数最多、内部依赖最少的域开始）为准，先建 `lib/settings/<domain>.js`，把方法体**原样搬移**（不重写、不顺手优化）。
2. 装配层改成 `module.exports = Object.assign({}, domainA, domainB, ...)`，或对各域取 Proxy 合并；保证 `Object.keys` / 属性访问语义与拆分前一致。
3. 首屏解析预算不得回退（可用一次 `node -e "require('./public/preload/lib/settings')"` 前后对比耗时与 `require.cache` 里被求值的模块数做核对）。
4. 逐域搬完删掉白名单里该文件的条目；棘轮会自动要求「达标即删条目」。

**风险与回退**：拆分是纯搬移，出问题时按文件级回退（每次只搬一个域、单独一次提交），不做「一次全拆」。

**进展**：

- 第一个域 `dsh-patch.js`（E2 dsh 插件开关）已搬出，`dshPatchPath` 一并导出供装配层的 E3 隔离与市场卸载清理共用（避免复制第二份推导）。装配层改为顶层解构引用，**未改导出键数（205）**、未新增 IPC 通道、未触碰惰性语义。
- 第二个域 `dsh-backup.js`（E1/E4 快照列表与增删改清）已搬出（`settings.js` 4132 → 3955 行）。与第一个域不同，这一域**需要 dsh 族**（`dsh-backup` 属 300KB+ 惰性家族），因此约定为「**依赖在函数体内由装配层注入**」：域模块只 require `log` / `store` / `util`，`dshBackup` 惰性代理由装配层当参数传入，惰性语义不受影响。后续凡需 dsh 族的域，一律照此办理，**域模块内不得出现 `require('../dsh-*')`**。
- 第三个域 `dsh-export.js`（全量导出的预检 / 导出 / 定位）已搬出（`settings.js` 3955 → 3849 行）。沿用注入约定，且这一域**同时需要两个代理**（`dshExport` + `dsh`，后者供预检探测 3080 是否在跑），故按位置参数依次传入；`lastExportTicket` 这个跨方法记忆的一格状态也随域搬走，装配层不再持有。未改导出键数（205）、未新增 IPC 通道。**未拆市场域**：它与安装 / 卸载 / 宿主兼容在同一批函数体内交织，不满足「域内自洽」的判据，留待后续单独评估。
- 第四个域 `gh-accel.js`（GitHub 加速 17 个方法）已搬出（`settings.js` 3849 → 3756 行）。这一域需要 `hosts`（88KB，同样只在打开加速页时才用），照注入约定由装配层按**首参**传入；域内的操作包装 `runGhAccelOp` 一并搬入并改为首参收 `hosts`（它只被本域的 5 个操作调用，Grep 已核）。实测：启动时 `hosts.js` 零求值，首次调用 `ghAccelSources()` 才加载；转发结果与直连 `hosts` 逐字节相同。未改导出键数（205）、未新增 IPC 通道。**未拆诊断 / 转储域**：`dshDump` 同时被市场安装校验引用、`diagnostics.readEnv` 被市场域引用，与市场域同样交织，不满足「域内自洽」判据。
- 第五个域 `holidays.js`（节假日表状态 / 更新 / 清除三键）已搬出（`settings.js` 3756 → 3749 行）。这三个方法只依赖 `holidays`（内置表与覆盖层读写，重量级叶子但**无模块求值期副作用**），域模块顶层 require 即可，无需装配层注入代理 —— 与前四域「需要的依赖要么轻量、要么由装配层注入」的判据一致。装配层的 `holidays` 顶级 require **不能删**：清理磁盘缓存时的「节假日覆盖层」一项（`holidays.clear()`）仍在装配层直接调用。未改导出键数（205）、未新增 IPC 通道。
- 教训：**不要用按固定行号切片的脚本搬代码**（非幂等，重跑会二次删段）。搬一个域就用 `git show HEAD:` 取原文、按内容锚点定位、带边界断言的一次性脚本，且脚本只执行一次。
- 第六个域 `todo.js`（待办清单 12 个写方法，`3749 → 3585` 行）已搬出。与前五域不同，这一域用**工厂注入**：`settings.js` 在模块求值期 `require('./settings/todo')({...})` 传入四样依赖 —— `pushTodo` / `emitChange`（装配层闭包）、`widgetCmd`（`ipc.sendWidgetCmd`）、`ensureWin`（`widget.ensureWidget`）。后两者包成箭头函数才传给工厂，否则工厂调用时会立刻 `require` 能力层，把「设置页求值期不解析 ipc / widget」的惰性纪律破掉。域内的写入口 `todoMutate` 与「最近一次删除」快照 `lastRemovedTodo` 一并搬入（都是域内私有），装配层只留 11 行转发；`todoGet` 仍留在装配层（只读，`readTodo()` 直返）。同步改动：`constants` / `store` / `reminders` 在装配层的无用解构已删（lint 的 `no-unused-vars` 是这条的防线），`test/focus-gate-decouple.test.mjs` 的三条源码断言改读域模块并加一条「装配层只许转发」。导出键数 205 不变。
- 第七个域 `focus.js`（专注统计两个只读方法，`3585 → 3574` 行）已搬出。只依赖 `constants` / `store` / `focus` 三个叶子，域内顶层 require，无需注入。顺手把两个方法里各写一遍的「窗口天数夹取（1–366，缺省 `FOCUS_STATS_DAYS`）」收成域内私有 `normDays` 一处 —— 表达式的求值顺序与原来逐字一致（`Number(days) || 7` 在 `Math.round` 之前），所以 `0 / 'abc' → 7`、`-5 → 1`、`3.7 → 4` 这些边界行为不变（实测核对）。装配层随之删掉 `summarizeFocus` / `listSessions` / `FOCUS_STATS_DAYS` / `readFocus` / `todayKey` 五处解构；`test/focus-window-shared.test.mjs` 的「兜底不写 `|| 7`」断言改读域模块，并加两条「装配层只许转发」。导出键数 205 不变。
- 第八个域 `backup.js`（设置备份导出 / 选择 / 恢复 / 放弃四键，`3574 → 3552` 行）已搬出。这一域里 `backupExport` / `backupPick` / `backupCancel` 都只是 `lib/backup` 的薄转发，真正要搬的是 `backupApply` 的收尾：恢复后要推气泡 / 待办 / 专注统计，恢复设置或窗口位置后还要重建挂件。这些都属装配层闭包与能力层，所以同样用**工厂注入**（十样回调），回调一律包成箭头函数，工厂求值期只存引用、不碰 `widget` / `ipc`。装配层的 `require('./backup')` 随之删除（`no-unused-vars` 是这道防线）。注意局部变量别叫 `backupDomain`——它已被第三个域的 `dsh-backup` 占用，改名 `backupFileDomain`。`codexSummary` / `codexSummaryCached` / `clearCodexCache` **未一并搬出**：`clearCodexCache` 被装配层「按项清除本地数据」直接调用，拆开就得再注入一轮，收益不抵风险。`test/` 与 `ipc.js` 对本域四键零引用（Grep 已核），故无需改测试。导出键数 205 不变，四键转发与直连 `lib/backup` 实测逐字节一致。
- 第九个域 `codex.js`（Codex 会话统计三键，`3552 → 3544` 行）已搬出。只依赖 `codex` 叶子，域内顶层 require，无需注入。上一轮记的「`clearCodexCache` 被装配层交叉调用」**核实后不构成障碍**：装配层只有「按项清除本地数据 · 账本」那一处调用（`o.ledger` 分支），改成调 `codexDomain.clearCodexCache()` 即可，不必注入。`test/codex.test.mjs` 只直接测 `lib/codex.js`、对 `settings.js` 零源码断言（Grep 已核），故无需改测试。导出键数 205 不变；`codexSummaryCached` / `clearCodexCache` 与直连逐字节一致，`codexSummary` 正常 resolve。
- 第十个域 `secrets.js`（凭据与通知自测七键，`3544 → 3478` 行）已搬出：`getSecrets` / `saveSecrets` / `saveMailSecrets` / `sendTestMail` / `testNotify` / `testApiKey` / `testPlatformToken`。依赖 `store` / `api` / `notify` / `secret-view` 四个叶子，域内顶层 require；唯一需要注入的是 `saveSecrets` 收尾的 `resetBalanceCache`（密钥变了必须重拉余额），照**工厂注入**办理，回调包箭头函数。`secret-view` 的 require 随之从装配层移入域模块（装配层再不直接用 `viewSecrets` / `viewMail`），`notify` 整包解构与 `fetchBalanceWith` 也从装配层删除（`writeSecrets` 仍被模型分支使用，**保留**）。`test/` 对本域零源码断言（Grep 已核），`check-shared` 的「getSecrets 不返回明文密钥」那条扫的是 `secret-view.js` 本身，不受影响。导出键数 205 不变；桩环境 15 条断言全 PASS（脱敏视图与直连一致、授权码留空沿用旧值、缺发件人/渠道全关的早退文案、两个 test* 的失败分支均回结构化错误而非抛）。
  - **写桩的两个坑**：① 配置的存储键是 `whale:config`（`K.config`），别凭印象写 `whale:cfg` —— 写错就等于「配置全是默认值」，`testNotify` 会把系统通知当成开着；② Node 桩环境里 `fetch` 返回空体会让 `fetchPlatformUsage` 判成「今日无用量」并回 `empty:true`（合法的成功态），要覆盖**失败**分支必须显式给一个 401 的 fetch。
  - **行数别用 `Measure-Object -Line` 数**：它不统计最后一行，会少 1 行，拿去填棘轮基线会让 `check-file-size` 报「现 3478 > 基线 3400」。以闸门报出的数字为准。
- 第十一个域 `system.js`（系统交互九键，`3478 → 3387` 行）已搬出：`checkUpdate` / `openSystemAnimationSettings` / `openExternal` / `redirectToMarket` / `bootIntroConsume` / `bootIntroHasPlayed` / `copyText` / `getDebugLog` / `openLogFile`。依赖 `api` / `market-link` / `log` 三个叶子，域内顶层 require，无需注入。装配层随之删掉 `os` 与 `api.checkUpdate` 两处解构（`fs` / `path` / `LOG_FILE` 仍被 `openDir` / 素材目录等用法保留）。
  - **唯一阻力是 `shellOpen` 是装配层的局部函数**（没有独立模块可 require）：既不能 `require` 也不能循环引回装配层，故在域内**自带一份私有副本 `shellOpenPath`**（逻辑照抄：空路径先回 `{ok:false,path:''}`，`utools.shellOpenPath` 抛错时 `logErr`），只服务 `openLogFile`。装配层的 `shellOpen` 继续服务 `openDir` / `dshOpenHome`，两处不共用。
  - `let bootIntroPlayed = false` 这个进程内标记随域搬走；装配层原位置只留一段「为什么放宿主而不是 sessionStorage」的注释（结论仍然是「重开设置页不重播、进程重启才重播」，语义未变）。
  - `test/boot-intro.test.mjs` 有六条源码断言指向 `settings.js`（标记声明 + 三处方法名 + 两条 `ms-settings:`），已改读域模块，并补两条「装配层只许转发」+ 一条「标记只许留在域模块」。
  - `check-shared.mjs` 的 `openDirTakesKeyOnly` 仍扫 `settings.js`（`openDir` 没搬），不受影响。导出键数 205 不变；桩环境 16 条断言全 PASS（键数、白名单拦 `file:`、片头消费式只一次、`getDebugLog` 读主文件、`openLogFile` 路径、`openSystemAnimationSettings` 回 `ms-settings:` uri）。
- 第十二个域 `widget-preview.js`（快捷键与挂件试播八键，`3387 → 3347` 行）已搬出：`redirectHotKeySetting` / `getCmdHotKey` / `isWidgetVisible` / `getWidgetTimerState` / `bubblePreview` / `ringPreview` / `themePreview` / `cmdPreview`。依赖 `store` / `widget` / `widget-timer-state` 三个叶子，域内顶层 require，无需注入。装配层随之删掉 `readTimer` / `normBubble` / `widgetTimerState` / `getWindow` 四处解构（`winAlive` 仍被别处用，**保留**）。
  - **与前十一域唯一的差别是 `this`**：域内 `bubblePreview` 调 `this.isWidgetVisible()`、`ringPreview` / `themePreview` 调 `this.cmdPreview()`。为此装配层转发写成 `xxx(...a) { return widgetPreviewDomain.xxx.call(this, ...a) }`，`this` 指向合并后的门面。桩环境已核：替换门面上的 `isWidgetVisible` 后，`bubblePreview` 走的是**门面那份**（调用计数 1），不是域内私有副本；改成 `domain.fn(...a)` 的普通转发会让 `this` 变 `undefined`、试播直接抛错。
  - `test/offwork-render.test.mjs` 有两条源码断言指向 `settings.js`（`ringPreview` / `themePreview` 的实现文本），已改读域模块，并补两条「装配层只许转发且必须 `.call(this)`」。
  - 选它的依据：Grep 已核 `ipc.js`、`test/`、`scripts/` 对八键**零引用**，不与窗口域 / 待办域交织，满足「域内自洽」判据。导出键数 205 不变；桩环境 17 条断言全 PASS。
- 第十三个域 `window.js`（宿主信息与窗口控制八键，`3347 → 3327` 行）已搬出：`getTaskbarState` / `getVersion` / `isDev` / `ensureWidget` / `showWidget` / `resetWidgetPosition` / `getWidgetError` / `hideWidget`。依赖 `constants` / `store` / `widget` 三个叶子，域内顶层 require，无需注入；转发用普通 `(...a) => domain.fn(...a)`（域内不引用 `this`，无 `this` 绑定问题）。
  - 装配层随之删掉 `PLUGIN_VERSION`（`constants` 解构）、`defaultAnchor` / `writeAnchor`（`store` 解构）、`taskbarState` / `getWidgetError`（`widget` 解构）五处无用引用；`repositionFromAnchor` / `ensureWidget` / `destroyWidget` / `winAlive` 仍被别处用，**保留**。
  - `test/debug-tools.test.mjs` 有一条源码断言指向 `settings.js` 的 `isDev()` 实现，已改读域模块，并补一条「装配层只许转发」。
  - 选它的依据：Grep 已核 `scripts/` 与 `test/` 对八键除 `isDev` 外零引用、`ipc.js` 零引用；`getTaskbarState` 首屏必调，故域内必须继续吞异常回默认值（抛出去会白屏整个设置页）。导出键数 205 不变；桩环境 11 条断言全 PASS（键数 / 八键齐 / `isDev` 真值 / `getTaskbarState` 与 `getWidgetError` 与直连域模块同值 / 隐藏与三窗口键在无窗口时不抛）。
- 第十四个域 `assets.js`（素材与形象 52 键，`3327 → 3077` 行）已搬出：音效六键、形象画廊十六键、按需下载包九键（内置包 / 共享角色 / 共享音效 / 下载进度 / 共享槽位角色）、数据目录、背景视频四键、媒体库六键、气泡图四键、素材包四键、片头消费两键。依赖 `assets` / `sounds` / `skins` / `skin-packs` / `assets-packs` / `bg-video` / `media` / `bubbles` / `download-progress` 九个素材叶子 + `store` / `widget` / `log`，域内顶层 require，无需注入；转发用普通 `(...a) => domain.fn(...a)`（域内不引用 `this`）。
  - **为什么这五十多个键合成一个域、不再按「音效 / 形象 / 气泡」细分**：它们是同一条「导入 → 落 `userData` → 推给挂件」的链路，共用 `dataDirs()` 的目录视图与同一次 `whale:skin` + `whale:shared-skins` 双推（形象本体与随机图池必须同时刷新），`assetsApply` 更是一次写三类。按叶子拆会把「哪条变动推哪条通道」拆散到三个文件，改一处推送就得跨文件核对，正是最容易漏推的形态。推送纪律改写在 `assets.js` 文件头，一处成文。
  - 装配层随之删掉 `assets` / `skin-packs` / `assets-packs` / `bg-video` / `download-progress` 五个顶层 require（全模块再无引用），`sounds` / `skins` / `media` / `bubbles` 仍被其它域的方法调，**保留**。
  - `test/boot-intro.test.mjs` 原断言读取 `settings/system.js` 里的 `bootIntroPlayed`，而片头消费两键实际一直住在本域（`bootIntroConsume` / `bootIntroHasPlayed`），随之改读域模块 + 补「装配层只许转发」两条。**这是一条既存断言指错文件**，不是本次搬移引入。
  - **顺手修掉一处双份实现**：`settings/system.js` 里还留着自己那份 `bootIntroConsume` / `bootIntroHasPlayed` 与独立标记，与装配层同名，装配层后写的键覆盖先写的 —— 也就是说 system 那份从来没被调用过。已删，片头消费只留 `assets.js` 一处（`system.js` 头注释的方法清单与约定条目同步收敛）。
  - 选它的依据：Grep 已核 `ipc.js` 对五十二键零引用；`scripts/check-shared.mjs` 的形象导入票号闸门与 `test/media-ui.test.mjs` / `test/media.test.mjs` 均只要求「装配层有这几个键」，转发后照旧满足。导出键数 205 不变；桩环境 11 条断言全 PASS（键数 / 52 键齐 / `dataDirs` / `bgVideoStatus` / `downloadProgress` / `getSounds` / `listSkins` / `listBubbles` 与直连域模块同值 / 片头消费式只一次 / `assetsCancel` 转发同值）。
- 第十五个域 `models.js`（多厂商模型八键，`3077 → 2998` 行）已搬出：`getModels` / `getModelTemplates` / `getModelsConfig` / `saveModel` / `removeModel` / `setMainModel` / `testModel` / `refreshModels`。依赖 `constants`（模板表 / 上限 / 内置主模型）/ `store`（`normModel` / `sanitizeKey` / `dropModelState` 等）/ `api`（`fetchModelBalance` / `refreshModels` / `getModelsPayload`）三个叶子，域内顶层 require；唯一需要注入的是推送 `whale:models` 通道的 `pushModels`（装配层闭包），照**工厂注入**办理。
  - **为什么它现在才拆得动**：此前判定「与 `saveConfig` 交织最多」而搁置。本轮逐点核清后确认真正的交叉只有一处 —— `saveConfig` 会重置余额缓存，但那是它自己的收尾；模型八键**不反向调用 `saveConfig`**，只走 `patchConfig`（精确改 `models` / `mainModelId`）。`saveConfig` 里对模型的处理是「配置归一」，不属本域，故留在装配层。
  - 装配层随之删掉 `MODEL_TEMPLATES` / `MODEL_MAX` / `DEFAULT_MAIN_MODEL`（`constants` 解构）、`normModelId` / `normModel` / `sanitizeKey` / `dropModelState` / `writeSecrets`（`store` 解构）、`fetchModelBalance` / `refreshModels`（`api` 解构）共十处无用引用；`readSecrets` / `getModelsPayload` 仍被装配层别处用（首屏引导判断、`pushModels`），**保留**。
  - **`pushModels` 的求值顺序要留意**：装配层在模块顶部的工厂调用里传的是函数声明 `pushModels`，靠函数声明提升才不报 TDZ —— 若哪天把它改成 `const pushModels = () => …`，这一行必须挪到其定义之后，否则整份 preload 在 require 期就抛。已在 `settings.js` 该函数上方留注说明。
  - 选它的依据：Grep 已核 `ipc.js` 对八键零引用，`test/models-usage.test.mjs` / `test/models-refresh.test.mjs` / `test/lite-mode.test.mjs` 均不读 `settings.js` 源码（只直接测 `lib/api` 与 `lib/models-refresh`），无需改测试。导出键数 205 不变；桩环境 22 条断言全 PASS（键数 / 八键齐 / 三个只读方法与直连同值 / 新增-切主显示-删除全链路 / 无效 id 与不存在的模型回结构化错误 / `refreshModels` 回 `{ok,errors[]}`）。
- 第十六个域 `diagnostics.js`（dsh 只读诊断与配置转储四键，`2998 → 2872` 行）已搬出：`diagnoseDsh` / `clearDshDiagnoseCache` / `dumpDshConfig` / `clearDshDumpCache`。依赖 `diagnostics` / `dsh-dump`（都属 dsh 一族，300KB+，`dsh-dump` 还会连带把 `dsh` 核心拖进来），按 §13.4 约定**由装配层当位置参数注入惰性代理**；`constants` / `log` 两个叶子域内顶层 require。工厂形态：`require('./settings/diagnostics')({ diagnostics, dshDump })`。
  - **此前两次判定「不自洽」的理由已失效**：那时 `dshDump` 还被市场安装校验（`dumpEffective` / `parseDump` / `verifyActivation`）引用、`diagnostics.readEnv` 还被市场域引用。本轮 Grep 复核：这两处交叉都在**装配层自己的市场函数体**里，不与本域四键共用状态，故不构成判据上的障碍 —— 与第九个域 `codex.js` 的 `clearCodexCache` 同理。`dshDump` / `diagnostics` 两个惰性代理**继续留在装配层**（市场域与「按项清除本地数据」仍在用），本域只是又多拿了同一对引用。
  - **两个 Promise 入口的 settle 纪律随方法体整体搬走**：15s（诊断）/ 20s（转储，内部两次 spawn 最坏 8s + 8s）兜底闸门写在域模块里，一字未改；说明写在 `diagnostics.js` 文件头注释，避免下一轮在装配层找不到「为什么必须有这道闸门」。
  - **`{ ok: true }` 这层壳留在装配层**：`clearDshDiagnoseCache` / `clearDshDumpCache` 的返回对象是实现函数没有的（设置页据此提示「已清除」），故转发时写成 `domain.clearXxx(); return { ok: true }`，不用 `(...a) => ...` 的直通形式。丢了这层壳设置页会拿到 `undefined`。
  - 装配层随之删掉 `DSH_PORT_DEFAULT` 解构（`constants` 只剩 `K`）；`logErr` 仍被大量别处使用，**保留**。
  - 选它的依据：Grep 已核 `ipc.js` 对四键零引用（`ipc-parity.test.mjs` 读的是装配层导出的键，转发后照旧满足）；`test/diagnostics.test.mjs` 只直接测 `lib/diagnostics.js`、对装配层零源码断言，无需改测试。导出键数 205 不变；桩环境 19 条断言全 PASS（键数 / 四键齐 / 两个 clear 真的清掉各自模块的缓存且回 `{ok:true}` / 两个 Promise 入口 settle 且结构完整 / 第二遍命中 `cached:true` / `force:true` 绕过缓存）。

- 第十七个域 `market-read.js`（dsh 插件市场只读三件套 + 目录离线缓存，`2872 → 2763` 行）已搬出：门面三键 `dshMarketCatalog` / `dshMarketStatus` / `dshMarketPing`，外加三项**域内导出** `readMarketCache` / `writeMarketCache` / `clearMarketCache` —— 装配层的「按项清除本地数据」直接调 `clearMarketCache`，另两项只在域内用（装配层不持有，避免出现三份「谁在用」的疑问）。
  - **只搬「读」，装 / 卸 / 更新一个没动**：`dshMarketInstall` / `Uninstall` / `Update` 与快照、宿主兼容、patch 清理交织，仍留在装配层，属另一个将来可拆的域。本域的名字就叫 `market-read` 而不是 `market`，就是为了不让后人误以为市场整个搬完了。
  - 依赖 `dsh-market`（纯函数叶子）/ `disk-cache` / `store` / `settings/dsh-patch` 域内顶层 require；`dsh` 核心（300KB+，`marketStatus` 要用 `installedDeps` / `profilePkgFile`）照 §13.4 约定**由装配层按位置参数注入惰性代理**。
  - **唯一的跨域调用点**：装配层 `dshMarketInstall` 的「只禁用」分支原来直接调本域私有函数 `marketStatus`，已改为 `marketReadDomain.marketStatus(...)`（lint 的 `no-undef` 抓到的，不是靠眼看）。
  - 装配层随之删掉 `PING_TIMEOUT_MS` 常量（只服务 `marketPing`）；`diskCache` / `readConfig` / `errMsg` / `log` / `logErr` 仍被别处使用，**保留**。
  - 选它的依据：Grep 已核 `ipc.js` 对三键零引用（`ipc-parity.test.mjs` 读的是门面导出的键，转发后照旧满足）；`test/dsh-market.test.mjs` 只直接测 `lib/dsh-market.js`，对装配层零源码断言。导出键数 205 不变；桩环境 25 条断言全 PASS（键数 / 三键齐 / `dshMarketStatus` 与直连域模块**逐字节一致** / 缺省 profile 归一 `web` / `dshMarketRegistries` 返回副本 / 测速失败项排最后且不整次崩溃 / 目录抓取失败时**降级回离线副本**且带 `from:cache` + `stale` + `staleReason` / 降级结果**不污染**离线缓存 / `clearMarketCache` 真清掉缓存）。

- 第十八个域 `dsh-usage.js`（dsh 本地用量统计两键，`2763 → 2768` 行 —— **行数反而略增**，原因见下）已搬出：门面两键 `dshUsageSummary` / `clearDshUsageCache`，方法体只是薄转发，聚合与缓存（5s memo + 磁盘缓存）本来就全在 `lib/dsh-usage.js` 里。`dsh-usage` 属 dsh 一族，照 §13.4 约定**由装配层注入惰性代理**，域内不 require 家族。
  - **为什么行数没降**：这一域的实现只有两行，搬出去换来的固定成本（文件头注释 + 工厂骨架 + 装配层注册注释）比省下的多。真正的收益是**形状一致**（所有域都走工厂注入，后人不必逐个记「这个域是顶层 require 还是注入」）。若后续为压行数，可把本域与将来同类「纯转发」域合回装配层 —— 但那样又会破坏一致性，故本轮选择保留。
  - 「按项清除本地数据」（`clearAllData`）仍**直接用 `dshUsage.clearDshUsageCache()`** 清，不经本域：那条路径是「清用户数据」的编排，不属于「用量统计」这一域的职责。
  - 桩环境 16 条断言全 PASS（键数 205 / 两键齐 / `dshUsageSummary` 门面转发与直连叶子**逐字节一致** / `clearDshUsageCache` 回 `undefined`（拆分前契约）/ 清缓存后重算结果不变 / 装配层求值期 **`dsh` 核心与 `hosts` 零加载** / `settings/dsh-usage.js` 随装配层加载 / `dsh-usage` 叶子在求值期不加载 / `dshMarketStatus` 在改了 `dsh-patch` 注入后仍正常）。

- **顺带修正一个旧问题（`dsh-patch.js` 改注入）**：第一个域 `dsh-patch.js` 当初在文件顶层 `require('../dsh-patch')` 与 `require('../dsh-backup')`，而它自己的文件头写着「不拖动惰性家族」—— 自相矛盾。实测代价：设置页求值期多吃 ~60KB 叶子（`dsh-patch` 33KB + `dsh-backup` 30KB），**没有**把 155KB 的 `dsh` 核心拖进来，所以此前一直没被体积闸门抓到。现在改成工厂注入 `require('./settings/dsh-patch')({ dshPatch, dshBackup })`，方法体一字未改；桩环境复核「`dsh-backup` 是否随求值加载 = **false**」，与承诺一致。
  - 连带改动：`market-read.js` 原来顶层 `require('./dsh-patch')` 取 `listDshPatchItems`，工厂化后改为由装配层把 `listDshPatchItems` **作为 `dshPatch` 参数注入**（域模块不直接 require 同层的工厂模块）。
  - 门面键名核实：插件开关的两个门面键是 `dshPatchList` / `dshPatchToggle`（不是 `dshPatchItems` 之类），改注入后 `dshPatchList` 与直连域工厂**逐字节一致**，`toggleDshPatchItem`（域内）的 `dryRun` 早返回也照旧只算不写。
  - ⚠️ **门面 `dshPatchToggle` 不认调用方传的 `dryRun`**：它内部先跑一次 dryRun 探测，`probe.changed` 为真就建快照并**真写**（`probe.changed` 为假才回 `{changed:false}`）。要「只算不写」请直接调 `toggleDshPatchItem`（域模块），或走 `dshIsolateApply` 的 dryRun。**别拿真实 profile 做试验**：本轮就因此把一条 `- id: __no_such__ / disabled: true` 写进了 `~/.dsh/profiles/web/cordis.patch.yml`，随后精确还原该条目并删掉对应快照（已核对文件尾部与原状一致、快照目录已消失、余 19 份）。

- 第十九个域 `usage.js`（用量账本的读取 / 导出 / 导入五键，`2768 → 2620` 行）已搬出：`usageDays` / `usageDetail` / `parseUsageCsv` 三个顶层函数 + 门面 `exportUsageCsv` / `importUsageCsv` 的原实现。门面键名**一个没改**（`getUsageHistory` 仍叫这个，只是内部转 `usageDomain.usageDays`；`getUsageDetail` 同理）。依赖 `store`（`readLedger` / `mergeLedgerHistory` / `historyKeepDays` / `clampNum`）/ `log` / `util`（`writeFileAtomicSync`）三个叶子，域内顶层 require，无需注入；`utools` 走全局（preload 里本来就是这样）。
  - **刻意不搬的两键**：`getTodayModels` 要 `fetchPlatformUsage`（api 能力层）与「今天在挂件上的模型」的跨域编排，不是账本读写；`clearAllData` 清的是全部存储项（凭据 / 素材 / 待办…），账本只是其中一项，属装配层编排。两者仍在装配层。
  - 装配层随之删掉 `clampNum` / `readLedger` / `historyKeepDays` / `mergeLedgerHistory` 四处解构（`no-unused-vars` 是这条的防线）；`writeFileAtomicSync` / `errMsg` 仍被别处使用，保留。
  - 桩环境 26 条断言全 PASS（键数 205 / 三个内部函数不再挂在门面上 / 四个门面键都在 / `getUsageHistory`·`getUsageDetail` 与直连域**逐字节一致** / 天数边界 `0 / -5 / 'abc' / 100000 / 3.7` 与域一致 / `usageDays` 返回形状未变（`cumUsed` / `todayAdjust` / `lastAdjustWhy` / `lastAdjustAt` 都在）/ CSV 解析 2 有效 2 非法且 `2026/9/11 → 2026-09-11` / 导出与导入的取消分支 / 求值期 **`dsh` 核心、`hosts`、`dsh-dump` 零加载**）。
  - **核对记录（别被 `require.cache` 骗）**：探针发现求值期 cache 里会出现 `dsh-usage` / `dsh-patch` / `dsh-backup` / `dsh-export` / `dsh-market`。逐个查栈确认它们来自**装配层建惰性代理时的 `require` 调用**（`settings.js` 114 / 129 / 330 / 332 行）与 `market-read.js:21` 的顶层 require，叶子模块体被解析但**不会**再向下 dispatch `dsh.js`。所以惰性红线的判据只能是「`dsh.js`(155KB) / `hosts.js`(88KB) / `dsh-dump.js`（会拖核心）有没有进 cache」，不是「名字以 dsh 开头的有没有进 cache」。

- 第二十域 `market-compat.js`（dsh 插件市场的检测 / 兼容 / 纯判定一片，`2620 → 1976` 行）已搬出：门面转发的七项 `marketCheckUpdates` / `marketRegistryLatest` / `hostDshVersion` / `downgradedBy` / `mismatchResolved` / `tailLines` / `parseAllowBuilds`，外加**只在装配层装 / 卸 / 更新里调用、不挂门面**的内部函数（`profileBundles` / `pluginEvidence` / `isUpdatablePlugin` / `notAPluginResult` / `blockedByPolicy` / `marketPkgNameOf` / `cfgRegistry` / `hostCompatView` / `hostBlockedResult` / `snapNote` / `realizedOf` / `activationOf` / `hasPnpmWorkspace` / `runPnpmWithCompat` / `compatText` / `enforceHostCompat` / `shortName` / `patchRowsOf` / `cleanupPatchRows` / `realDepKey`，共 27 个）。依赖 `dsh-market` / `pnpm-compat` / `store` / `log` / `util` 叶子（域内顶层 require），**工厂注入**五样 dsh 一族惰性代理（`dsh` / `dshBackup` / `dshDump` / `diagnostics` / `dshHostCompat`）+ 上一个工厂域的四个函数（`listDshPatchItems` / `dshPatchPath` / `parsePatch` / `removePatchItem`），域模块不 require 同层工厂模块。
  - **本域不是零副作用**（写在这里免得后人误判）：`runPnpmWithCompat` 是 pnpm 调用的统一包装（兼容探测 + 失败分类 + 有界重试），会在调用方给定的时机起子进程；`cleanupPatchRows` 会写 dsh 的 patch 文件。它们只被装配层的写路径调用，域内自身不建快照、不拼安装参数。
  - 留在装配层的：`marketInstall` / `installWrite` / `marketUpdate` / `updateAfterCompat` / `marketUninstall` —— 这五条写路径与快照、回滚、patch 清理交织，等下一域整片切。
  - → 这五条已在下一域 `market-write.js` 整片切出（见下条）。
  - 桩环境断言全 PASS：门面键数 **205** 不变、七个转发键在位、二十个内部函数**一个都没漏到门面上**、求值期 `dsh.js` / `hosts.js` / `dsh-dump.js` **零加载**。
  - 棘轮 `public/preload/lib/settings.js` 由 `2620` 下调至 `1976`，并给 `public/preload/lib/settings/market-compat.js` 登记 `731`（新文件同样受体积棘轮管）。

- 第二十一域 `market-write.js`（dsh 插件市场的**写路径**：装 / 更新 / 卸，`1976 → 1288` 行）已搬出：门面三键 `marketInstall` / `marketUpdate` / `marketUninstall`，外加**不挂门面**的真写段 `installWrite(o, ctx)`（两参数签名）/ `updateAfterCompat(o, ctx)`（被前两者的 `enforceHostCompat().then` 调用）。三段式写法（dryRun 预览 → 写前建 profile 快照 → 跑 pnpm → 回读核验 package.json / node_modules / 激活状态）随两条写路径整体搬入，与 `market-read`（只读）/ `market-compat`（检测与兼容）合成市场整片。
  - 装配层注入 21 样：`dsh` / `dshBackup` 两个 dsh 一族惰性代理；`toggleDshPatchItem`（`dsh-patch` 工厂域）；`marketStatus`（`market-read` 域，包成 `(...a) => marketReadDomain.marketStatus(...a)` —— 域内原本写的是 `marketReadDomain.marketStatus(...)`，搬出后必须改成注入名，否则 `no-undef`）；其余 20 样来自 `market-compat` 的既有导出（`enforceHostCompat` / `hostBlockedResult` / `hostCompatView` / `snapNote` / `realizedOf` / `activationOf` / `runPnpmWithCompat` / `compatText` / `tailLines` / `parseAllowBuilds` / `blockedByPolicy` / `downgradedBy` / `mismatchResolved` / `shortName` / `patchRowsOf` / `cleanupPatchRows` / `realDepKey` / `pluginEvidence` / `isUpdatablePlugin` / `notAPluginResult`）。域模块自身只顶层 require `log` 与 `dsh-market`，**不 require 同层工厂**。
  - 装 / 卸 / 更新三条写路径的对外契约一个字没动：门面键名、参数形状（含 `installWrite` 的两参数签名与 `ctx` 字段）、返回体、日志标签全部原样；存储键与 IPC 通道零变化。
  - 桩环境断言全 PASS：门面键数 **205** 不变、`dshMarketInstall` / `dshMarketUpdate` / `dshMarketUninstall` / `dshMarketStatus` 四键均为 function、`installWrite` / `updateAfterCompat` **没有漏到门面上**、求值期 `dsh.js` / `hosts.js` / `dsh-dump.js` **零加载**。
  - 棘轮 `public/preload/lib/settings.js` 由 `1976` 下调至 `1288`，并给 `public/preload/lib/settings/market-write.js` 登记 `735`（新文件同样受体积棘轮管）。
  - **核对记录**：settings.js 层已无 `marketInstall` / `installWrite` / `marketUpdate` / `updateAfterCompat` / `marketUninstall` 的 `function` 定义，只剩装配块的三行解构；`marketReadDomain.marketStatus` 在域内已改为注入名 `marketStatus`（lint 报一条 `no-undef` 时当场修正，修正后 lint 零告警）。

- 第二十二域 `dsh-isolate.js`（E3 一键隔离：列候选 + 批量禁用，`1288 → 1096` 行）已搬出：门面两键 `dshIsolateCandidates` / `dshIsolateApply`，实现 `listDshIsolateCandidates`（Promise，dump 组装树 + 20s 兜底闸门，dump 失败按降级只出 patch 条目）与 `isolateDshPlugins`（`dryRun` 只算不写；写后按同 id 多段的**生效值**逐条回读校验）。
  - 装配层注入 6 样：`dshPatchPath` / `parsePatch` / `applyBatchDisable`（`dsh-patch` 工厂域）、`effectiveDisabled`（装配层本地辅助，同 id 后段覆盖前段）、`dshIsolate` / `dshDump`（dsh 一族惰性代理）。域模块顶层只 require `fs` / `path` / `log` / `util`，**不 require dsh 族、不 require 同层工厂**；域内无 `this` 用法，装配层普通转发。
  - **写前建快照仍留在装配层门面**：`dshIsolateApply` 要先串 `dshBackup.createSnapshot` 再调域内 `isolateDshPlugins`（桩环境已证快照确实先落盘，返回体带 `backedUp:true` + `snapshot`）。
  - 桩环境 15 条断言全 PASS：门面键数 **205** 不变、两键均 function、`listDshIsolateCandidates` / `isolateDshPlugins` **没有漏到门面上**、求值期 `dsh.js` / `hosts.js` / `dsh-dump.js` **零加载**；空勾选直接回「没有勾选任何插件」、`dryRun` 不落盘、真写后 patch 内容为 `- id: X` + `disabled: true`、候选清单含刚写入的条目。
  - 棘轮 `public/preload/lib/settings.js` 由 `1288` 下调至 `1096`；新文件 `dsh-isolate.js` **不登记**——它低于 `check-file-size` 的检查门槛（与既往新域同款处理）。
  - **核对记录**：搬出后装配层删掉 `fs` 与 `log` 两处解构（`no-unused-vars` 为防线，删后 lint 零告警）；`readTextSafe` / `writeFileAtomicSync` 随域走，装配层 `util` 只剩 `errMsg`。切片脚本首版锚点错位（末行 `needsRestart` 判断差一行、`src[endIdx]` 取到空行后误以 `fs` 当片段起点），已用 `git checkout` 还原 settings.js 后按「首行注释 / 末行 `}` / 次行快照段注释 / 段内顶层 `function` 恰 2 个」四条断言重跑。

- 第二十三域 `dsh-core.js`（dsh 核心生命周期 / 版本 / 写锁 / Node 目录，十六键，`1096 → 1050` 行）已搬出：`dshStatus` / `dshProgress` / `dshStart` / `dshStop` / `dshRestart` / `dshUpdate` / `dshOpenWeb` / `dshListVersions` / `dshLoadNotes` / `dshClearLog` / `dshRemovePlugin` / `dshCleanNpxCache` / `dshLockStale` / `dshLockClear` / `dshPickNodeDir` / `dshOpenHome`。装配层注入两样：`dsh`（惰性代理）与 `dshHome`（取自 `dsh-backup` 的 `.dsh` 主目录推导）。
  - **搬出时发现并修正的一处真错**：`dshOpenHome` 原来写 `dsh.dshPrefix()`，但 dsh 核心**并没有导出 `dshPrefix`** —— Proxy 对不存在的键回 `undefined`，`shellOpen` 的空路径分支会静默回 `{ok:false}`，也就是「打开 dsh 目录」这个按钮一直是坏的（点下去没有任何反应，也不报错）。已改为注入 `dsh-backup.dshHome()`（与备份 / profile 同一份 `homeDir({env:'DSH_HOME',fallback:'.dsh'})` 推导），桩环境核对 `dshOpenHome().path === dshHome()`。
  - `shellOpen` 同 `system.js` 先例：装配层那个是局部函数，域内自带私有副本，只服务 `dshOpenHome`。
  - **顺带把 `dsh-market` 改为惰性**：它原是 `market-read` / `market-compat` / `market-write` 三个域各自顶层 require 的 1321 行纯函数叶子，实测是设置页求值期最后一个被拖进来的重模块（eval 66.8ms）。现由装配层 `lazyRequire` 持有、把**同一份**引用注入三个域；域内原本在函数体外的 `marketCatalog` / `marketPing` / `clearMarketCache` / `marketRegistries` 四个函数整体移入工厂闭包（否则它们会在求值期碰 `dshMarket`）。核对：求值期 `dsh.js` / `dsh-market.js` / `hosts.js` / `diagnostics.js` 均为 0 个被加载，首次调用目录 / 镜像清单后才出现。
  - 桩环境核对全 PASS：门面键数 **205** 不变、`dsh` 命名空间视图（短名 `status` / `progress` / `openHome` …）齐全、`dshStatus` / `dshProgress` / `dshLockStale` 与直连 `dsh.*` 逐字节一致、`dshMarketRegistries()` 长度与 `MIRROR_REGISTRIES` 相同。四道闸门全绿（1767 tests / 1764 pass / 0 fail）。
  - 装配层 `ticket` 解构与 `NODE_DIR_KIND` 常量随之删除（`no-unused-vars` 为防线）；`dsh` 代理迁入后装配层零 `dsh.` 直接调用，只剩注入点。

- 第二十四域 `first-run.js`（首次运行引导两键）已搬出：`needFirstRunGuide`（判据 = `guideDone !== true` 且凭据里没有 `apiKey` —— 老用户升级上来配置里本就没有 `guideDone` 键，但 Key 早已填好，不该再引导一次）/ `finishFirstRunGuide`（置位 `guideDone` 并回读）。依赖 `store`（`readConfig` / `patchConfig` / `readSecrets`）与 `log`，域内顶层 require，无需注入；门面两键普通转发。
  - **连带修正自检脚本的盲区**：`check-dead-settings.mjs` 的消费方文件集原来只扫 `public/preload/lib/*.js` 一层、不含 `lib/settings/` 子目录，于是「配置键的读点随实现搬进域模块」会被误判成死键（本域搬完 `guideDone` 立刻变红）。已把子目录一并纳入扫描 —— 这是补全口径，不是给键开白名单。
  - 四道闸门 + 两条仓库闸门全绿（1820 tests / 0 fail）；门面键数 205 不变。

- 第二十五域（并入 `usage.js`）：「今日模型占比 / 手动校准」两键已搬出：`getTodayModels`（无平台 Token 直接回 `{ok:false}`；`fetchPlatformUsage` 的 `'no usage'` 是空态而非错误，转成 `ok:true` 空列表）/ `calibrateTodayUsage`（写回账本当天累计）。原先记的「刻意不搬」理由**只对其中一半成立**：跨域编排其实为零，真正的阻碍是 `fetchPlatformUsage` 属 `api` 能力层，于是按 §13.4 的注入约定把它连同 `readConfig` / `readSecrets` / `calibrateTodayUsage` 一起由装配层注入，域内仍不 require api。`clearAllData` 当时仍留在装配层（清的是全部存储项），**已在第二十六域单独搬出**。
  - `usage.js` 由纯对象改为工厂（`module.exports = (deps) => ({...})`），账本五键的方法体一字未改；装配层原来那两段实现只留四行转发。
  - 桩环境核对：`test/models-today-empty.test.mjs` 九条契约（空态三键 / 成功 / 401·500·网络·坏 JSON 四条中文错误 / 无 Token / 不含英文码）全 PASS；`test/usage-*.test.mjs` 全 PASS。
  - 装配层 `calibrateTodayUsage` / `fetchPlatformUsage` / `readSecrets` 三处解构改为仅作注入实参（`readConfig` 仍被导出目录等处使用，保留）；`no-unused-vars` 已核零告警。
  - **两域合计**：`settings.js` 由 `1050` 降至 **923** 行（`countLines` 口径），棘轮基线同步下调至 923；`first-run.js` 26 行、`usage.js` 237 行均低于检查门槛，不登记。

- 第二十六域 `clear-data.js`（按项清除本地数据，`1025 → 923` 行）已搬出。这一域是**跨全部存储项**的编排（凭据 / 配置 / 账本 / 窗口缓存 / 音效 / 形象 / 气泡图 / 媒体 / 待办与专注 / 按压气泡），任何既有单域都只覆盖自己那一片，故单独成域，新增存储键时「往哪加一项」只有一个落笔点。
  - 依赖全部由装配层按值注入（24 样，回调一律箭头包），工厂求值期只存引用、不额外求值能力层；dsh 族（`diagnostics` / `dshDump` / `dshUsage`）与市场缓存照惰性纪律以代理传入。`errMsg` 改由域内 `require('../util')`（零依赖叶子）。
  - 搬运零逻辑改动：方法体逐字照搬（分段注释原样保留），仅把闭包名换成注入名。
  - 装配层随之删掉 `errMsg` 的 `require('./util')` 与 store 解构里的 `defaultConfig`（后者改为只为注入而取的第二行 `require`，并注明用途）。
  - `test/storage-key-coverage.test.mjs` 的对账断言改读域模块（它按源码片段核对每个 `K` 键确实被清），锚点由 `ensureWidget()` 改为域内 `\n  return {`。导出键数 205 不变；桩环境核对 `clearAllData({})` 全 false、未知参数不抛。
  - **注意**：`check-public-tracked` 会拦住新建但未 `git add` 的文件，搬域后必须先暂存再验闸门。

- 第二十七域 `host-compat-check.js`（市场宿主兼容巡检 + 纯判定七键，`923 → 860` 行）已搬出：`dshHostCompatCheck` / `dshHostVersion` / `parseAllowBuilds` / `classifyPnpmFailure` / `downgradedBy` / `mismatchResolved` / `tailLines`。
  - 与 `market-compat.js`（第二十域）同源，但**不并入它**：`dshHostCompatCheck` 是唯一的「批量查宿主兼容性」入口（`entries` 目录条目 / `packages` 包名数组两条入参路径），自带「拿不到宿主版本就整体短路、不联网」的编排；`enforceHostCompat` 是单条目拦截。两者只共用三个纯判定（`hostDshVersion` / `marketPkgNameOf` / `cfgRegistry`）。
  - 注入项：`dshMarket` / `dshHostCompat`（dsh 一族，惰性代理由装配层持有）、`hostDshVersion` / `marketPkgNameOf` / `cfgRegistry` / `parseAllowBuilds` / `downgradedBy` / `mismatchResolved` / `tailLines`（同层 `market-compat` 域）、`pnpmCompat`（零依赖叶子，为与既有域口径一致也走注入）。域内不 require 同层工厂、不 require 装配层。
  - 搬运零逻辑改动：`dshHostCompatCheck` 方法体与全部踩坑注释逐字照搬（`Promise.resolve` 早退分支、缺键不当 `null`、只查能剥出裸包名的条目）；后六键是「解构 + 直接调用」的薄包装，域内命名改为不遮蔽的 `hostVersion` / `allowBuilds` / `downgradedVerdict` / `mismatchVerdict` / `tail`，门面按原键名转发，返回形状不变。
  - 装配层 `market-compat` 解构保留这七个名字（`market-write` 的注入仍需要其中五个），只把门面实现换成七行转发；装配层零直接调用。
  - 实测：`settings.js` **923 → 860** 行（`countLines` 口径），棘轮基线同步下调至 860；新域 128 行低于门槛，不登记。门面键数 205 不变，IPC 签名不变，惰性语义不变。四道闸门 + 两条仓库闸门全绿（1820 tests / 1817 pass / 0 fail / 3 skipped）。

- 第二十八域 `listeners.js`（订阅与广播，`860 → 812` 行）已搬出：`emitConfigChange` / `emitBubblePreviewReject` / `emitTodoChange` / `emitFocusChange` / `emitNavigate` 与五个 `onXxx` 订阅入口，外加它们共用的 `subscribe` 样板。
  - 为什么能独立：五组订阅者都只是「设置窗开着才有人听」的回调表，与存储读写无关；原先夹在装配层中段，与 todo / backup / clear-data 的工厂注入交错。
  - 注入项：`readTodo`（待办变更要回推整份清单）、`snapshotConfig`（配置快照 —— 与 `getConfig` 同口径把 Node 目录换成固定文案，`dshExport` 惰性代理在调用处取）。域内只 require `log`。
  - 门面保留原键名（`onTodoChange` 等改成解构后的简写属性），`ipc.js` 里 `require('./settings').emitXxx()` 的调用路径不变；`ipc-parity` 的键集解析支持简写属性，无需改动。
  - 实测：`settings.js` **860 → 812** 行，棘轮基线同步下调至 812；新域 86 行低于门槛，不登记。门面键数不变，IPC 签名不变。
  - ⚠️ 新增 `public/preload/lib/settings/*.js` 后**必须先 `git add` 再构建** —— `check-public-tracked` 会把未跟踪文件判成「会被打进包的野文件」并让 prebuild 失败。

- 第二十九域 `config.js`（配置读取与写入，`812 → 799` 行）已搬出：`getConfig` 与 `saveConfig`。
  - `saveConfig` 是设置页所有改动的落盘入口，也是宿主副作用最集中处：写盘 → 归一化 → 按差异触发窗口几何 / 置顶 / 任务栏避让 / 余额缓存 / 挂件推送 → 回推设置页。**逻辑与顺序逐字搬移**，包括 `__live` 实时预览早退、`timerPersistOn` / `liteMode` 清计时、四边间距重摆、`todoOn` 变化补推清单与统计。
  - 注入项 15 个，全部包成箭头按调用时取：`readConfig` / `patchConfig` / `clearTimer`（store）、`hideNodeDir` / `resolveNodeDirTicket`（dsh-export 惰性代理）、`queueLiveScale` / `applyScaleToWindow` / `repositionFromAnchor` / `syncTaskbarWatch` / `applyOnTop` / `pushConfig` / `pushTodo` / `pushFocusStats`（widget）、`resetBalanceCache`（api）、`emitConfigChange`（listeners 域）。
  - 装配层注入块本身占 19 行，故 `settings.js` 净减 13 行（`860 → 812 → 799`）；新域 53 行低于门槛，不登记。
  - **测试同步**：`test/lite-mode.test.mjs` 里两条 `saveConfig` 内部断言改读 `settings/config.js`，匹配串同步改成 `deps.syncTaskbarWatch()` / `deps.clearTimer()`。

- 第三十域 `open-dir.js`（打开素材目录，`799 → 788` 行）已搬出：`openDir`（枚举键 → 绝对路径）与它专用的 `shellOpen` 包装。
  - 入参只能点名目录类别（`skins` / `sounds` / `bubbles` / `media` / `cache` / `log`），路径一律域内现算 —— 这是 uTools 审核 1.16.0 收紧后的硬约束。
  - 依赖全是素材叶子（`skins` / `sounds` / `bubbles` / `media` / `disk-cache`）与 `log`，它们本来就在装配层顶层 require，域内直接 require 不改变求值时机；`path` / `LOG_FILE` 随之从装配层移除。
  - **安全门禁同步**：[check-shared.mjs](file:///e:/Github/AI/Balance-Whale-Widget/scripts/check-shared.mjs) 的 `openDir 只收枚举键` 从 `settings.js` 改指新文件，判定正则放宽为「行首任意缩进 + 可选 `function` 前缀」以同时认门面方法与域内顶层函数；`test/check-shared.test.mjs` 的汇总自检样本清单同步换成 `settings/open-dir.js`。门禁语义不变（枚举表在、入参不进路径）。
  - 实测：`settings.js` **799 → 788** 行，棘轮基线同步下调至 788；新域 37 行低于门槛，不登记。

**P1 收尾说明（2026-11-20）**

- 现状：`settings.js` **788 行**，结构只剩四段 —— 顶层 require 与惰性代理（`dsh` / `hosts` / dsh 一族）→ 各域工厂的注入块 → `module.exports` 的薄转发 → 末尾的 `DSH_DOMAIN` 命名空间表。`public/preload/lib/settings/` 下 29 个域文件。
- **为什么不再往下拆**：剩余实现基本都是 `(...a) => domain.fn(...a)` 转发与注入块。把它们搬进「装配层 2 号」只是把注入点换个位置，不减少任何认知负担，反而多一层 require。真正还带逻辑的只剩 dsh 薄包装（`dshPatchList` / `dshPatchToggle` / `dshMarketInstall` 等解构 `opts` 的几行）。
- **什么时候该再拆**：出现新的「有独立状态或副作用编排」的能力族时（参照 `saveConfig` 的判据 —— 写盘后要按差异触发多处副作用），先建域、再在门面挂转发；或 `settings.js` 再涨到 850 行以上，把 dsh 薄包装整片下沉成 `settings/dsh-ops.js`。
- 搬运时的固定检查项：门面键数不变、IPC 签名不变、dsh 一族仍惰性（域内不得顶层 require）、`ipc-parity` 的「引用 ⊆ 实现」仍绿、带安全不变量门的实现（`openDir` / 导出落点 / 素材导入票）搬走时同步改 `check-shared.mjs` 的文件指向与判定正则。

### 13.5 P2 · 设置页去枢纽化

- `useDsh.ts`：按源码内已有的域标记拆成多个 composable（宿主兼容 / 导出 / 市场 / 安装进度 / 版本说明…），**`useDsh()` 保留为组合入口且返回结构不变**，`App.vue` 与卡片组件的调用签名一律不动。重复的域标记（历史遗留的重复段落）在首批拆分时清掉。
- `App.vue`：把 `cfg` 默认值、`applyConfig` 回填、`patchCfg` 落盘失败重试、模型列表加载这类**跨卡能力**继续下沉到 composable；`App.vue` 只保留外壳、Tab 路由与跨 Tab 协调。
- 子组件契约不变：仍不得改写 `cfg` prop（ESLint `vue/no-mutating-props` 为 error）。

**进展**：

- 第一个域 `src/composables/dsh/useDshUsage.ts`（dsh 本地用量统计，16 个返回名：`dshUsage` / `dshUsageDays` / `DSH_USAGE_RANGES` / `fmtDshCost` …）已搬出（`useDsh.ts` 4015 → 3935 行）。选它的理由是**耦合最少**：只依赖 `services.dsh` 与 `useFlash`，与主控卡 / 市场 / 隔离零交叉，用作验证「P2 拆分模式」的样板。
  - 模式与 P1 同源：`useDsh(opts)` 仍是唯一组合入口，内部 `const dshUsageDomain = useDshUsage({ services, useFlash })` 再按名解构，**扁平返回表里的 16 个名字一个不动**（`App.vue` 的解构与模板零改动）；域模块依赖一律由调用方注入，不反向引用 `useDsh` / `App.vue`。
  - `useDsh.ts` 同步清理：`barHeightOf` 与 `DshUsageResult` 两个 import 只被这一段使用，随域搬走后删除（`no-unused-vars` 是防线）。
  - 验证：四道闸门全绿（test 1752 pass）；另做**施工前 vs 施工后**的桩对照（esbuild 把 HEAD 版与当前版各打一份 cjs，喂同一组 `services.dsh` 假响应），25 条断言全 PASS —— 覆盖 16 个返回名齐全、7/30 天切片取开头、模型排序、柱高最小 2%、花费与余额格式、成功 / 宿主失败 / 缺 API / 抛错 / 清缓存重扫 / 清缓存抛错六条分支。
  - 注意：本工作区 `useDsh.ts` 在 HEAD 之后已有一批未提交的 P0 命名空间迁移（`services.dshXxx` → `services.dsh.xxx`），拆分以**当前工作区内容**为基准，逐字比对时需先把那两处调用还原成平铺名再与 HEAD 对照（差异为 0）。
  - 下一步候选（按耦合从低到高）：~~只读诊断~~ → ~~配置转储~~ → ~~快照/导出~~ → ~~插件开关~~ → E3 隔离 → 宿主兼容 → 市场（与主控卡共用 `onUnmounted` 收尾，放最后）。

- 第二个域 `src/composables/dsh/useDshDiagnose.ts`（dsh 只读诊断，13 个返回名：`diagnose` / `diagnoseRefresh` / `diagnoseSummary` / `diagnoseCopy` / `diagnoseEnvText` / `diagnoseMark(Cls)` …）已搬出（`useDsh.ts` 3935 → 3834 行）。这一域同样只依赖 `services`（`dsh.diagnose` + `copyText`）与 `useFlash`，Grep 已核：域内名字只出现在该段与末尾返回表，与主控卡 / 市场 / 隔离零交叉。
  - 注入写法与 `useDsh` 的入参形状对齐：`useDshDiagnose({ services: { dsh: services.dsh, copyText: services.copyText }, useFlash })`。`useDsh` 收到的是 `Partial<WhaleServices> & { dsh }`，直接整坨传会让域工厂的入参类型带上无关键，故只摊平本域真正用到的两处。
  - `useDsh.ts` 同步删除 `DshDiagnoseFinding` / `DshDiagnoseItem` / `DshDiagnoseResult` 三个只在原段使用的 type import（`no-unused-vars` 防线；`DshDiagnoseResult` 仍由域模块自己从 `types/services` 引入）。
  - 核验方式：脚本比对「域内定义 ∪ 域返回表 ∪ `useDsh` 解构表」三个集合，缺一 / 多一均为 0（`diagnoseRefreshRun` 为域内私有、不外泄）；段内被调用的标识符只含 `services` / `useFlash` / `window` / 内建函数，无偷用 `useDsh` 私有变量。

- 第三个域 `src/composables/dsh/useDshDump.ts`（dsh 配置转储，13 个返回名：`DSH_DUMP_PROFILE` / `dshDump` / `dshDumpBusy` / `dshDumpCopy` / `dshDumpSummary` / `dshDumpLayerCls|LayerKindText` / `dshDumpDiffText` / `dshDumpEntryLabel` / `dshDumpChangedNote` / `dshDumpFlash` / `dshDumpFolds` / `dshDumpRefresh`）已搬出（`useDsh.ts` 3834 → 3721 行，域文件 162 行）。纯只读，依赖只有 `services.dsh.dumpConfig` + `services.copyText` 与 `useFlash`，注入写法与前两域一致；`useDsh.ts` 同步删除 `DshDumpResult` type import。
  - 核验方式同上（三集合比对：缺一 / 多一均为 0，`dshDumpRefreshRun` 为域内私有），四道闸门全绿（test 1752 pass / 0 fail）。
  - 下一步候选：~~快照/导出~~ → 插件开关与 E3 隔离 → 宿主兼容 → 市场（与主控卡共用 `onUnmounted` 收尾，放最后）。

- 第四个域 `src/composables/dsh/useDshPatchBackup.ts`（dsh 插件开关 + 快照 + 全量导出，42 个返回名：`dshPatch` / `dshPatchToggle` / `dshPatchProfile` / `dshBackups` / `dshBackup*` / `dshExport*` / `dshRename*` / `dshSaveKeep` / `dshPruneNow` / `DSH_BACKUP_REASONS` …）已搬出（`useDsh.ts` 3721 → 3248 行，域文件 595 行）。
  - 为什么不拆成两三个工厂：原段（`dsh 插件开关` 锚点 → `E3 一键隔离` 锚点）看似三块（① 插件开关 + 快照、② 全量导出、③ E4 命名 / known-good / 保留份数），但 ①与③ 共用 `dshPatch` / `dshBackups` / `dshPatchProfile` / `dshBackupFlash`，且 `dshPatchRefresh` 的 finally 直接调 `dshBackupRefresh` —— 拆开就得把同一份状态外露或双持，故合并为一个 `useDshPatchBackup`，三块之间只保留注释分隔。
  - **唯一跨域动作**：`dshPatchToggle` 成功后调 E3 隔离域的 `dshIsolateRefresh()`（重画合并清单）。做法是由调用方注入 `isolateRefresh: () => dshIsolateRefresh()`，域模块内保留同名局部别名，**不反向 require 隔离域**；`App.vue` 侧本来就是分别调 `dshIsolateRefresh()` 与 `dshBackupRefresh()`，调用点零改动。
  - 注入面比前三个域宽：`services.dsh`、`useFlash`、`cfg` / `patchCfg`（导出卡两个勾选项存用户偏好）、`devStatsLoaded`（导出块折叠头摘要 `dshExportSummary` 读 `dshExport` 时间戳）。
  - 核验方式：三集合比对（域内定义 73 / 域返回 42 / `useDsh` 解构 42，缺一多一均为 0；`applyBackupMeta` / `useDraft` / `dshExportToken` 等为域内私有）。`useDsh.ts` 同步删除 `DshBackupListResult` / `DshBackupSnapshot` / `DshExportPreviewResult` / `DshPatchItem` / `DshPatchListResult` 五个 type import。首跑 lint 另外揪出 5 个「解构了但 `useDsh` 主体不再引用」的名字（`dshPatch` / `dshPatchBusy` / `dshPatchRefresh` / `dshBackupsLoaded` / `DSH_BACKUP_REASONS`），已从解构表删除（域内照常返回，`App.vue` 也不引用它们，已 Grep 核实为 0 命中）。四道闸门全绿（test 1752 pass / 0 fail）。
  - 下一步候选：~~E3 一键隔离~~ → 宿主兼容 → 市场（与主控卡共用 `onUnmounted` 收尾，放最后）。

- 第五个域 `src/composables/dsh/useDshIsolate.ts`（E3 一键隔离，22 个返回名：`dshIsolate` / `dshIsolateRefresh` / `dshIsolatePreview` / `dshIsolateConfirm` / `dshIsolatePicked` / `dshIsolateGroups` / `dshIsolateTogglePick|ToggleTier` / `dshIsolateSetGroupBy` / `DSH_ISOLATE_MAX_BATCH` …）已搬出（`useDsh.ts` 3248 → 3006 行，域文件 312 行）。
  - 依赖面很窄：`services.dsh.isolateCandidates` / `isolateApply` / `useFlash`，加一个 `profile` —— profile 与 E2 插件开关卡共用同一个常量（宿主 `'web'`），由调用方把 E2 持有的 `dshPatchProfile` 取值传入，域内保留原名不改一行实现。至此第四域里「`dshPatchToggle` 成功后调 `dshIsolateRefresh`」那条注入闭环形成**单向依赖**：E2 → E3，E3 不反向引用 E2。
  - **踩坑（重要）**：`DSH_ISOLATE_MAX_BATCH`（与宿主 `dsh-isolate.js` 的 `MAX_BATCH` 比对的副本）跟着搬走后，`scripts/check-shared.mjs` 里该项的抠取路径仍指向 `src/composables/useDsh.ts` —— 单测立刻红（「读取失败」）。**凡是搬走带跨文件副本常量的段，要同步改 `check-shared.mjs` 的 `file` 路径**；这次已改成 `src/composables/dsh/useDshIsolate.ts`。
  - `useDsh.ts` 同步删除 `DshIsolateCandidate` / `DshIsolateCandidatesResult` / `DshIsolatePlan` 三个 type import。
  - 核验方式：三集合比对（域内定义 / 域返回 22 / `useDsh` 解构 22，缺一多一均为 0），四道闸门全绿（test 1752 pass / 0 fail，1755 个用例含 3 skipped）。
  - 下一步候选：~~宿主兼容（B 层）~~ → 市场（与主控卡共用 `onUnmounted` 收尾，放最后）。

- 第六个域 `src/composables/dsh/useDshHostCompat.ts`（DSH 宿主兼容性 **B 层 = 单条懒加载**，9 个返回名：`dshMarketCompat` / `dshMarketHostVersion` / `dshMarketCompatable` / `dshMarketCompatOf` / `dshMarketCompatTagText` / `dshMarketCompatTip` / `dshMarketCompatClass` / `dshMarketCompatChecking` / `dshMarketCheckCompat`）已搬出（`useDsh.ts` 3006 → 2940 行）。
  - **为什么只搬 B 层**：同名的 C 层（「当前页自动标兼容性」，`dshMarketAutoCheck` 一族）要读市场分页 / 筛选状态（`dshMarketOnlyCompat` 等），搬走就得反向注入一堆市场状态，违背「域内自洽」判据；而 B 层只依赖 `services.dsh.hostCompatCheck` 一个 IPC + 自带的 `onMounted`（首次进 dsh tab 时查宿主版本），边界干净。C 层留在主文件，通过本域导出的 `dshMarketCompat` / `dshMarketCompatable` / `dshMarketHostVersion` 三个 ref 消费，形成 B → C 单向依赖。
  - 依赖面：`services.dsh.hostCompatCheck`；`onMounted` 由域内自行 import（主文件另有 6 处 `onMounted`，不受影响）。
  - 返回表只给主文件真用得上的 9 个：`dshMarketCompatBusy` **不导出**（主文件只经 `dshMarketCompatChecking` 间接读它，首跑 lint 已揪出并按 `no-unused-vars` 修正）。主文件 `return { ... }` 表里原本只有 8 个键（缺 `dshMarketCompat` / `dshMarketHostVersion`），**一个未改**，`App.vue` 零改动。
  - `useDsh.ts` 同步删除 `DshHostCompatCheckResult` / `DshHostCompatVerdict` 两个 type import（Grep 核实搬后零引用）。
  - **踩坑**：搬移脚本把原段自带的 `// ── DSH 宿主兼容性（B 层：单条懒加载）──` 注释一起搬走，文件头又写了一行同义注释，出现两份域标记；已删掉文件头那份、保留原段那份（原样搬移原则）。
  - 核验方式：三集合比对（域返回 9 / `useDsh` 解构 9，双向差集为 0；主文件残留定义为 0），四道闸门全绿（lint / typecheck / test 1752 pass / 0 fail / build `✓ built in 2.53s`）。
  - 下一步候选：只剩**市场**（`// ── dsh 插件市场 ──` 整段，与主控卡的 `onUnmounted` 共用一个收尾闭包，最复杂，放最后单独一轮）。

- 第七个（最后一个）域 `src/composables/dsh/useDshMarket.ts`（dsh 插件市场整段，87 个返回名：`DSH_MARKET_PAGE|REGISTRIES|TAIL_LINES` / `dshMarket` / `dshMarketLoad` / `dshMarketList` / `dshMarketPreviewInstall` / `dshMarketConfirm` / `dshMarketPingRun` / `dshMarketSummary` …）已搬出（`useDsh.ts` 2940 → 1441 行，域文件 1737 行，基线已同步下调 / 新登记）。
  - **整段一次搬完**：含搜索筛选分页、镜像测速、回源 registry 查「官方最新版」（`cmpVerText` 只被本段用，随段走）、C 层当前页自动标兼容性、三段式写入（dryRun 预览 → 确认 → 真正执行）、安装卸载进度回显与耗时文案。
  - **`onUnmounted` 拆归属**（搬前的主要障碍）：`dshPolling.stop()` / `dshTickSync(false, true)` / `pendingStatusTimers` 清理归主控卡，留原处；只有 `dshMarketTickStop()` 属本域，已移入域内自己的 `onUnmounted`（进度回显的 interval 随表搬走，不能留成孤儿）。
  - **宿主兼容 B 层不重复装配**：原段里的 `useDshHostCompat({ services })` 装配块没有搬进市场域，改为在主文件装配一份后把 9 个名字注入市场域 —— 否则 C 层写的那张兼容结论 Map 与 B 层展示会变成两份、直接脱钩。
  - 注入面：`services.dsh` / `cfg` / `useFlash` / `devStatsLoaded`（摘要读 `dshMarket` 时间戳）、E2 的 `dshPatchProfile` / `dshBackupRefresh`、主控的 `dshApply` / `laterStatus` / `dshStatus` / `dsh` 快照（`dshRestartNow` 属主控动作，随段搬入但依赖注入，不反向 require）。
  - **坑 1**：搬移脚本把原段里的 B 层装配块一并带走，主文件同时删掉了 `useDshHostCompat` 的装配 → lint 报 `useDshHostCompat is defined but never used`（最后一道防线又立了功）；已把装配放回主文件、市场域改为注入。
  - **坑 2**：类型清单靠「猜哪些只被本段用」会漏 —— `DshMarketRegistryLatestResult` 在域内被显式标注，不能在删 type import 时一并干掉；`devStatsLoaded` 是主文件的局部变量，漏注入 typecheck 立刻报 `Cannot find name`。
  - 核验方式：三集合比对（域返回 87 / `useDsh` 解构 79 个市场键 + 9 个 B 层键 = 88，差集仅 B 层 9 个属预期；主文件残留定义为 0），`check-shared` 全 45 项一致，四道闸门全绿（lint / typecheck / test 1752 pass / 0 fail / build）。
  - **P2 第一刀（`useDsh.ts` 拆域）到此完成**：`useDsh.ts` 只剩主控卡（状态轮询 / 启动停止 / 运行详情 / 日志）+ 装配层。下一步是 P2 第二刀：`App.vue` 按卡片下沉。

- **P2 第二刀第一张** `src/views/DshDiagnoseCard.vue`（「开发者」Tab 的 dsh 环境诊断卡，模板 84 行从 `App.vue` 原位搬出，`App.vue` 5515 → 5454 行，棘轮基线同步下调）。
  - **选它的理由**：dsh 卡里最小、零跨卡联动，用来先验证「dsh 卡按 `views/` 既有模式下沉」这条路走得通，再决定后面几张怎么分批。
  - **只搬模板、不搬状态**（与 A1 的「连状态一起搬」有偏差，理由必须记下）：诊断结果 `diagnose*` 由 `useDsh()` 的扁平返回表持有，而父级有两处**非模板**的调用点必须拿到同一个 refresh —— 展开卡时 `toggleDevCard` 末尾的 `diagnoseRefresh()`、回窗时 `refreshStaleDevCards` 的过期重读。状态跟着搬会变成两份、两处各刷一份，比只搬模板更难核。故组件 `defineProps` 收 `cardOn` / `cardCls` / `open` / `loaded` / `toggle` 与 12 个 `diagnose*`，模板里 `msgCls` 由组件自己从 `useFlash` 导入。
  - **`devFolds` / `devStatsLoaded` 不搬**：它们是 dsh 卡共用的 `useFold` 映射，按 `open` / `loaded` 两个 prop 传值即可；`toggle` 传 `() => toggleDevCard('diagnose')` —— 保留父级「首次展开才跑诊断」的分支，组件不自己改 open。
  - **`diagnoseFolds` 随卡下沉并删除原状态**：`reactive({ help: false })`（说明折叠）只在卡内两处用，搬走后 `useDshDiagnose` 里那份已无读者 → 域返回表 `useDsh.ts` 两处、`App.vue` 解构表与文件头注释全部删净，`reactive` import 同步移除。组件内改为局部 `ref(false)`。
  - **不动的东西**：`data-search="dshDiagnose"` 与节点结构原样保留（`syncPinned` / `watchPinned` 按 DOM 扫 `.pin-scope`）；`CARD_TEXT` 由 `node scripts/gen-search-index.mjs` 重跑后 `--check` 通过。
  - 核验方式：`git status` 确认改动只在 5 个文件（`App.vue` / 新组件 / `useDshDiagnose.ts` / `useDsh.ts` / 棘轮清单）+ 生成的 `search-index.gen.ts`；四道闸门全绿（lint / typecheck / test 1752 pass / 0 fail / build `✓ built in 2.89s`）。
  - 下一步：dshDump + dshExport + dshUsage 一批（三张都只读、状态同样在 `useDsh` 返回表里，可复用本次的「只搬模板 + props 下传」写法）。

- **P2 第二刀第二批** `DshDumpCard.vue` / `DshExportCard.vue` / `DshUsageCard.vue`（配置转储 / 全量导出 / 用量统计三张只读卡，`App.vue` 5454 → 5183 行，`useDsh.ts` 1441 → 1435 行，两处棘轮基线同步下调）。
  - **写法完全沿用诊断卡**：只搬模板、状态仍归 `useDsh` 的扁平返回表，父级 `toggleDevCard` / `refreshStaleDevCards` 两处非模板调用点继续共用同一批函数；卡头 `open` / `loaded` 取 `devFolds` / `devStatsLoaded`，`toggle` 传 `() => toggleDevCard('<key>')`。
  - **`fmtTokens` / `codexDayLabel` 下沉到 [format.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/utils/format.ts)**：搬完三张卡后 `App.vue` 里这两个函数只剩 `ModelsView` / `CodexView` 的 props 引用，就近收进共用纯函数模块（原先各有一份本地实现）。
  - **折叠态随卡内收**：`dshDumpFolds`（分层 / 差异默认展开、说明默认收起）与 `dshUsageFolds`（说明默认收起）在 `useDshDump` / `useDshUsage` 里已无第二读者，随模板搬进组件成局部 `ref`，域返回表与 `useDsh` 解构表里的对应键一并删除（照搬 `vue/no-mutating-props` 的老坑：直接改父级 reactive 会被拦）。
  - **档位用 `defineModel` 透传**：`DshUsageCard` 的档位是 `UsageChart` 的 `v-model:range`，状态源仍在父级 `dshUsageRange`，组件用同名 `defineModel<number>('range')` 透传，不另存副本。`DSH_USAGE_RANGES` 仍留在父级 —— `CodexView` 也从那里取。
  - 核验方式：搬移后按「HEAD 原文 vs 新组件模板」逐行归一化比对，剩余差异全部是预期的 props 化改写（`folds.x` → 组件内 ref、`toggle()`、`cfg.dshExportCred/NoMod` → props 等）；`gen-search-index` 重跑 + `--check` 通过；四道闸门全绿（lint / typecheck / test 1752 pass / 0 fail / build `✓ built in 2.94s`）。
  - 下一步：dshMain + dshIsolate 一批，最后 dshMarket。

- **P2 第二刀第三批** `DshMainCard.vue` / `DshIsolateCard.vue`（dsh 主控卡与「插件开关 / 批量隔离卡」，`App.vue` 由 5183 行降到 4734 行，`useDsh.ts` 1435 → 1348 行，两处棘轮基线同步下调）。
  - **主控卡多出两条回传 / 内收**：卡头开合 `dshMainFold` 在 `useDsh` 已无读者，随模板内收为组件内 `useFold('dshMain', true)`（与父级单例同源），返回表项与解构项一并删除；日志面板的 `<pre>` 节点搬进组件后，改由组件 `watch(logEl, …, { immediate: true })` 经 `setDshLogEl` 回传给 `useDsh`（那边只管「展开时滚到底」，`dshLogEl` 不再出现在返回表）。
  - **表单草稿随卡内收**：高级选项里的 7 个 `v-model="cfg.xxx"`（dshVersion / dshRegistry / dshOpenIn / dshNoOpen / dshReinstall / dshKeepAlive / dshElevated）直接改父级 `cfg` 会撞 `vue/no-mutating-props`，改成组件内同名 `*Draft` 草稿 + `watch` 回填，`@change` 时经 `patchCfg` 上抛。结果横幅 `dshResult` 用 `defineModel` 透传，状态源仍在父级。
  - **原本就地写父级 reactive 的地方收敛成动作函数**：`dshToggleAdvanced` / `dshToggleHelp` / `dshConfirmCancel`（主控卡）与 `dshIsolatePlanCancel` / `dshIsolateFoldsToggleList` / `dshIsolateFoldsToggleHelp`（隔离卡），语义与原先的就地写法完全一致；另有两个输入草稿函数 `dshKeepDraftInput` / `dshRenameTextInput` 此前在域里已存在但没转出，本次一并补进 `useDsh` 解构表。
  - **索引标签修正**：`SEARCH_INDEX` 里 `dshMain` 的 `label` 还是旧称「AI coding assistant（dsh）」，与卡头「AI coding assistant（dsh）」对不上，`test/build-gates` 的「索引标签必须出现在卡头」校验因此失败；本次按卡头改正 `label`，`keys` 未动（检索词仍以 `dsh` 为主）。
  - 核验方式：HEAD 原模板 vs 新组件模板按 token 集合双向比对，剩余差异全部是预期改写（`dshMainFold` → `mainFold`、`cfg.x` → `xDraft`、就地赋值 → 动作函数、`DEFAULT_DSH_PORT` → `defaultPort` 等），两侧均无多余 / 缺失节点；`gen-search-index` 重跑 + `--check` 通过；四道闸门全绿（lint / typecheck / test 1752 pass / 0 fail / build `✓ built in 3.65s`）。
  - 下一步：只剩 **dshMarket**（本 Tab 唯一联网的卡，状态最重、跨卡联动最多，单独一轮收尾 P2 第二刀）。

- **P2 第二刀第四批（收尾）** `DshMarketCard.vue` / `DshMarketInstalled.vue`（dsh 插件市场卡，`App.vue` 由 4734 行降到 4183 行，`useDsh.ts` 1348 → 1157 行，`useDshMarket.ts` 1737 → 1689 行，三处棘轮基线同步下调；`DshMarketCard.vue` 600 行、`DshMarketInstalled.vue` 85 行，均在 700 行硬上限内，无需登记）。
  - **只搬模板、不搬状态**：目录抓取 / 已装状态 / 兼容性探测 / 更新检查 / 三段式安装计划仍全在 `useDshMarket`，组件只收 props、按名字调动作 —— 这张卡是 P2 第二刀里 props 最多的一张（组件 110 余个）。
  - **模板里的就地赋值收敛成域动作**：分类 chip、折叠开合、「准备浏览」、筛选开关、翻页、收起 retry / allowBuilds 提示、取消安装单据，原先都在模板里直接改 domain 的 ref / reactive，下沉后一律改走 `useDshMarket` 新增的 `dshMarketPickCategory` / `dshMarketToggleFold` / `dshMarketReveal` / `dshMarketSetKeyword` / `dshMarketSetState` / `dshMarketToggleOnlyUpdate` / `dshMarketToggleOnlyCompat` / `dshMarketPageTo` / `dshMarketToggleCatExpand` / `dshMarketToggleInstalledFold` / `dshMarketDismissRetry` / `dshMarketDismissBuilds` / `dshMarketPlanCancel`；关键词输入框改 `:value` + `@input`（不再 `v-model` 到 prop）。语义与原先的就地写法完全一致。
  - **「已装包」清单单独成组件**：`DshMarketInstalled.vue` 纯本地、与目录无关，却带好几类行内状态，先拆出去才把 `DshMarketCard.vue` 压进 700 行；`DshMarketInstalledRow` 类型随之迁走并 `export`，由卡片 `import type` 再透传。
  - **进度日志 DOM 仍由域持有**：`<pre>` 是 `v-if`，收起 / 重挂都会换节点，组件用 `watch(logEl, …, { immediate: true })` 经 `setDshMarketLogEl` 回传，域里那支「有新输出就滚到底」的 watch 照旧工作。
  - **大写常量必须按原名绑定**：`DSH_MARKET_PAGE` / `DSH_MARKET_REGISTRIES` / `DSH_MARKET_TAIL_LINES` 三个 prop 以大写开头，模板里不能写 kebab-case，绑定与引用均按原名。
  - 核验方式：HEAD 原模板 vs 新组件模板按 token 集合双向比对，剩余差异全部是预期改写（`v-model` → `:value` + 动作、就地赋值 → 动作、已装包块拆出、多行开标签合并）；`gen-search-index` 构建期报「索引与模板一致」；四道闸门全绿（lint / typecheck / test 1752 pass / 0 fail / build `✓ built`）。
  - **P2 第二刀到此完成**：`App.vue` 里「开发者」Tab 的七张 dsh 卡全部下沉为 `views/Dsh*Card.vue`，P2 两项任务（`useDsh.ts` 拆域 + `App.vue` 下沉）均已收口。

**P2 续刀：设置页按「卡内段落」继续瘦身（2026-11-20）**

- **凭据卡** `views/CredentialsView.vue`：从 `App.vue` 下沉（多厂商密钥 / 邮箱凭据整卡）。
- **背景与片头媒体卡** `views/MediaCard.vue`：从 `AssetsView.vue` 下沉，是资源页第一张可独立命中的卡（自带 `data-search="assetsMedia"`）。
- **音效卡下段「可下载音效」** `views/SharedSoundsPanel.vue`：从 `AssetsView.vue` 下沉（`AssetsView.vue` 2686 → 2374 行，棘轮基线同步下调）。**这一段不是独立卡** —— 它是「音效」卡内部的下段，故根节点不是 `<section class="card">`、无 `data-search`；卡头「下载剩余 N 段」仍由父级渲染，点击时先展开本段再调段内 `defineExpose` 的 `doDownloadAll`。共享库清单仍归父级（`assetTotalBytes` 占用统计与 `unusedSoundRoles` 闲置判定都要它），只以 `:list` 下传；段内下载 / 删除后 `emit('refresh')` 让父级重拉，勾选态经 `emit('meta')` 回传。`.shs-*` / `.role-chip` / `.preview-on` 一组 scoped 规则随段迁入（带哈希，留在原文件对段内 DOM 不生效）。
- **「外观」卡的音效折叠组** `views/LookSoundGroup.vue`：从 `LookView.vue` 下沉（开关 / 音色 / 内置音色试听 / 音量 / 三档状态提示）。折叠态仍归 `LookView` 的 `lookFolds.sound`（`:open` + `@toggle` 托管），音量草稿本地持有（拖动期间不回推）、落盘一律 `emit('patch')`，试听经 `emit('preview-builtin-sound')` 走父级同一条音频通道。段内不是独立卡：无 `data-search`、根节点不是 `<section class="card">`。`下载源加速` 一栏**未随迁** —— 它管的是形象包 / 共享音效的下载源，与音色无关，留在原处避免把「资源」相关配置藏进音效组。
- **形象卡不拆**：核过一遍依赖面 —— 60+ 符号与音效卡 / 概览卡 / 父级交叉共享，拆出去要么 props 爆炸、要么得再造一层共享状态，违背「行为零变化」；维持现状。
- 契约测试：`test/media-ui.test.mjs` 新增共享音效段用例（段内实现读 `SharedSoundsPanel.vue`、父级接线读 `AssetsView.vue`，「不是独立卡」按模板起点定位后断言无 `<section`）。
- 对外可观察面：**存储键无变化、IPC 通道无变化、用户可见交互无变化**（新段无 `data-search`，搜索索引唯一新增是段内「筛选」label）。

**P2 续刀：composables 按子域瘦身 —— 市场域「官方最新版」下沉（2026-11-20）**

- `src/composables/dsh/useDshMarketLatest.ts`（182 行）：从 `useDshMarket.ts` 拆出「回源 registry 查官方最新版」整段（`dshMarketLatest` 结论 Map / `dshMarketLatestBusy` / `dshMarketCheckLatestPage` / `dshMarketLatestStale` / `dshMarketBaseVer` / `dshMarketLatestTargets` / `dshMarketLatestSummary` 与翻页清结论的 watch，共 10 个返回名）。`useDshMarket.ts` 1688 → 1568 行，棘轮基线同步下调。
- **选它的理由**：这一段自带一整套独立状态（结论 Map / busy / 本轮时间与失败数）与三处判据（能不能查 / 基准版本 / 是否滞后），对外只借「当前分页」「实装版本」「消息槽」，与市场的安装卸载 / 测速 / 兼容性标注逻辑零交叉。
- **接口零变化**：键名仍为 `dshMarket*` 前缀，父 hook 用 `...dshMarketLatestDomain` 平铺进返回对象，`useDsh.ts` 的 95 个消费键与模板调用点一行未改。
- **成环规避**：子域只收注入的 `services` / `flash` / `pageList()` / `updateOf()`，**不反向 require `useDshMarket`**；版本比较 `cmpVerText` 抽到零依赖叶子 `useDshUtils.ts`，两域共用一份（此前市场域自带一份、子域若复制就会出现两份口径）。
- **两个坑**：
  - `pageList` 注入的是读值函数，函数体里必须先 `const watched = computed(() => pageList())` 再 `watch(watched, …)` —— 直接 `watch` 一个普通函数会把每次求值都当变化，翻页清理逻辑反而永不触发（或恒触发，取决于引用）。
  - 「本文件不用的解构项」会撞 ESLint `no-unused-vars`（`dshMarketLatest` / `dshMarketLatestable` 只被外部消费）→ 这两个名字不从子域解构，改由 `return { ...dshMarketLatestDomain }` 过桥；已解构过的名字则必须从平铺名单删掉，否则撞 `TS2783 specified more than once`。
- 契约测试：`test/dsh-market-latest.test.mjs`（`cmpVerText` 唯一实现且两域共用 / 子域不反向引用市场域 / 翻页清理 / 父级平铺 10 个键）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1778 pass / build `✓ built` / `check-file-size` / `check-public-tracked`）。

**P2 续刀：composables 按子域瘦身 —— 市场域「安装进度回显」下沉（2026-11-20）**

- `src/composables/dsh/useDshMarketProgress.ts`（149 行）：拆出「安装/卸载进行中」的整套回显 —— 1Hz 计时表、`dshProgress()` 快照读取、日志尾巴截断（`DSH_MARKET_TAIL_LINES`）、新输出自动滚到底、耗时与阶段旁白文案。`useDshMarket.ts` 1467 行（原 1568），棘轮基线同步下调。
- **选它而不是「兼容性 C 层」**：C 层判据（`dshMarketCompatable` / `dshMarketCompatOf` / 标签与提示）其实早就在 `useDshHostCompat` 里，市场域只剩约 40 行的待查队列与计数，单独成文件不划算；进度回显反而带**一整套独立状态**（计时器 / 已耗秒 / 日志尾巴 / DOM 引用 / 阶段文案），市场域只在「开始写」与「写完收尾」两处碰它。
- **注入的 `dsh` 是同一个可变对象**：子域里 `dsh.lastCmd = …` / `dsh.log = …` 就是 2026-09-25 那个「运行详情卡看到的是装之前的旧快照」的修复点，靠共享引用喂给「运行详情」卡，复制一份就失效。
- **接口零变化**：`...dshMarketProgress` 平铺进父返回对象，`useDsh.ts` 的 95 个消费键与模板调用点一行未改（已用脚本逐个核对无缺失）。
- 坑与上一批同源：本文件体内不用的解构名会撞 `no-unused-vars`（本批一次踩到 8 个）→ 只解构 `dshMarketTickStart` / `dshMarketTickStop`，其余整体展开；已解构的名字则必须从平铺名单删掉，否则撞 `TS2783 specified more than once`。
- 契约测试：`test/dsh-market-progress.test.mjs`（不反向引用市场域 / 计时器归子域且起表不重置 ticking / 旧实现不残留 / 阶段旁白按 `plan().needsBuild` 选开场白且不硬说「在建快照」）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1781 pass / build `✓ built` / `check-file-size` 170 文件 / `check-public-tracked`）。

**P2 续刀：composables 按子域瘦身 —— `useDsh.ts` 日志面板下沉（2026-11-20）**

- `src/composables/dsh/useDshLog.ts`（57 行）：拆出日志面板整条闭环 —— `dshLogOpen`（开合）/ `dshLogEl` + `setDshLogEl`（DOM 回传，节点在 `views/DshMainCard.vue` 里且是 `v-if`）/ `dshLogToggle`（用户点按钮）/ `watch(() => dsh.log)` 自动滚底，外加新的统一展开动作 `dshLogShow()`。`useDsh.ts` 1156 → 1145 行，棘轮基线同步下调。
- **顺手修掉一处体验缺口**：原先只有 `dshLogToggle` 做了「展开后滚到底」，另外 5 处自动展开（`dshSettle` 失败 / 终态失败 / `dshDo` 起动作 / `dshMaintain` / `dshClearLock`）都是直接写 `dshLogOpen.value = true` —— 日志长了就停在顶部，而那恰恰是最需要看尾部的时候。现在这 6 处一律走 `dshLogShow()`，滚底只有一份实现。
- **成环规避**：子域不反向 require `../useDsh`，只收同一个 `dsh` 快照对象（且**只读** `log`，不写它 —— 写入归 `dshApply` / 市场进度回显）。
- **接口零变化**：`dshLogOpen` / `setDshLogEl` / `dshLogToggle` 名字与语义不变，`dshLogEl` 父域体内不用、由 `...dshLogDomain` 过桥；已解构的 4 个名字从平铺名单删掉（否则 `TS2783`）。
- 契约测试：`test/dsh-log.test.mjs`（不反向引用父域且不写快照 log / `scrollTop` 全仓只有子域那一处、父域不许再手写 `watch(dsh.log)` 与 `dshLogOpen.value =` / 父域平铺与展开过桥）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1784 pass / 3 skipped / build `✓ built` / `check-file-size` 171 文件 / `check-public-tracked`）。

**P2 续刀：composables 按子域瘦身 —— `useDsh.ts` 状态快照与轮询域下沉（2026-11-20）**

- `src/composables/dsh/useDshStatus.ts`（约 270 行）：拆出「谁在跑、跑成什么样」整条链 —— `dsh` 快照的 reactive 定义与逐字段归一化 `dshApply`、浅探测 + deep 补读 `dshStatus`、异步动作终态收尾状态机 `dshSettle`（`dshAsync` 令牌）、「未就绪已等待」秒表 `dshTickSync` / `dshNow`、4s 轮询与 Tab 闸门 `dshSyncPolling` / `dshPolling`、延迟刷新登记 `laterStatus`，以及卸载清理 `onUnmounted`。`useDsh.ts` 1145 → 956 行，棘轮基线同步下调。
- **选它的理由**：快照是单向数据（只由宿主回传写、其余域只读），却同时被动作发起（`dshDo` 挂 `dshAsync`）、市场域（`dshApply` 直写快照）、延迟刷新（选目录 / 改端口）三方纠缠，先前改一个字段要跨 600 行核对。
- **快照对象仍是同一引用**：`dsh` 由子域创建、父域解构后转出，市场进度子域往里写 `lastCmd` / `log` 喂「运行详情」卡，复制一份就失效。
- **TDZ 结论（本批唯一的真陷阱）**：`dshVersionsCode` / `dshVersionsQueried` / `dshAutoRefresh` / `dshQueryFailed` / `dshQueryVersions` 在主文件里声明在快照域构造点**之后**，直接当实参传会被 `vue-tsc` 以 `TS2448/TS2454 use before declaration` 拦下（不是运行时才炸）。故改为**后置注入** `setDshStatusDeps()`：子域内部先给安全默认值，主文件在 `notesDomain` 之后一次性回填；注入点必须早于任何一次 `dshSyncPolling`（首次 deep 探测由它触发）。
- **类型宽度坑**：注入项的形参若写成字面量联合 `{ value: '' | 'hit' | 'empty' }`，会反过来要求主文件把 `ref('')` 收紧（`TS2322`）→ 形参统一放宽为 `{ value: string }`，窄化仍由 `dshApply` 的白名单赋值保证。
- **接口零变化**：键名与语义全不变，父 hook 用 `...dshStatusDomain` 平铺返回；已解构的 `dsh` / `dshStatus` 等必须从平铺名单删掉（否则 `TS2783 specified more than once`）。
- 契约测试：`test/dsh-status.test.mjs`（不反向引用父域 / 父域不得残留 `dshApply`·`dshSettle`·`dshPolling` 等实现与 `onUnmounted` / 构造实参不含靠后声明的状态且注入点在构造点之后 / 返回对象不重复平铺）。第七批的 `test/dsh-log.test.mjs` 同步放宽：`dshSettle` 迁走后两处自动展开计入子域，断言改为「父域 + 快照域合计 ≥ 5 且两处都无 `scrollTop` / `watch(dsh.log)`」。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1788 pass / 3 skipped / build `✓ built` / `check-file-size` 172 文件 / `check-public-tracked`）。

**P2 续刀：`useDsh.ts` 版本口径域下沉（2026-11-20）**

- `src/composables/dsh/useDshVersion.ts`（194 行）：拆出「谁比谁新、显示哪个号」整块 —— `dshVerSemver` / `dshVerNewer`（与宿主 `newerByTime` 逐字镜像的副本）、`dshTargetVersion`（更新会装到哪一版）、`dshCurVer` / `dshInstalledVer`（实装版本）、`dshHasUpdateTip`（全卡唯一报「有没有新版」处）、`dshCurText` / `dshLatestLabel` / `dshVerMismatch`（三句版本文案）、`dshVersionOptions`（下拉含「已安装 / latest 标签」标记）、`dshLatestText`。`useDsh.ts` 956 → 836 行，棘轮基线同步下调。
- **选它的理由**：这些派生值几乎全是同口径互相引用，却散在主文件里隔着几百行；历史上「实装 0.1.7-alpha.2 却报有新版本 0.1.7-alpha.2」正是分散维护导致的，收在一处才能「一眼核对全卡只有一个版本事实源」。
- **留在父域的两样**：`NEWEST_VERSION` 哨兵常量（check-shared 校验的跨文件副本，父域自己也要读）与 `dshHasVersions` 闸门（父域展开诊断时自己要用），只此一份，由子域经 getter 读。
- **TDZ 同款处理**：`dshHasVersions` / `dshStateText` / `dshQueryFailed` 在父文件里声明在版本域构造点**之后**，直接传值会 `TS2448/TS2454` → 后置注入 `setDshVersionDeps()`，且传 **getter**（`dshHasVersionsOf: () => …`）而不是值，既避开求值时序又保持实时可读。
- **接口零变化**：父 hook 用 `...dshVersionDomain` 平铺返回；子域构造点在 `dshConfirm` 之后（早于 `dshNotesResolved` / `useDshNotes` 的依赖注入），`dshTargetVersion` / `dshVerNewer` 在父域点名取出再传给这两个子域。
- 契约测试 `test/dsh-version.test.mjs`（四条：不反向引用 / 父域无残留实现且哨兵常量各只一份 / 构造实参不含靠后状态且注入点是 getter / 返回对象不重复平铺）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1792 pass / 3 skipped / build `✓ built` / `check-file-size` 173 文件 / `check-public-tracked`）。

**P2 续刀：`useDsh.ts` 动作发起与结果回执域下沉（2026-11-20）**

- `src/composables/dsh/useDshActions.ts`（约 360 行）：拆出「点一下按钮 → 调宿主 → 回执」整块 —— 启停/更新 `dshDo`（含 `dshAsync` 挂账与刷新点位）、`dshClearLog`、`dshMaintain`（维护三段二段确认）、`dshClearLock`（写锁三重校验 → 结果文案）、就近反馈位 `dshValueFlash` / `dshValueTip`、`dshOpenPage`（兼撤招揽脉动）、`dshCopyUrl` / `dshCopyLog`、`dshLocatePrefix`、`dshPickDir` / `dshAutoDir` / `dshSetPort`，以及 `dshWebHint` 这枚招揽态。`useDsh.ts` 836 → 610 行，**已低于 700 行上限，棘轮白名单条目整条删除**（不是下调）。
- **选它的理由**：这批函数几乎是同一个形状，回执却分散写进三处状态（`dshFlash` / `dshResult` / `dshValueFlash`）；原先与版本查询、轮询、折叠开关混在一张 800 多行文件里，改一句文案要看三处状态才能确认不冲突。
- **`dshConfirm` 用 getter 传**：二段确认态在父文件里声明在动作域构造点**之后**，传值会 `TS2448/TS2454`；这次不再后置注入，直接在构造实参上写 `{ get value() { … }, set value(v) { … } }` —— 既避开 TDZ，子域又始终读写父域那一枚 ref（测试钉住子域不得自建一份）。
- **`dshWebHint` 归子域创建、父域解构**：上升沿 watch 仍留在父域（它要读 `dsh.running`），`dshOpenPage` 只负责「点过就灭」；两处共用同一引用，父域不得再 `ref(false)`。
- **接口零变化**：父 hook 用 `...dshActionsDomain` 平铺返回，动作域的键从平铺名单删除；父文件体内只解构 `dshWebHint`（`no-unused-vars` 会卡住不用的解构名）。
- 契约测试 `test/dsh-actions.test.mjs`（三条：不反向引用父域且不写快照字段 / 12 个动作实现只在子域且父域无残留、二段确认态共用一枚 / 父域只解构 `dshWebHint`、返回对象不重复平铺）。`test/dsh-log.test.mjs` 同步放宽：三处自动展开随动作域迁走，断言改为「父域 + 快照域 + 动作域合计 ≥ 5，且动作域不得自滚日志或直写 `dshLogOpen`」。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1795 pass / 3 skipped / build `✓ built` / `check-file-size` 174 文件 / `check-public-tracked`）。

**P2 续刀：`useDshMarket.ts` 已装包一族下沉（2026-11-20）**

- `src/composables/dsh/useDshMarketInstalled.ts`（约 185 行）：拆出「已装包」整族 —— 三把判定（`dshMarketInstalledOf` 按 npm 名 + 短名兜底 / `dshMarketInstalledBySpec` 按 install spec 反查 / `dshMarketHitOf` 统一入口）、`dshMarketInstalledList`（排序：可彻底删除的在前）、`dshMarketInstalledFold` / `dshMarketInstalledSummary`、`dshMarketInstalledNoteMap`（「目录里没有这个包」逐行说明，预计算，不逐行现算）、`dshMarketToggleInstalledFold`。`useDshMarket.ts` 1467 → 1346 行，棘轮基线同步下调到 1346。
- **选它的理由**：三把判定被两条路共用 —— 目录条目的「已装 / 禁用」徽章（`dshMarketHitMap`）与已装清单的「目录里没有」说明（反向遍历目录）。两边口径必须一致，否则出现「卡片说未安装、宿主说已装」；它们原先夹在目录段与筛选段之间，改一处要跨几百行核对。
- **注入方式**：`dshMarket` / `dshMarketStatus` 两个只读快照在构造点已就位，直接传值（子域全程读写 `.value`，后续被整体替换也不会失效），不需要第八/九批那种后置注入。
- **零网络**：子域只做派生 + 一枚折叠 ref，不发任何请求（已装状态仍由市场域在展开卡片时取一次，避免重复触发 `dshMarketCheckUpdates`）。
- 契约测试 `test/dsh-market-installed.test.mjs`（三条：不反向引用父域 / 父域与市场 hook、不调宿主 / 8 个键实现只在子域、父域只解构 `dshMarketHitOf`、返回对象不重复平铺）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1798 pass / 3 skipped / build `✓ built` / `check-file-size` 175 文件 / `check-public-tracked`）。

**P2 续刀：`useDshMarket.ts` 三段式动作与回执下沉（2026-11-20）**

- `src/composables/dsh/useDshMarketOps.ts`（484 行）：拆出市场卡的「预览 dryRun → 确认 → 真写 → 回执」整条动作链 —— `dshMarketPreviewInstall` / `dshMarketPreviewInstallExact`（精确装到官方最新版）、`dshMarketPreviewUninstall`、`dshMarketForcePlan`（宿主不兼容时按 force 重算单据）、`dshMarketRetryNow`（瞬时失败原样重跑 dryRun，不复用旧单据）、`dshMarketConfirm`（安装 / 更新 / 卸载 / 彻底删除四分支的真写）、`dshMarketActionLabel`。`useDshMarket.ts` 1346 → 930 行，棘轮基线同步下调到 930。
- **选它的理由**：这一段是**同一份状态的四种写法**（`busy` / `plan` / `pending` / `retry` / `allowBuilds`），却与目录加载、筛选分页、测速、兼容性标注隔着几百行；动作段与展示段混在一张文件里，改回执文案要看全文件才能确认不冲突。搬走后市场域剩「取数 + 展示」，动作域只管「算单 + 写」。
- **注入方式**：状态 ref 全部传值（`services` / `dshPatchProfile` / `flash` / `busy` / `plan` / `pending` / `retry` / `allowBuilds`），只读派生与动作传函数（`hitOf` / `plainDep` / `plainDepTip` / `latestOf` / `planPlugin` / `tickStart` / `tickStop` / `refreshStatus` / `backupRefresh`）。构造点放在 `const { dshMarketHitOf } = dshMarketInstalled` **之后** —— 所列名字此时均已声明，`dshMarketRefreshStatus` 本身是提升的函数声明，故本批未出现 `TS2448/TS2454`，无需 getter 或后置注入。
- **`dshMarketRefreshStatus` 仍由父域点名**：`useDsh.ts` 单独从市场域取这一个键（重启后刷新已装状态），而它没随动作搬走，仍留在父域；故 `return` 里除了 `...dshMarketOps` 之外仍保留它的点名（它是父域本地的函数声明，与 `...dshMarketOps` 里没有同名键，不冲突；换来的是 `useDsh.ts` 侧零改动）。
- **接口零变化**：`...dshMarketOps` 平铺进父返回对象，DOM 与 `views/DshMarketCard.vue` 的调用点一行未改；父域删掉随之无用的 `DshMarketInstallResult` / `DshMarketUninstallResult` 两个 type import（`no-unused-vars` 为防线）。
- 契约测试 `test/dsh-market-ops.test.mjs`（四条：不反向引用父域且导出 `useDshMarketOps(` / 7 个名字父域无 `function X(` 定义且各只在子域一份 / 父域返回对象有 `...dshMarketOps` 且不重复点名 / 构造点传 `planPlugin`·`latestOf`·`hitOf` 且 `hitOf` 的解构在构造点之前）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1802 pass / 3 skipped / build `✓ built` / `check-file-size` 176 文件 / `check-public-tracked`）。

- `src/composables/dsh/useDshMarketList.ts`（第十三批，2026-11-20）：拆出市场卡的**列表视图** —— 筛选条件（`dshMarketKeyword` / `dshMarketCategory` / `dshMarketState` / 两个「只看」开关）与排序（`dshMarketSort` / `DSH_MARKET_SORT_DESC` / `dshMarketPickSort` / `SortTip` / `SortLabel`）、分类 chip 一行（`dshMarketCatExpand` / `dshMarketCategories` / `dshMarketCategoryCount` / `dshMarketCategorySplit` / `dshMarketCategoryText` 与四个阈值常量）、更新判定与文案（`dshMarketUpdateOf` / `HasUpdate` / `PlainDep` / `PlainDepTip` / `VersionText` / `UpdateTip`）、过滤 + 排序 + 分页（`DSH_MARKET_PAGE`=80 / `dshMarketPageNo` / `PageCount` / `PageList` / `PageItems` 与「筛选变化即回第 1 页」的 watch），以及 7 个写入口（`ToggleCatExpand` / `PickCategory` / `SetKeyword` / `SetState` / `ToggleOnlyUpdate` / `ToggleOnlyCompat` / `PageTo`）。`useDshMarket.ts` 930 → 664 行（`check-file-size` 的 `countLines` 口径），子域 338 行，**棘轮条目整条删除**（不到 700 行不再需要登记；实测闸门 177 文件 / 白名单 24 条）。
- **选它的理由**：这四项全是**纯派生、零网络**，却被目录取数、镜像测速、兼容性 C 层、三段式动作夹在中间；改一条筛选规则要在近千行里来回找「谁读了这个 ref」。搬走后父域只剩「取数 + 写 + 标兼容」，列表域只管「怎么筛、怎么排、怎么翻页」。
- **注入方式**：四份只读快照直接传值（`dshMarket` / `dshMarketStatus` / `dshMarketUpdates` / `dshMarketCompat`），已装判定传函数 `hitOf: dshMarketHitOf`。构造点必须在 `const { dshMarketHitOf } = dshMarketInstalled` **之后**（它是 const 解构、无提升，早于声明会 `TS2448`），契约测试钉住了这条顺序。
- **`useDshMarketLatest` 的入参改 getter**：它要的 `pageList` / `updateOf` 现在由列表域提供，而列表域的构造点排在它**后面**（要等 `hitOf`）。直接传值会 TDZ，故改成 `() => dshMarketPageList.value` / `(p) => dshMarketUpdateOf(p)`。这是本批唯一改动到别的子域接口形状的地方，语义不变（原先就是每次调用现算）。
- **父域仍点名 7 个键**：`dshMarketList` / `dshMarketPlainDep` / `dshMarketPlainDepTip` / `dshMarketUpdateOf` / `dshMarketPageList` / `dshMarketOnlyUpdate` / `dshMarketOnlyCompat` —— 父文件体内（动作域入参、官方最新版汇总区、兼容性 C 层的当前页、`dshMarketCheckUpdates` 的范围）确实要读它们，故解构；其余 27 个键由 `...dshMarketListDomain` 过桥。**解构过的名字不得在 `return` 里再点名**（会被 spread 覆盖，`TS2783`）。
- **接口零变化**：`useDsh.ts` 的解构 95 个名字与 `views/DshMarketCard.vue` 的 props / 模板调用点一行未改；已用脚本核「消费方解构名 ⊆ 父域返回键 ∪ 各子域展开键」，本批涉及的 34 个键缺一为 0。
- 契约测试 `test/dsh-market-list.test.mjs`（四条：子域不得 `require('../useDsh')` / `./useDshMarket` 且导出 `useDshMarketList(` / 17 个函数与 8 个 computed、9 个 ref 只在子域一份、父域无残留 / 父域返回对象有 `...dshMarketListDomain` 且 7 个解构名不再点名 / 构造点传 `hitOf: dshMarketHitOf` 且该解构在构造点之前）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 全 pass / build `✓ built` / `check-file-size` / `check-public-tracked`）。

- `src/composables/dsh/useDshMainPanel.ts`（第十四批，2026-11-20）：拆出主控卡自己的**界面态** —— 状态一句话 `dshStateText`（busy / elevating / running / external / portOther 五级降序判，含 `needsPortRestart` / `runElevated` / 90s 未就绪提示）、Node 目录一行 `dshNodeText`、忙态 `dshBusy`、四个折叠动作（`dshToggleTrouble` / `dshToggleAdvanced` / `dshToggleHelp` / `dshConfirmCancel` / `dshToggleVersions`，前两者收起时清二段确认）、「进开发者 Tab 自动刷版本」开关（`KEY_DSH_AUTO_REFRESH` / `dshAutoRefresh` / `dshToggleAutoRefresh`）、「起了就亮」的上升沿 watch、选版兜底 watch、`dshHasVersions` 与查询哨兵 `DSH_QUERY_MSG`。`useDsh.ts` 664 → 532 行，子域 176 行（`check-file-size` 的 `countLines` 口径），父域无棘轮条目（早已低于 700）。
- **选它的理由**：这几样原先夹在快照域、日志域、动作域、版本域、说明域之间，改一句状态文案要跨过 5 个子域的构造点核对「谁在什么时候读它」；而它们本身只依赖快照 `dsh` 与几枚查询状态，**零网络、零 IPC**（唯一的 IO 是自动刷新开关的读写）。
- **`dshFolds` 仍由父域持有**：`useDshNotes` 也读它的 `notes` 一格（决定展开时要不要取数），子域只接收这枚 reactive 的引用、**不自己再 `reactive` 一份**（两份必然脱钩）。同理 `dshToggleNotes` 留在父域 —— 它要读说明域的 `dshNotesFresh`，两处各写一份「何时取」必然漂移。
- **`dshConfirm` 的 TDZ 修正**：本批首次把界面态域插到 `dshConfirm` 声明之前，构造期读 getter 直接 `TS2552`。修法是把 `const dshConfirm = ref('')` **上移到动作域构造点之前**（它只依赖 `ref`），两处仍一律传 getter/setter 薄壳 —— 子域拿到的是「只读写 `.value`」的壳，永远不会另存一份确认态。
- **后置注入**：`dshVersionsQueried` / `dshQueryFailed` / `dshQueryVersions` 都在本文件更靠后（查询链路与说明域在一起），构造实参只传前两枚的 getter 会踩 TDZ，故走 `setDshPanelDeps`，注入点放在 `const { dshNotesOk, dshQueryVersions } = notesDomain` **之后**、`setDshStatusDeps` 之侧。
- **`dshAutoRefresh` 与 `DSH_QUERY_MSG` 必须由父域解构**：前者要回填给快照域（`setDshStatusDeps` 的自动刷新），后者要注入说明域（查询中哨兵）；解构后 `return` 里不得再点名（会被 spread 覆盖，`TS2783`）。
- **接口零变化**：`...dshPanelDomain` 平铺进父返回对象，`views/DshMainCard.vue` 的 props 与模板调用点、`App.vue` 的 4 处引用（`dshAutoRefresh` / `dshToggleNotes` / 两个 props 绑定）一行未改。
- 契约测试 `test/dsh-main-panel.test.mjs`（六条：不反向引用父域 / 12 个名字父域无残留定义且自动刷新键只在子域 / `dshFolds` 只父域建一份、子域无 `reactive`、`dshToggleNotes` 不在子域 / `dshConfirm` 声明早于两个构造点且两处都是薄壳 / 后置注入在说明域之后且两枚状态传 getter / 返回对象不重复平铺）。另同步修正 `test/dsh-version.test.mjs` 里「`dshHasVersions` 只在父域一份」的旧断言（现已搬到子域，父域为 0 处定义）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1812 pass / 3 skipped / build `✓ built` / `check-file-size` 178 文件 / 白名单 24 条 / `check-public-tracked`）。

- `src/composables/dsh/useDshVersionQuery.ts`（第十五批，2026-11-20）：拆出「查询可用版本」的**状态与收尾** —— 四枚状态（`dshQueryFailed` / `dshVersionsQueried` / `dshVersionsCode`，均 `ref`）与 `dshQueryVersions`（令牌 `dshQueryToken` + 2s / 5s / 9s / 12s 四档探测 + 超时文案）。这四枚状态与 `dshQueryVersions` 原先住在 `dsh/useDshNotes.ts` 的函数体里 —— 说明域与查询链路无耦合，只是当初恰好写在同一段。搬移后：`useDshNotes.ts` **126** 行（`countLines` 口径）、`useDsh.ts` 548 行（比搬移前**多**出约 16 行：「查询链路装配」段与三处注入的注释）、子域 86 行。父域与说明域均无棘轮条目。
- **选它的理由**：这四枚状态是快照域（`dshApply` 回流写 `code` / `queried`）、主控卡（读 `queried` / `failed` 决定按钮文案与自动刷新闸门）、版本域（读 `failed` 决定「查询失败 / 未查询」）**三方公共依赖**，原来的时序纠缠最重：第十四批为了绕过 TDZ 把 `setDshPanelDeps` / `setDshVersionDeps` / `setDshStatusDeps` 三处后置注入分别挂在说明域附近，改一处要同时核三处。
- **关键结构决定**：这个子域**不依赖任何兄弟域**（只要快照对象 `dsh`、轮询立即刷新 `dshStatus`、哨兵文案 `DSH_QUERY_MSG`），所以它被放在链路**最前**（在 `dshStatus` 之后、说明域之前）。建好即把四枚状态交给快照域 / 版本域 / 界面态域三处后置注入，并把「立即刷新」包成 `() => dshStatus()` 箭头薄壳传入。
- **`dshStatus` 的传法**：它是函数声明（有提升），但为了与「子域不持父域标识符快照」的纪律一致，统一传 `() => dshStatus()` 而不是裸标识符；契约测试钉住这一形状。
- **说明域（`notesDomain`）同时瘦身**：原先它收了 `services` / `dshFlash` / 查询四态 / `DSH_QUERY_MSG` 五样整包里只有查询逻辑会用；搬走后只剩 `dsh` / `dshStatus`（取数期间 600ms 快轮询）/ 版本两枚 / `dshNotesFresh` / `dshFolds` / `dshLoadNotes`，与查询链路彻底解耦。构造点仍排在查询子域之后（不依赖，但顺序保持「链路上游在前」）。
- **三处后置注入的排列**：`setDshStatusDeps` / `setDshVersionDeps` / `setDshPanelDeps` 统一放在 `const { dshQueryVersions, ...dshQueryState } = queryDomain` 之后。用 rest 解构拆两段，是为了让「本文件还要用的 `dshQueryVersions`」与「只供注入的三枚 ref」在语法上就分开，避免 `no-unused-vars` 误报。
- **接口零变化**：`...queryDomain` 平铺进父返回对象；`dshQueryVersions` 已解构，`return` 里**不得**再点名（`TS2783`）。已在 `return` 里删掉 `dshQueryFailed` / `dshVersionsQueried` 两处旧点名。
- 契约测试 `test/dsh-version-query.test.mjs`（五条：不反向引用父域且不 `reactive` 重建快照、不写 `dbStorage` / 四枚状态与令牌在父域**和说明域**均 0 处定义、说明域不再收查询四态与 `listVersions` / 查询子域构造点早于说明域且实参不含自己产出 / 三处后置注入都在解构之后且版本域传 getter / 返回对象不重复平铺）。同步修正 `test/dsh-main-panel.test.mjs` 里「注入点在说明域解构之后」的旧断言（`dshQueryVersions` 现已来自查询子域）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 179 文件 / 白名单 24 条 / `check-public-tracked`）。

- `src/composables/useSounds.ts`（第十六批 P2，2026-11-20）：拆出设置页「自定义音效」整域 —— 三个同值常量（`SOUND_ROLES` / `ALERT_SOUND_ROLES` / `SOUND_ROLE_LABEL`）、六槽位初始化 `blankSoundMap`、四枚状态（`soundsMeta` / `soundData` / `soundTrim` / `soundsSharedMeta`）与回执 `soundFlash`、以及「导入 → 裁剪 → 试听 → 删除」闭环（`doImportSound` / `onSoundTrimConfirm` / `doPreviewSound` / `doPreviewBuiltinSound` / `doPreviewSharedSound` / `stopPreviewSound` / `doRemoveSound` / `refreshSounds` / `onSharedSoundsMeta` / `soundLabel`）。`App.vue` **4063 → 3869 行**，子域 228 行，棘轮基线同步下调到 3869。
- **选它的理由**：这一域自带完整闭环，与形象 / 气泡图 / 背景媒体三块素材状态**互不相交**，原先却夹在 `doClearAssets`（跨素材清除）与用量模式切换之间；改一句试听文案要跨过 200 行核对「谁在改 `soundData`」。搬走后 `App.vue` 只留一行构造 + 解构，模板调用点一行未改。
- **三个外部触点全部注入**：宿主服务（`() => services`，沿用既有 composable 的 getter 形状，避免 setup 期固化）、试听音量（`cfg.vol`）、删除后通知资产页重拉（`bumpAssetRev`，函数声明有提升，可直接传裸标识符）。域内**不反向引用 `App.vue`**。
- **`soundMetaOf` 不再由父域解构**：它只服务 `soundLabel`，父域与模板都没直接用它；子域仍导出以保持 `soundLabel` 的写法，父域解构时去掉（`no-unused-vars` 为防线）。随之 `AlertRole` / `SoundMeta` 两个 type import 在 `App.vue` 内已无消费方，一并删除。
- **同值副本的比对源同步搬家**：`scripts/check-shared.mjs` 里「音效实播槽位清单 `SOUND_ROLES`」的第二份从 `src/App.vue` 改指 `src/composables/useSounds.ts`。这是本轮唯一改到闸门的地方 —— 不改会直接让 `npm test` 转红（`读取失败：src/App.vue 里找不到「const SOUND_ROLES」`），属于闸门按预期拦住「搬了副本没搬比对源」。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 183 文件 / 白名单 24 条 / `check-public-tracked`）。

- `src/composables/useBootIntro.ts`（第十七批 P2，2026-11-20）：拆出设置页「启动片头」整域 —— 三枚状态（`bootIntroOpen` / `bootIntroAutoPlayed` / `bootIntroVideoUrl`）、只 revoke 自己造 URL 的 `bootIntroOwnsUrl`、「取素材 → 挂载 → 退场 → 收尾」闭环（`loadBootIntroVideo` / `loadBootIntroBuiltin` / `loadBootIntroMedia` / `bootIntroRevealPage` / `bootIntroCleanPage` / `maybePlayBootIntro` / `playBootIntroPreview` / `onBootIntroClosing` / `finishBootIntro` / `onBootIntroCleanChange`），以及只服务片头的 `dataUrlToBlob`。`App.vue` **3869 → 3782 行**，子域 140 行，棘轮基线同步下调到 3782。
- **选它的理由**：片头自带完整生命周期，与音效 / 形象 / 气泡图 / 背景媒体状态都不相交；它夹在界面模式切换与背景层之间，改一句播放条件要跨过上百行核对「谁在动 `bootIntroOpen`」。搬走后父级只留构造 + 解构，模板调用点一行未改。
- **`cfg` 必须走 getter**：`const cfg = ref(...)` 在 `App.vue` 里声明得比本域构造点**晚**，直接传对象会撞 TDZ（`TS2448` + 运行期白屏）。故与 `services` / `bgLayerRef` 一样注入 `cfg: () => cfg`，域内一律 `opts.cfg().xxx`。这是本项目第二次踩同一个坑，后续在 `cfg` 声明之前构造的 composable 一律照此办理。
- **`bgLayerRef` 仍归父级持有**：模板 `ref` 绑定与多处 `onMediaChanged` / 播放态读取都在父级，只以 getter 交给片头域读 `videoUrl` / `customKind`。`BgLayerLike` 只声明用到的三样，避开与组件文件的循环引用。
- **`revealBootIntroPendingPage` 是别名公开**：首次运行引导要抢先时，父级虽不播片头，仍须清掉首帧挂上的 `boot-intro-pending`（否则设置页一直藏着、只看得见引导弹层）。父级只剩这一个用途，故用语义明确的名字单独导出，不把内部函数名 `bootIntroRevealPage` 直接外泄。
- **静态断言源同步搬家**（闸门按预期拦住「搬了实现没搬断言」）：`test/media-ui.test.mjs` 的 `loadBootIntroMedia` 改读 `useBootIntro.ts`、并在同处加一条 `App.vue` 含 `useBootIntro(` 的接线断言；`test/boot-intro.test.mjs` 的 `bootIntroCleanPage` / `bootIntroRevealPage` / `bootIntroConsume` / `maybePlayBootIntro` 四条改读域文件，`App.vue` 侧保留 `@closing` / `onBootIntroCleanChange` / `<BootIntro … :video-url>` / `firstRun…maybePlayBootIntro()` 等接线断言。
- `dataUrlToBlob` 在 `App.vue` 只服务片头，故随域搬走；`components/BgLayer.vue` 内另有同名副本、两处独立，**本批未合并**（合并属跨文件去重，不在搬移范围内）。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 184 文件 / 白名单 24 条 / `check-public-tracked`）。

- `src/composables/usePinnedCards.ts`（第十八批 P2，2026-11-20）：拆出「卡片置顶 + 普通卡自定义顺序」整域 —— 状态（`pinnedCards` / `pinScopeEl`）、DOM 重排本体（`syncPinned` / `clearPinOrder` / `setPinOrder` / `bumpAncestors` 与 `PIN_ORDER_BASE` / `CARD_ORDER_BASE` / `CARD_ORDER_STEP` 三个常量）、触发 watch（`watchPinned`）、开关动作（`togglePin`）、模板用的 `pinnedInTab` / `isPinned` / `cardCls`。`App.vue` **3782 → 3623 行**，子域 198 行，棘轮基线同步下调到 3623。
- **开篇大注释随域搬走**：「为什么用 CSS `order` 不搬 DOM」与 2026-11-02 的 insertBefore 真机事故结论（Vue 的 v-if 分支靠注释锚点定位）原本写在 `App.vue` 该段头部，整段搬进域文件头；`App.vue` 侧只留一行指向说明，避免两处各讲一遍、将来只改一处。
- **注入形状按声明先后分两种**：`cfg` / `saveHidden` 在父级声明得比本域构造点晚，必须走 getter（`cfg: () => cfg`），域内一律 `opts.cfg().xxx`；`activeTab` / `searchQuery` / `searchActive` 声明在前，直接传 ref —— 其中 `searchActive` 是 `computed`，按 `Ref<boolean>` 收，`.value` 语义与原来一致。
- **`watchPinned` 仍由父级在 `cfg` 声明之后调用**：域内的 watch **不带 `immediate`**，否则域构造时就会求值 `cfg().pinnedCards` 而撞 TDZ。首屏那次由父级在 `cfg` 声明之后调用 `watchPinned()` 挂的 watch 负责（调用点与调用名均未改，`watchPinned` 现在来自解构）。
- **父级解构收紧**：`syncPinned` 只被域内的 `watchPinned` 调用，父级无须再解构；随之 `pinnedInTabOf`（`pinnedInTab as ...`）与 `cardRootKey` 在 `App.vue` 里已无消费方，从 `./constants/display` 的 import 中删除（`no-unused-vars` 为防线，未用 `eslint-disable` 掩盖）。
- **静态断言源同步搬家**：`test/settings-pin-merge.test.mjs` 原先从 `App.vue` 抓 `syncPinned` / `setPinOrder` 函数体做「按卡根去重」「只写 order 不搬 DOM」两类断言，改读 `usePinnedCards.ts`；并在同处补一条 `App.vue` **不得**再持有 `function syncPinned()` 的反向断言（两处并存则改哪份都不对）。`.pin-scope` 样式类断言仍读 `app.css`、`focus-timer-card` 父卡标记仍读 `App.vue`，未动。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 185 文件 / 白名单 24 条 / `check-public-tracked`）。

- `src/composables/useCardSearch.ts`（第十九批 P2，2026-11-20）：拆出「卡片搜索」整域 —— 查询状态（`searchQuery` / `searchInputEl` / `searchActive`）、归一化 `normSearch`、命中计算 `searchHits`（三档 AND 排序 + OR 降级）、结果来源标签 `cardTabLabel`、清零动作 `clearSearch`。零外部触点，故构造无参数。`App.vue` **3623 → 3541 行**，子域 103 行，棘轮基线同步下调到 3541。
- **边界划在 `cardOn`**：`cardOn` 除了读 `searchActive` / `searchHits`，还要读 `cfg`（隐藏卡 / 极简白名单 / Tab 隐藏），属「显隐域」，仍留 `App.vue`；本域只回答「搜了什么、命中了谁」。解构后 `searchActive` / `searchHits` 在父级照常可用，模板与 `cardOn` 一行未改。
- **原段落注释随域搬走**：「为什么搜索引不搜 DOM」（卡片 v-if 渲染、折叠区收起，DOM 读不到）、「多词 AND 的 2026-10-03 踩坑」、「三档排序 + OR 降级 + 反向子串只对 ≥3 字词放宽」。`App.vue` 侧只留一段指向说明。
- **父级 import 同步收紧**：`CARD_TEXT` 在 `App.vue` 已无消费方，删除该 import（只留一段注释说明现在由域文件消费）；`SEARCH_INDEX` / `TABS` 仍被 `cardOn` / Tab 渲染使用，保留。
- **静态断言源同步搬家**：`test/search-index.test.mjs` 那条「已接入 CARD_TEXT（断链 = 全文匹配静默失效）」原读 `App.vue`，改读 `useCardSearch.ts`，并补一条 `App.vue` 含 `useCardSearch()` 的接线断言。`test/settings-tab-ux.test.mjs` 的 `clearSearch()` 断言读的是 Tab 按钮处理段、该段仍留父级，未动。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 186 文件 / 白名单 24 条 / `check-public-tracked`）。
- `src/composables/useWidgetScale.ts`（第二十批 P2，2026-11-20）：拆出「挂件大小（缩放档位）」整域 —— 三枚同值常量 `MIN_SCALE` / `MAX_SCALE` / `SCALE_STEPS`（仍具名导出，父级回填与模板继续用）、档位↔倍率换算 `scaleToNum` / `numToScale` / `snapScale`、两个落 cfg 动作 `onScaleNumLive` / `onScaleCommit`。`App.vue` **3541 → 3515 行**，子域 56 行，棘轮基线同步下调到 3515。
- **搬了带同值副本的常量，比对源必须一起搬**：[check-shared.mjs](file:///e:/Github/AI/Balance-Whale-Widget/scripts/check-shared.mjs) 里 `缩放下限 MIN_SCALE` / `缩放上限 MAX_SCALE` / `大小档位数 SCALE_STEPS` 三项的第三份副本原指 `APP_VUE`，现改指新增的 `USE_WIDGET_SCALE`；宿主 `constants.js` 与浮动页 `floating-page.js` 两份不变。`jsNumber` 用 `match` 找 marker，`export const` 前缀不影响抠取（已实测四道闸门绿）。
- **注入形状**：`cfg` 走 getter（域构造点在 `cfg` 声明之前）；`patchCfg` 是 `function` 声明、本来就提升，但为免日后改成 `const` 时撞 TDZ，父级传箭头转发 `(p) => patchCfg(p)` 而不是 `() => patchCfg`，域内直接 `opts.patchCfg(...)` 调用。
- **父级 import 收紧**：`numToScale` / `MIN_SCALE` / `MAX_SCALE` 在 `App.vue` 已无消费方，未 import；只留 `SCALE_STEPS`（模板 `:scale-steps`）、`scaleToNum` / `snapScale`（`applyConfig` 回填）。
- **顺手纠正一处失效注释（不改代码）**：原 `SCALE_STEPS` 注释写「收到 15（最大约 2.1 倍）」，与同一段的 `numToScale` 换算矛盾 —— 分母是 `SCALE_STEPS - 1`，第 15 档恰为 `MAX_SCALE`(2.5)。搬移时改为「缩小的是相邻两档的跨度，而非上限」，避免后续误以为上限已被调低。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 187 文件 / 白名单 24 条 / `check-public-tracked`）。
- `src/composables/useTabSwitch.ts`（第二十一批 P2，2026-11-20）：拆出「顶部 Tab 交互」整域 —— 记住上次分组（`LAST_TAB_KEY` / `readLastTab` / `activeTab` / localStorage 写回 / `activeTabDesc`）、回顶 `scrollPageTop`、统一切组入口 `onTabClick`（清搜索 → 切组 → 回顶，内部接 `useTabScroll`）、相邻切组 `switchAdjacentTab`、快捷键直达 `switchTabByIndex`、聚焦搜索 `focusSearch`、弹层守卫 `anyModalOpen` 与键盘入口 `onSettingsKeydown`。`App.vue` **3515 → 3463 行**，子域 90 行，棘轮基线同步下调到 3463。
- **注入形状**：`cfg` 与 `visibleTabs` 都走 getter（`visibleTabs` 是读 `cfg` 的 computed，构造期求值会撞 TDZ）；`clearSearch` / `searchInputEl` 来自上一行 `useCardSearch`，声明在前，直接传。`useTabSwitch` 内部自己构造 `useTabScroll`，父级不再直接 import 它。
- **父级保留的调用点**：模板 `@click="onTabClick(t.key)"`、`onMounted` / `onUnmounted` 的键盘注册注销 —— 均未改一行（自动跳组 watch 在下一批随显隐域一并搬走，见下）。
- **静态断言读取源同步搬家**：[settings-tab-ux.test.mjs](file:///e:/Github/AI/Balance-Whale-Widget/test/settings-tab-ux.test.mjs) 的「记住上次 Tab」「onTabClick / scrollPageTop」「快捷键 / anyModalOpen」三段改读域文件，并在 `App.vue` 侧补 `useTabSwitch` 构造与解构接线断言；模板与生命周期注册断言仍读 `App.vue`。
- **import 收紧**：`useTabScroll` 与 `type TabKey` 在 `App.vue` 已无消费方，一并从 import 删除。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 188 文件 / 白名单 24 条 / `check-public-tracked`）。
- `src/composables/useCardVisibility.ts`（第二十二批 P2，2026-11-20）：拆出「分组 / 卡片可见性」整域 —— 极简过滤 `liteOn`、可见分组 `visibleTabs`、卡片显隐 `cardOn`（隐藏卡 → 极简白名单 → 隐藏 Tab → 搜索态四档）、`isCardHidden` 参数绑定、显示管理写入 `saveHidden`、自动跳组 `watchVisibleTabs`。`App.vue` **3463 → 3442 行**，子域 84 行，棘轮基线同步下调到 3442。
- **注入形状**：`cfg` / `patchCfg` / `showDisplayMsg` 都走「调用时才取值」的箭头转发（三者都在本域构造点之后声明）；`activeTab` / `searchActive` / `searchHits` / `scrollPageTop` 来自 `useTabSwitch` 与 `useCardSearch`，直接传。
- **watch 挂载纪律**：自动跳组的 `watch(visibleTabs)` 创建时会立刻求值 source，搬进域文件后若在构造期挂载仍会读 `cfg` 撞 TDZ，故域内只暴露 `watchVisibleTabs()`，由父级在 `cfg` 声明之后调用（与 `watchPinned()` 同一模式）。
- **import 收紧**：`LITE_TABS` / `LITE_CARDS` / `sortByOrder` / `cardHiddenByCfg` 在 `App.vue` 已无消费方，一并删除；`TABS` 仍有模板与 applyConfig 使用，保留。
- **静态断言读取源同步搬家**：[lite-mode.test.mjs](file:///e:/Github/AI/Balance-Whale-Widget/test/lite-mode.test.mjs) 的极简过滤四断言改读域文件并补接线断言；[settings-tab-ux.test.mjs](file:///e:/Github/AI/Balance-Whale-Widget/test/settings-tab-ux.test.mjs) 的自动跳组断言改读域文件，`App.vue` 侧改钉 `watchVisibleTabs()` 挂载。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 189 文件 / 白名单 24 条 / `check-public-tracked`）。
- `src/composables/useUpdateCheck.ts`（第二十三批 P2，2026-11-20）：拆出「关于与更新」的版本信息与检查更新整域 —— `appVersion` / `updateChecking` / `updateResult` / `updateMsg` / `hasUpdate`、挂载时 `loadVersion()`、`doCheckUpdate(force)`（失败 / 有新版本 / 已最新三条提示与 finally 复位）。`App.vue` **3442 → 3425 行**，子域 47 行，棘轮基线同步下调到 3425。
- **注入形状**：宿主能力按 `getVersion` / `checkUpdate` 两个函数注入，不传整个 `services`（注入面越窄越好测）；两者都是「调用时才取值」的箭头转发，不依赖声明顺序。
- **父级保留的调用点**：`onMounted` 里 `cfg.updateCheckOn` 成立时调 `doCheckUpdate(false)`、模板 `AboutView` 的 props / `@check-update` —— 均未改一行，只是函数与状态来源换成域文件。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 190 文件 / 白名单 24 条 / `check-public-tracked`）。
- `src/composables/useUsageHistory.ts`（第二十四批 P2，2026-11-20）：拆出「用量趋势」的父级账本快照与刷新入口 —— 模板 ref `usageViewRef`、账本快照 `usageHistory` / `usageCurrency`、金额格式化 `fmtMoney`、时间戳格式化 `hhmm`、拉取入口 `refreshHistory()` / `refreshTodayModels()`。`App.vue` **3425 → 3401 行**，子域 56 行，棘轮基线同步下调到 3401。
- **注入形状**：宿主能力按 `getUsageHistory(days)` 函数注入；保留天数走 `getHistoryKeepDays: () => cfg.historyKeepDays` getter，读实时值、不在构造期固化（`cfg` 虽声明在前，仍按域内统一口径用 getter）。
- **import 收紧**：`pad2` 在 `App.vue` 已无消费方（仅 `hhmm` 用过），从 `./utils/format` 的 import 删除；`hhmm` 改由域文件从同一处 import。
- **父级保留的调用点**：`refreshHistory()` 六处（1290 / 1340 / 2175 / 2186 / 2544 / 2606）、`refreshTodayModels()` 五处、`usageHistory.value = []`（清除账本）、模板 `UsageView` 的 `ref="usageViewRef"` 与 props 绑定 —— 均未改一行，只是状态与函数来源换成域文件。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 191 文件 / 白名单 24 条 / `check-public-tracked`）。
- `src/composables/useModelsSnapshot.ts`（第二十五批 P2，2026-11-20）：拆出「多厂商模型」的运行时快照与刷新入口 —— `models` / `modelConfigs` / `modelsMainId` / `modelTpls` / `modelMax`、`reloadModels()`、`onModelsMainChange(id)`、`loadModelTemplates()`。`App.vue` **3401 → 3386 行**，子域 49 行，棘轮基线同步下调到 3386。
- **注入形状**：宿主能力按 `getModels` / `getModelsConfig` / `getModelTemplates` 三个函数注入，不传整个 `services`。
- **父级保留的调用点**：`codexTickNeed` 倒计时心跳（读 `models`）当时仍在父级、位置紧跟域构造之后（第二十六批已随 Codex 窗口域一并搬走）；`onMounted` 的 `loadModelTemplates()`、窗口聚焦 / 恢复备份后的 `reloadModels()`、模板 `ModelsView` 的 props 与 `@reload` / `@update:main-id` —— 均未改一行。
- **import 收紧**：`WhaleModel` / `WhaleModelRow` / `WhaleModelTemplate` 三个类型在 `App.vue` 已无消费方，从 `./types/services` 的 type import 删除。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 192 文件 / 白名单 24 条 / `check-public-tracked`）。
- `src/composables/useCodexWindows.ts`（第二十六批 P2，2026-11-20）：拆出 Codex 订阅窗口（5h / 周）的跨卡展示函数与倒计时心跳 —— `codexHasWindows` / `onCodexWindows`、`codexWinLabel` / `codexWinReset` / `codexWinPct` / `codexWinText`、`codexNow` / `codexTickNeed` 与 30s 心跳，卸载时由 `stopCodexTick()` 收口。`App.vue` **3386 → 3341 行**，子域 84 行，棘轮基线同步下调到 3341。
- **注入形状**：`hasCodexModels: () => models.value.some(...)` getter —— 读父级模型快照的实时值，本域不反向引用 `App.vue`。
- **构造顺序**：域必须放在 `useModelsSnapshot` 之后构造 —— 域内 `watch` 创建时会立刻求值 source（Vue 3 非 immediate 也取旧值），提前会踩 `models` 的 TDZ。
- **父级保留的调用点**：模板 `:codex-win-text`（模型列表行 / CodexView 两处）、`@windows="onCodexWindows"`、`onUnmounted` 的 `stopCodexTick()` —— 行为不变；`codexNow` / `codexTickNeed` / 三个子函数不再被父级使用，故不参与解构。
- **import 收紧**：`CodexWindow` / `CodexWindows` 两个类型在 `App.vue` 已无消费方，从 `./types/services` 的 type import 删除。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 193 文件 / 白名单 24 条 / `check-public-tracked`）。
- `src/composables/useTokenPrice.ts`（第二十七批 P2，2026-11-20）：拆出「用量与账本」的三条写入口 —— `onUsageModeChange`、`onTokenPriceChange` / `plainTokenPrice`（内部摊平，不导出）、`addPriceModel` / `removePriceModel`、`onHistoryKeepChange`。`App.vue` **3341 → 3296 行**，子域 96 行，棘轮基线同步下调到 3296。
- **常量留宿主**：`TOKEN_PRICE_DEFAULT` / `PRICE_MODEL_MAX` / `HISTORY_KEEP` 仍留在 `App.vue` —— [check-shared.mjs](file:///e:/Github/AI/Balance-Whale-Widget/scripts/check-shared.mjs) 直接从 `App.vue` 抠取比对，搬走要同步改抠取路径；本批改为按参数注入（`priceModelMax` / `tokenPriceDefault` / `historyKeep`）。
- **注入形状**：`cfg` 与 `patchCfg` 按值传入（二者声明均早于域构造，无 TDZ）；`refreshHistory` / `refreshTodayModels` 来自 `useUsageHistory` 域。
- **父级保留的调用点**：模板 `UsageView` 的 `@usage-mode-change` / `@token-price-change` / `@history-keep-change` / `@add-price-model` / `@remove-price-model` 与三份常量 props —— 均未改一行；`WhaleTokenPrice` 类型在 `App.vue` 已无消费方，从 type import 删除。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 194 文件 / 白名单 24 条 / `check-public-tracked`）。
- `src/composables/useSkinGallery.ts`（第二十八批 P2，2026-11-20）：拆出「自定义挂件形象」整条闭环 —— 画廊快照（`skinGallery` / `skinMeta`）、选中态（`skinPicked` / `pickedSkinned`）、缩略图（`thumbBroken` / `makeThumb` / 懒补 `backfillMissingThumbs`）、导入裁剪（`doImportSkin` / `onSkinCropConfirm` / `skinCrop` / `skinImportBusy`）、使用与随机（`doUseSkin` / `doRandomSkin` / `allSkinChoices` / `onToggleIncludeBuiltin`）、整理动作（`pickSkin` / `doUsePicked` / `doPinPicked` / `doBottomPicked` / `doRemovePicked` / `applyPickedRandom` / `doMoveSkins` / `doBatchRandom` / `doBatchSkinRandom`）、删除与回正（`doRemoveSkins` / `doRemoveSkin` / `noteSkinRemoved`）。`App.vue` **3296 → 2872 行**，子域 481 行，棘轮基线同步下调到 2872。
- **注入形状**：`services` 走 getter（`() => services`，与 `useSounds` 同款）；`cfg` / `patchCfg` / `bumpAssetRev` / `sharedSkinThumbDataUrl` 按值传入 —— 后两者是函数声明（提升），构造期取引用、运行期才调用，故不受 `assetRev`（第 1381 行）与 `fetchAsDataUrl` 的声明位置影响。
- **常量留宿主**：`BUILTIN_SKINS` / `DEFAULT_SKIN` 仍留在 `App.vue`（[check-shared.mjs](file:///e:/Github/AI/Balance-Whale-Widget/scripts/check-shared.mjs) 从那里抠取比对），改为按参数注入。
- **父级保留的调用点**：模板 `AssetsView` / `LookView` 的 props 与事件绑定（`:skin-gallery` / `:skin-meta` / `:skin-picked` / `@pick-skin` / `@refresh-skin` 等）、`applyConfig` 回填后的 `refreshSkin()`、`onDataCleared` / 清除未使用素材后的 `refreshSkin()` —— 均未改一行；`SkinGallery` / `SkinMeta` 两个类型在 `App.vue` 已无消费方，从 type import 删除。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 195 文件 / 白名单 24 条 / `check-public-tracked`）。
- `src/composables/useAssetLibrary.ts`（第二十九批 P2，2026-11-20）：拆出「自定义素材」的气泡图管理与总览 / 清除 —— 气泡图（`bubbleItems` / `bubbleFlash` / `refreshBubbles` / `doImportBubble` / `doRemoveBubble`）、总览（`hasAssets` / `skinUnused` / `soundUnused`）、清除（`doClearAssets` / `doClearUnused` 与内部的 `unusedSkinIds` / `unusedSoundRoles`）。`App.vue` **2872 → 2684 行**，子域 259 行，棘轮基线同步下调到 2684。
- **注入形状**：形象与音效两域的状态按 ref / computed 引用注入（`skinMeta` / `skinGallery` / `skinPicked` / `skinFlash` / `refreshSkin` / `soundsMeta` / `soundFlash` / `refreshSounds`），域内只读写 `.value`，不重复实现；`SOUND_ROLES` / `SOUND_ROLE_LABEL` 直接从 `composables/useSounds.ts` import（`check-shared.mjs` 比对的就是该文件，不是 `App.vue`）。
- **延迟声明**：`mediaRefreshTick` 在 `App.vue` 里声明在本域构造之后，故按回调 `bumpMediaRefresh` 注入；`bgLayerRef` 同理按 `onMediaChanged` 回调注入，避免构造期踩 TDZ。
- **测试同步**：`test/media-ui.test.mjs` 里 `assert.match(app, /unusedMedia/)` 改读 `useAssetLibrary.ts`（沿用 P2 第十九批「断言随实现搬家」的口径）。
- **import 收紧**：`BubbleMeta` / `MediaItem` / `SoundRole` 三个类型与 `SOUND_ROLES` 在 `App.vue` 已无消费方，一并删除。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 196 文件 / 白名单 24 条 / `check-public-tracked`）。
- `src/composables/useFirstRunGuide.ts`（第三十批 P2，2026-11-20）：拆出「首次运行引导」弹层整域 —— 脱敏视图（`guideSecretView` / `readGuideSecretView` 与其 watch）、弹层状态（`guideFlash` / `guideSaving` / `showGuide` / `guideReopen` / `guideSaved`）、动作（`onGuideSave` / `onGuideTest` / `onGuideSkip` / `onGuideReopen` / `onGuideBrowseSkins`）。`App.vue` **2684 → 2597 行**，子域 143 行，棘轮基线同步下调到 2597。
- **构造点后移**：状态块原先在 `cfg`（第 524 行）之前，搬入域后必须晚于 `cfg` / `patchCfg` 构造，故构造点落在原动作段的位置；`credentialsRef` / `credentialsFold` / `activeTab` / `clearSearch` / `browseSkinsTick` 均已在此之前声明。
- **行为等价**：脱敏视图的 `watch(credentialsRef, …, { immediate: true })` 随域搬移，只是求值时机从 setup 前段移到中段 —— 该段之间没有任何消费方。
- **import 收紧**：`watch` 在 `App.vue` 已无消费方，从 vue 的 import 删除。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 197 文件 / 白名单 24 条 / `check-public-tracked`）。
- `src/composables/useWidgetWindow.ts`（第三十一批 P2，2026-11-20）：拆出「挂件窗口」域的父级状态与动作 —— `widgetVisible` / `widgetTimer` / `widgetFlash` / `errDetail` / `errFlash`，`showWidget` / `hideWidget` / `resetWidgetPos` / `checkWidgetError` / `copyWidgetError`，以及随 2s 轮询走的 `widgetVisibleSync`。`App.vue` **2597 → 2544 行**，子域 89 行，棘轮基线同步下调到 2544。
- **注入形状**：只注入 `services` getter，无 cfg / 落盘依赖 —— 显隐与错误查看都是纯宿主读写，域内自持全部状态。
- **父级保留的调用点**：`taskbarPolling` 的 `widgetVisibleSync()`、`onMounted` / 回窗时的 `widgetVisibleSync()` / `checkWidgetError(true)`、`copyHotkeyCmd` / `addHotkey` 写同一个 `widgetFlash`、`WindowView` / `HelpView` 的 props 与事件绑定 —— 均未改一行。
- **import 收紧**：`Flash` 类型在 `App.vue` 已无消费方（所有 flash 都来自各域），从 `useFlash` 的 import 删除；`useFlash` 本体保留（仍注入 `useDsh`）。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 198 文件 / 白名单 24 条 / `check-public-tracked`）。
- `src/composables/useTaskbarState.ts`（第三十二批 P2，2026-11-20）：拆出「任务栏状态」的读取与文案 —— `taskbar` / `edgeName` / `taskbarSync` / `taskbarText`，只对外暴露后两者；2s 轮询仍由父级 `taskbarPolling` 与挂件显隐同频驱动。`App.vue` **2544 → 2529 行**，子域 35 行，棘轮基线同步下调到 2529。
- **构建分包整改（同批）**：[vite.config.js](file:///e:/Github/AI/Balance-Whale-Widget/vite.config.js) 增加 `manualChunks`，把 `node_modules` 全部并入 `vendor` chunk —— 主包 575.59 → 500.37 kB、新增 `vendor` 74.58 kB，框架代码与业务代码分离且框架版本不变时可复用。剩余 500.37 kB 是设置页自身业务代码，`chunkSizeWarningLimit` 上调到 600 kB 并在配置里写明理由（uTools 本地 `file://` 加载，无网络传输语义；Tab 级视图早已异步分包），保留告警以便「再涨就重新评估分包」。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移 + 分包）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` 无体积告警 / `check-file-size` 199 文件 / 白名单 24 条 / `check-public-tracked`）。
- `src/composables/usePageTheme.ts`（第三十三批 P2，2026-11-20）：拆出「视觉主题」域 —— `IS_WIN`、`applyUtoolsDark`（深浅色 / fantasy 合成）、`applyBg`（`html.bg-*` 氛围类）、`onUiModeChange`、`onBgTune`，连同 1s 深浅色轮询与 `onUnmounted` 清理一并内聚。`App.vue` **2529 → 2490 行**，子域 74 行，棘轮基线同步下调到 2490。
- **构造点**：落在 `cfg` 声明之后（原「启动应用」处）—— 域内读 `cfg.uiMode`，提前会踩 TDZ 白屏；`patchCfg` 是函数声明（提升），按值注入安全。启动时的 `applyUtoolsDark()` / `applyBg()` 仍由父级调一次，保证首帧就带正确主题类。
- **测试同步**：`test/lite-mode.test.mjs` 的主题轮询断言、`test/fantasy-hud.test.mjs` 的 `bg-*` 类断言改读 `usePageTheme.ts`（断言随实现搬家）。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 200 文件 / 白名单 24 条 / `check-public-tracked`）。
- `src/composables/useConfigApply.ts`（第三十四批 P2，2026-11-20）：拆出「配置回填」整域 —— `applyConfig`（266 行，逐字段把宿主配置写回本地 `cfg`）、`foldPrefsReady` 开关、以及只服务于回填的下班倒计时四个归一化函数（`normOffworkHm` / `normOffworkDays` / `normOffworkPayday` / `normOffworkWage`，含 `OFFWORK_WAGE_MAX`）。`App.vue` **2490 → 2214 行**，子域 353 行，棘轮基线同步下调到 2214。
- **注入形状**：同值常量按 `consts` bundle 传入（它们必须留在 `App.vue` 供 `check-shared.mjs` 抠取）；`applyUtoolsDark` / `applyBg` / `reloadModels` / `notifyViewRef` 按引用传入，域内用同名局部别名接回，回填体与搬移前逐字一致。`TABS` / `SEARCH_INDEX` / `CORE_*` / `CARD_FOLDS` / `ALERT_SOUND_ROLES` / `snapScale` / `scaleToNum` / `setFoldPrefs` 直接 import（这些常量不在 `App.vue` 里定义）。
- **闸门同步**：[check-shared.mjs](file:///e:/Github/AI/Balance-Whale-Widget/scripts/check-shared.mjs) 的 `OFFWORK_WAGE_MAX` 抠取路径改到新文件；[check-dead-settings.mjs](file:///e:/Github/AI/Balance-Whale-Widget/scripts/check-dead-settings.mjs) 的消费方文件集补入 `src/composables/*.ts`（配置键的读点随实现搬走，漏扫会把 `dshExportCred` / `dshExportNoMod` 误判成死键）。
- **测试同步**：`settings-view-cfg` / `lite-mode` / `debug-tools` 三个测试里针对 `applyConfig` 的断言改读新文件；`App.vue` 只保留「默认 cfg 对象」类断言。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 201 文件 / 白名单 24 条 / `check-public-tracked` / `check-dead-settings` 136 键）。
- `src/composables/useDataReset.ts`（第三十五批 P2，2026-11-20）：拆出「清除数据 / 恢复备份后的回显刷新」两个入口 —— `onDataCleared`（按勾选项重套配置、刷新账本 / 音效 / 形象 / 气泡图、通知背景层与媒体列表重拉）与 `onBackupApplied`（按恢复项重套配置 / 重拉账本 / 凭据脱敏视图）。`App.vue` **2214 → 2205 行**，子域 52 行，棘轮基线同步下调到 2205。
- **注入形状**：`applyConfig` 按值传入，故构造点必须在 `useConfigApply` 之后（提前会踩 TDZ，typecheck 当场报 TS2448）；其余 `credentialsRef` / `bgLayerRef` / `mediaRefreshTick` / `usageHistory` 与四个刷新入口均按引用传入，域内只读写 `.value` 或直接调用。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 202 文件 / 白名单 24 条 / `check-public-tracked` / `check-dead-settings` 136 键）。
- `src/composables/useHelpActions.ts`（第三十六批 P2，2026-11-20）：拆出「帮助类动作」三处 —— `copyHotkeyCmd` / `addHotkey`（默认参数取 `constants/commands` 的 `CMD_TOGGLE`，由域内直接 import）与 `openDoc`（只判空，协议白名单在宿主 `openExternal`）。`App.vue` **2205 → 2189 行**，子域 44 行，棘轮基线同步下调到 2189。
- **注入形状**：只注入 `services` getter 与 `widgetFlash` —— 回执与挂件显隐共用同一个消息槽（窗口卡 / 帮助卡 / 关于卡三处都写它）。
- **import 收紧**：`CMD_TOGGLE` 在 `App.vue` 已无消费方，删除该 import（`check-shared.mjs` 比对的是 `commands.ts` 与 `plugin.json`，不经 `App.vue`）。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 203 文件 / 白名单 24 条 / `check-public-tracked` / `check-dead-settings` 136 键）。
- `src/composables/useCardScroll.ts`（第三十七批 P2，2026-11-20）：拆出「卡片定位」域 —— `tabBarEl` 与其 `ResizeObserver`（实测吸顶条高度写入 `--tab-bar-h`，`onMounted` 观察 / `onUnmounted` 断开）、`scrollToCard`（按 `data-search` 滚动 + `search-flash` 闪烁，含连点重闪的 reflow 处理）、`goAssetsTab`（切「资源」Tab 后滚到背景与片头卡）。`App.vue` **2189 → 2155 行**，子域 54 行，棘轮基线同步下调到 2155。
- **注入形状**：只注入 `activeTab` 引用（`goAssetsTab` 要切 Tab），其余全是 DOM 操作与 `nextTick`，域内自持 `tabBarEl` 与观察器实例。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 204 文件 / 白名单 24 条 / `check-public-tracked` / `check-dead-settings` 136 键）。
- `src/composables/useDevCards.ts`（第三十八批 P2，2026-11-20）：拆出「开发者卡片的折叠与预读账本」—— 六个 `useFold` 实例与 `devFolds` 代理、`devStatsLoaded` 时间戳账本、`DEV_STATS_STALE_MS`、`markDevCardLoaded`、`toggleDevCard`（展开才读 / dshMarket 只读本地状态不联网）、`refreshStaleDevCards`（回窗过期重读，排除 dshMarket）。`App.vue` **2155 → 2100 行**，子域 100 行，棘轮基线同步下调到 2100。
- **构造顺序（关键）**：本域必须在 `useDsh` **之前**构造 —— `devStatsLoaded` 要作为参数注入 `useDsh`；而 `toggleDevCard` / `refreshStaleDevCards` 又需要 `useDsh` 解构出来的七个刷新函数，故按**惰性箭头**注入（`dshUsage: () => dshUsageRefresh()` 等），调用发生在挂载之后，不踩 TDZ。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 205 文件 / 白名单 24 条 / `check-public-tracked` / `check-dead-settings` 136 键）。
- `src/composables/useConfigPatch.ts`（第三十九批 P2，2026-11-20）：拆出「配置写入与失败回执」—— `saveFail`（常驻失败条状态）、`patchCfg`（写盘失败重试一次 → 仍失败则回读 `applyConfig` 回滚）、`retrySaveCfg`（只重放最后一次改动，先给按钮可见的「正在试」状态）。`App.vue` **2100 → 2062 行**，子域 68 行，棘轮基线同步下调到 2062。
- **构造顺序（关键）**：`patchCfg` 被 `useDsh` / `useSounds` / 形象与素材两域**按值**注入，故构造点必须排在它们之前 —— 落在「配置保存回执」段（`cfg` 之前、`useDisplayManager` 之前）；`applyConfig` 反向按惰性箭头注入（它在本行之后才构造），两者不构成环。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 206 文件 / 白名单 24 条 / `check-public-tracked` / `check-dead-settings` 136 键）。
- `src/composables/usePolling.ts`（第四十批 P2，2026-11-20）：把通用轮询器从 `App.vue` 中段抽成独立模块 —— `start` 幂等（先停再起）、`stop` 可重复调用、页面隐藏时跳过本轮。原先是「定义在 `App.vue`、以参数下传给 `useDsh`」的形态，抽出后两边引同一份实现，注入方式不变。`App.vue` **2062 → 2053 行**，子域 17 行，棘轮基线同步下调到 2053。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 207 文件 / 白名单 24 条 / `check-public-tracked` / `check-dead-settings` 136 键）。
- `src/constants/config-defaults.ts`（第四十一批 P2，2026-11-20）：把 `cfg` 的出厂默认值整段（196 行，约 120 个字段，含逐字段「为什么是这个默认值」注释）沉到 `createDefaultConfig(consts)` —— 纯数据工厂，每次调用返回全新对象，`App.vue` 侧仍是 `reactive(createDefaultConfig({...}))`，嵌套对象（`alertVols` / `tokenPrice` / `bubble`）实例语义不变。`App.vue` **2053 → 1864 行**，新模块 230 行，棘轮基线同步下调到 1864。
- **常量留宿主**：`LOW_ALERT_DEFAULT` / `SCROLL_GAP_DEFAULT` / `SNAP_RATIO_DEFAULT` / `DEFAULT_SKIN` / `TIMER_*` / `DEFAULT_DSH_PORT` / `TOKEN_PRICE_DEFAULT` / `HISTORY_KEEP` 仍定义在 `App.vue`（`check-shared.mjs` 从这里抠取），按 bundle 注入工厂。
- **测试同步**：`settings-view-cfg` 的「默认值」断言、`lite-mode` 的 `menuBtn/liteMode` 默认值断言、`debug-tools` 的 `debugTools` 默认值断言改读新文件；「回填」断言仍读 `useConfigApply.ts`。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 两条仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 208 文件 / 白名单 24 条 / `check-public-tracked` / `check-dead-settings` 136 键）。

**P2 收尾（2026-11-20）**

- 现状：`App.vue` **1864 行**（脚本 1082 / 模板 780），`src/composables/` 34 个域文件，`src/constants/config-defaults.ts` 存 cfg 出厂默认值。剩余脚本基本是**装配层** —— `onMounted` / `onUnmounted` 的生命周期接线、`useDsh` 的扁平解构、深链导航与回窗刷新；再往下拆会把「谁在什么时候调谁」打散到多个文件，反而更难读。
- 下一步若还要瘦 `App.vue`，只剩模板（780 行，顶栏 + 各卡 props/事件）。那是「抽组件」而非「搬域」，属另一类改动，需单独评估（组件契约、props 数量、搜索索引生成脚本都会受影响）。
- **搬域的固定套路**（后续照此办理，可少踩坑）：
  1. 先 grep 目标符号在 `App.vue` 之外的所有消费点，确认哪些必须解构回父级、哪些只域内用。
  2. 构造点排序看「按值注入 vs 惰性箭头」：被别的域按值取用的（`patchCfg`、`devStatsLoaded`）必须最早就位；只被调用时取用的（`applyConfig`、dsh 各刷新函数）一律用惰性箭头，避免 `TS2448`。
  3. 带同值副本的常量留在 `App.vue`（`check-shared.mjs` 从那里抠取），按 bundle 注入；确需搬走时同步改抠取路径。
  4. 静态断言测试随实现搬家（`read(...)` 的目标文件改掉），不要为了让旧断言继续通过而在父级留死代码。
  5. 收尾四道闸门 + 仓库闸门（含 `check-dead-settings`：新增 `src/composables/*.ts` 的读点已在扫描面内）。

**views 层第一刀：`src/composables/useSkinOrganizeMenu.ts`（第四十二批 P2，2026-11-20）**

- 从 [AssetsView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/AssetsView.vue) 搬出「形象卡头『整理』面板」整域 —— `rndMenu` / `rndPanelPos` / `closeRndMenu` / `toggleRndMenu`（视口钳制定位）、随机池口径 `randomSkinPool` / `poolBuiltinNote` / `pickedVisible` / `randomMode` / `randomChoices`，以及三个文档级关闭监听（点外部 / 滚动 / Esc）与 `onMounted` / `onUnmounted` 注册解绑。`AssetsView.vue` **2373 → 2306 行**（闸门 `countLines` 口径），子域 112 行，棘轮基线同步下调到 2306。
- **注入形状**：只注入三个 getter（`getGallery` / `getCfg` / `getPicked`）—— 域内不反向引用 `AssetsView`，也不持有素材状态；`randomMode` 模板未直接消费，故不参与解构（`no-unused-vars` 强制）。
- **为什么选这一域**：纯 script 域，无模板与样式改动，风险低于整卡抽组件；`MediaCard.vue` / `SharedSoundsPanel.vue` 已是本文件抽组件的先例，但抽组件要重议 props 契约，属另一类改动。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 212 文件 / 白名单 24 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。

**views 层第二刀：`src/composables/useAssetsPack.ts`（第四十三批 P2，2026-11-20）**

- 从 [AssetsView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/AssetsView.vue) 搬出「素材包」整段 —— `assetsPack` / `assetsPicks` / `assetsConfirm` / `assetsAnyItem` 四个状态与 `doExportAssets` / `doPickAssets` / `doApplyAssets`（二次确认）/ `doCancelAssets` 四个动作，连同三个清单名 computed 与 `packLine` / `roleLabelOf` 两个文案工具。`AssetsView.vue` **2306 → 2220 行**（闸门 `countLines` 口径），子域 129 行，棘轮基线同步下调到 2220。
- **注入形状**：`getServices`（宿主能力）、`flash`（概览卡消息槽，与「打开目录」共用）、`isBusy`（父级的 `assetsBusy` 重入保护）、`onApplied`（导入成功后派发三张卡重拉）—— 域内不反向引用 `AssetsView`。`SOUND_ROLE_LABEL` 直接 import 自 `useSounds.ts`（与视图内同值副本同源，避免再抄一份）。
- **模板写入语义已核**：`@change="assetsConfirm = false"` 这类模板赋值，在解构自 composable 的 `ref` 上由编译器生成 `_e.value = !1`（查产物 chunk 确认），不是覆盖 setup 绑定，行为与搬移前一致。
- **import 收紧**：`AssetsApplyResult` / `AssetsExportResult` / `AssetsPreviewResult` 三个类型在视图内已无消费方，从类型 import 删除。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 213 文件 / 白名单 24 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。

**views 层第三刀：`src/composables/useSharedSounds.ts`（第四十四批 P2，2026-11-20）**

- 从 [AssetsView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/AssetsView.vue) 搬出「可下载音效」段的清单与试听通道 —— `sharedSoundList` / `sharedSoundItems` / `sharedSoundInstalledItems` / `sharedSoundsRef` 四个状态、剩余量两个 computed（`sharedSoundRemainBytes` / `sharedSoundRemainCount`）、`doDownloadAllSounds` / `refreshSharedSounds` / `doPreviewSharedSound` / `stopSharedPreviewAudio` 四个动作，连同试听音频实例与 `onUnmounted` 停播一并内聚。`AssetsView.vue` **2220 → 2150 行**（闸门 `countLines` 口径），子域 116 行，棘轮基线同步下调到 2150。
- **注入形状**：`getServices` / `flash` / `expandDownloads`（一键下载前先展开本段）/ `onMeta`（池段勾了哪些实播槽位回传父级）/ `getVolume`（试听音量现取 `cfg.vol`）—— 域内不反向引用 `AssetsView`；`SOUND_ROLES` 直接 import 自 `useSounds.ts`。
- **父级保留**：`removeConfirmId` / `needDeleteConfirm`（全组删除共用的二次确认）留在视图 —— 它同时服务形象 / 气泡图 / 槽位音效段，不属于本域。
- **测试同步**：`test/media-ui.test.mjs` 的「一键下载执行体」断言改读新文件，视图侧改断言 `ref="sharedSoundsRef"` 绑定仍在。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 214 文件 / 白名单 24 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。

**views 层第四刀（三域同批）：`useDownloadProgress` / `useAssetsFolds` / `useAssetsStats`（第四十五批 P2，2026-11-20）**

- 从 [AssetsView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/AssetsView.vue) 一次搬出三个自洽域，`AssetsView.vue` **2150 → 1994 行**（闸门 `countLines` 口径），棘轮基线同步下调到 1994：
  - [useDownloadProgress.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useDownloadProgress.ts)（77 行）：下载进度轮询整段 —— 250ms 轮询、终态留 8s、时钟容差 2s、清场定时器与卸载清理，注入 `getServices`。启动仍由视图 `onMounted` 调 `dlTickStart`，保持「先重拉清单、再起轮询」的既有顺序。
  - [useAssetsFolds.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useAssetsFolds.ts)（94 行）：素材包折叠 + 五张资源卡的折叠态（走 `useFold`）+ 搜索态覆盖 + 两张下载段的第二层折叠 + 「我的素材」分区判定，注入 `getSearchActive` / `cardOn` / `getPinned`。
  - [useAssetsStats.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useAssetsStats.ts)（110 行）：段数 / 体积 / 未使用计数 / 时间文案 + 媒体库只读快照，注入 8 个只读 getter。
- **构造点排序**：`useDownloadProgress` 前移到 `services` 之后（`dlTickStart` 要按值传给 `useSkinDownloads`）；`useAssetsFolds` 落在 `useSkinDownloads` 之前（`openDl` 按值注入）；`useAssetsStats` 落在 `useSharedSounds` 之后（依赖共享角色 / 共享音效两张清单）。
- **测试同步**：`test/media-ui.test.mjs` 的 `unusedMediaIds` 断言改读 `useAssetsStats.ts`，视图侧保留 `unusedCount` / `hasAnyAssets` 的模板接线断言。
- **import 收紧**：`useFold` / `reactive` / `pad2` / `DownloadProgress` / `MediaItem` 在视图内已无消费方，一并删除。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 217 文件 / 白名单 24 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。

**views 层第五刀（三域同批）：`useSoundSlots` / `useSkinDragSort` / `useSkinPackHints`（第四十六批 P2，2026-11-20）**

- 从 [AssetsView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/AssetsView.vue) 再搬出三个自洽域，`AssetsView.vue` **1994 → 1885 行**（闸门 `countLines` 口径），棘轮基线同步下调到 1885：
  - [useSoundSlots.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useSoundSlots.ts)（120 行）：六槽位的段 / 名字查询、共享库候选面板（关键词筛选、展开态、试听态）与 `applySharedRoles` 落盘收尾。构造点在 `useSharedSounds` 之后（要读已下载清单与重拉入口）。
  - [useSkinDragSort.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useSkinDragSort.ts)（55 行）：画廊拖拽三态与落点换算，算完把「移动哪张到第几位」交给父级 `emit('move-skins')`。
  - [useSkinPackHints.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useSkinPackHints.ts)（69 行）：自定义下载源开关、三种「正在用的形象缺失」判定与「改用默认」落点。构造点在 `useSkinDownloads` 之后（要读两批可下载清单）。
- **留在视图的**：`doPreviewSound` / `doImportSound` / `doRemoveSound` 三个薄转发（`doRemoveSound` 依赖跨域共用的二次确认）、`SKIN_PACK_PREFIX_MAX` 常量、`needDeleteConfirm`、素材目录与生命周期接线。
- **测试无需改动**：模板里的 `soundPickOpen` / `draggingId` / `skinInUseMissing` 等名字仍由解构接回，既有静态断言全部原样通过；产物 chunk 已核 `soundPickOpen` 的模板写入编译为 `.value`。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 220 文件 / 白名单 24 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。

**views 层第六刀（AccelView 三域同批）：`useGhAccelOps` / `useGhAccelIpTable` / `useGhAccelSources`（第四十七批 P2，2026-11-20）**

- 从 [AccelView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/AccelView.vue)（GitHub 加速整卡）搬出三个域，`AccelView.vue` **1777 → 1365 行**（闸门 `countLines` 口径），棘轮基线同步下调到 1365：
  - [useGhAccelOps.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useGhAccelOps.ts)（124 行）：操作日志清单 / 500ms 轮询 / 实时步骤文案 / 清空，含 `visibilitychange` 监听与卸载清理。
  - [useGhAccelIpTable.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useGhAccelIpTable.ts)（131 行）：IP 表本地草稿（随配置回推重灌）、保存、逐条校验、清除不可用与行增删；离开帮助 Tab 清校验结论的 watch 一并搬入。
  - [useGhAccelSources.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useGhAccelSources.ts)（283 行）：三来源开关、社区源表顺序推导（`splitOrder` / `chainSrcSet`）、渲染行表、自定义源增删 / 启用 / 上下移。
- **构造点排序**：三域都排在 `api` 之后 —— 日志域先建（清日志要回刷来源追踪）；IP 表域再建（校验动作要用日志域的 `pullGhAccelOps` 与状态域的 `ghPendingStart/End`）；来源域最后（无其它域依赖）。
- **留在视图的**：开关意图与 UAC 写入编排（`toggleGhAccel` / `doReapplyGhAccel` / `doRefreshGhAccelIps` / 探测 / 状态卡 / 60s 表龄心跳）—— 这些是跨域编排与真实副作用，不属于任一可搬域。
- **测试无需改动**：`test/lite-mode.test.mjs` 的 60s 心跳断言仍命中视图（该段未搬）；既有静态断言全部原样通过；产物 chunk 已核 `ghAccelNewSrc` 的 v-model 编译为 `ne.value=s`。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 223 文件 / 白名单 24 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。

**views 层第七刀（UsageView + FocusView 五域同批）：`useUsageLedgerDetail` / `useUsageTodayModels` / `useUsageCalibrate` / `useTodoRemind` / `useTodoUndo`（第四十八批 P2，2026-11-21）**

- 从 [UsageView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/UsageView.vue) 搬出三个域，**992 → 869 行**：
  - [useUsageLedgerDetail.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useUsageLedgerDetail.ts)（86 行）：账本明细展开取数、区间截取、条目级筛选、当天展开态与时间 / 金额文案。
  - [useUsageTodayModels.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useUsageTodayModels.ts)（76 行）：今日模型占比的拉取、加载态、模型名标注与占比换算。
  - [useUsageCalibrate.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useUsageCalibrate.ts)（72 行）：余额变动回显、累计已用、校准输入 / 回执 / 提交。
- 从 [FocusView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/FocusView.vue) 搬出两个域，**877 → 767 行**：
  - [useTodoRemind.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useTodoRemind.ts)（119 行）：四种提醒频次、周几、时刻换算与收起态摘要。
  - [useTodoUndo.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useTodoUndo.ts)（50 行）：删除撤回条的生命周期（8 秒倒计时 / 悬停暂停 / 卸载清理）。
- **留在视图的**：UsageView 的额度口径 / 趋势图适配 / 本月汇总 / CSV 导出导入 / `applyHistory` 回填编排；FocusView 的待办 CRUD / 编辑态 / 计时方式 / 行内折叠 / 订阅推送。
- **测试同步**：`todo-row-fold` / `remind-time-clear` / `todo-undo` / `focus-today-view` 四处源码断言随实现改读对应 composable；模板接线断言仍读视图。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 228 文件 / 白名单 24 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。

**组件层第一刀（BubbleModPanel 四域同批）：`useBubbleDragSort` / `useBubbleLib` / `useBubblePreviewModel` / `useBubbleModuleFields`（第四十九批 P2，2026-11-21）**

- 从 [BubbleModPanel.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/components/BubbleModPanel.vue) 搬出四个域，**1274 → 980 行**（闸门 `countLines` 口径），棘轮基线同步下调到 980：
  - [useBubbleDragSort.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useBubbleDragSort.ts)（130 行）：三态拖起、五种落点判定、末尾空白区与高亮样式。
  - [useBubbleLib.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useBubbleLib.ts)（46 行）：模块库存 / 取 / 删，lib 数组仍由父级持有。
  - [useBubblePreviewModel.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useBubblePreviewModel.ts)（105 行）：行草稿压平、示例值替换、图片 / 随机句 / 峰谷样式。
  - [useBubbleModuleFields.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useBubbleModuleFields.ts)（149 行）：样式 / 数值 / 文本 / 勾选 / 内容字段空值防抖 / 句池 / 取图下标。
- **留在视图的**：行草稿 `rows` 与 `push`（所有域的落盘出口）、`say` / `flash`、模块展开态、行增删 / 移动、展示辅助文案、A/B 侧切换、问号说明。
- **注入形状**：四个域都只收 `getRows` / `getBubbles` / `push` / `say` / `clearMsg` 之类薄 getter，域内不反向引用组件；`labelOf: modLabel` 依赖函数声明提升，构造顺序安全。
- **测试无需改动**：既有 1820 条测试全部原样通过（组件内实现未被源码断言覆盖）。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 232 文件 / 白名单 24 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。

**组件层第二刀（DisplayManager 三域 + BubbleModPanel 展示辅助）：`useDisplayRules` / `useDisplayDragSort` / `useDisplayFoldDefaults` / `useBubbleDisplay`（第五十批 P2，2026-11-21）**

- 从 [DisplayManager.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/components/DisplayManager.vue) 搬出三个域，**892 → 675 行**（已低于 700 行默认上限，白名单条目按棘轮规则**整条删除**，白名单 24 → 23 条）：
  - [useDisplayRules.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useDisplayRules.ts)（159 行）：显隐 / 锁定判定、置顶名次与优先排序、汇总计数、整组显示与勾选动作。
  - [useDisplayDragSort.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useDisplayDragSort.ts)（128 行）：拖起 / 落点 / 跨区拦截与写回 `cardOrder` / `pinnedCards`。
  - [useDisplayFoldDefaults.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useDisplayFoldDefaults.ts)（41 行）：折叠键映射、模板默认值回落与记忆总开关。
- 从 [BubbleModPanel.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/components/BubbleModPanel.vue) 再搬出展示辅助域，**980 → 949 行**：
  - [useBubbleDisplay.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useBubbleDisplay.ts)（59 行）：模块名 / 行内摘要 / 选项表 / 行计数。
- **留在视图的**：DisplayManager 的搜索过滤与列表顺序（`cardsOf` / `shownTabs` / `sortPinnedFirst` 调用点）、Tab 首尾可用性、重置与 Esc 关闭；BubbleModPanel 的行草稿与 `push`、模块展开态、行增删移动、A/B 侧与问号说明。
- **构造点排序**：规则域紧跟 `emit` 构造（`visibleTabKeys` 与列表都用它的 `tabOff` / `sortPinnedFirst`）；拖拽域在 `kw` 之后；折叠域无依赖。BubbleModPanel 的 `labelOf` 改为惰性箭头（展示域在模块库之后构造，按值传会踩 TDZ）。
- **测试无需改动**：既有 1820 条测试原样通过；棘轮测试要求「达标即删条目」，DisplayManager 条目已按规则移除。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 236 文件 / 白名单 23 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。

**组件层第三刀（BubbleModPanel 行草稿 + AccelView 状态卡）：`useBubbleRows` / `useGhAccelStatus`（第五十一批 P2，2026-11-21）**

- [useBubbleRows.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useBubbleRows.ts)（75 行）：`modules[] ↔ 二维行`、落盘回抛 `push`、模块展开态与行增删移动；[BubbleModPanel.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/components/BubbleModPanel.vue) **949 → 911 行**。
- [useGhAccelStatus.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useGhAccelStatus.ts)（129 行）：消息槽 / 防重入 / 表龄心跳 / hosts 实际状态 / 冲突 / 探测 / 待办文案 / 折叠态；[AccelView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/AccelView.vue) **1365 → 1275 行**。
- **构造点**：`useBubbleRows` 最先建（`flash` / `say` 提到它之前）；`useGhAccelStatus` 在 `useGhAccelOps` 之前（后者的 `refreshTrace` 要用状态域的 `ghAccelTrace`）。
- **测试同步**：`test/lite-mode.test.mjs` 的 60s 表龄心跳断言改读 `useGhAccelStatus.ts`，无用的 `accelView` 变量一并删除。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。

**组件层第四刀（AssetsView 动作 / 目录 + BubbleModPanel 侧切换）：`useSkinActions` / `useAssetsDataDirs` / `useBubbleDisplay` 扩域（第五十二批 P2，2026-11-21）**

- [useSkinActions.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useSkinActions.ts)（82 行）：随机 / 选中 / 删除的薄转发与删除确认悬停说明；二次确认与画廊当前项由视图惰性注入。
- [useAssetsDataDirs.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useAssetsDataDirs.ts)（45 行）：素材目录路径展示与「打开目录」，并持有被素材包域复用的消息槽。
- [useBubbleDisplay.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useBubbleDisplay.ts) 扩出 A/B 侧切换与问号说明（`sideCount` / `curSide` / `help` / `toggleHelp`）。
- [AssetsView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/AssetsView.vue) **1885 → 1824 行**；BubbleModPanel **911 → 908 行**。
- **测试无需改动**：既有 1820 条测试原样通过。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 240 文件 / 白名单 23 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。

**组件层第五刀（AccelView 写入编排 + AssetsView 删除确认）：`useGhAccelActions` / `useDeleteConfirm`（第五十三批 P2，2026-11-21）**

- [useGhAccelActions.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useGhAccelActions.ts)（248 行）：开关意图、开 / 关 hosts、重新写入、刷新 IP 表、连通性检测与自动预演；所有真实副作用（UAC / 写 hosts / 联网 / 探测）集中在这一域，状态 / IP 表 / 来源 / 日志由各自域注入。[AccelView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/AccelView.vue) **1275 → 1092 行**。
- [useDeleteConfirm.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useDeleteConfirm.ts)（35 行）：资源页共用的删除二次确认（`peeking` 只读属性随函数返回，`onUnmounted` 清定时器）。[AssetsView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/AssetsView.vue) **1824 → 1806 行**，视图侧不再需要 `onUnmounted`。
- **构造点**：写入编排在来源 / IP 表 / 日志域之后构造（要注入 `ips` / `tableDirty` / `verify` / `srcAllOff` / `pullOps`），`refreshStatus` 用惰性箭头指向视图的 `refreshGhAccel`。
- **测试无需改动**：既有 1820 条测试原样通过。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 242 文件 / 白名单 23 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。

**组件层第六刀（NotifyView 提醒域）：`useNotifyAlerts`（第五十五批 P2，2026-11-21）**

- [useNotifyAlerts.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useNotifyAlerts.ts)（166 行）：四类提醒开关联动、提醒音三态音量（跟随 / 独立）、提醒文案编辑与整份保存 / 恢复默认、音量折叠摘要与「未保存」基线。
- [NotifyView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/NotifyView.vue) **511 → 424 行**（本就不在棘轮名单内，属结构一致性收益）；`syncAlertsBaseline` 仍由 `defineExpose` 暴露，只是实现随域搬走。
- **留在视图的**：卡级折叠与摘要、计时到点渠道判定、SMTP 子块接线与「测试通知」。
- **测试无需改动**：既有 1820 条测试原样通过。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 243 文件 / 白名单 23 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。

**类型层第一刀（`services.d.ts` 按域拆分）：`src/types/services/*.d.ts` + 聚合入口（第五十六批 P2，2026-11-21）**

- [services.d.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/types/services.d.ts) **2606 → 25 行**：只剩 20 条 `export *` 聚合，设置页与 composables 的 `import ... from '../types/services'` 路径与导出名零改动。棘轮条目按规则整条删除（白名单 23 → 22 条）。
- 域文件（`src/types/services/`，20 个）：`bubble`（100）/ `config`（246）/ `models`（135）/ `codex`（42）/ `secrets`（59）/ `usage`（91）/ `system`（32）/ `todo-focus`（94）/ `sounds`（43）/ `skins`（77）/ `packs`（115）/ `media`（77）/ `bubbles`（37）/ `gh-accel`（122）/ `backup`（62）/ `dsh-inspect`（186）/ `dsh-config`（270）/ `dsh-market`（303）/ `dsh-status`（126）/ `services-api`（550，`WhaleServices` 门面 + `Window.services` 全局声明）。
- **切分口径**：按「一次功能改动的落笔范围」切，不按类型名后缀切 —— 配置里的 `alerts` / `tokenPrice` 留在 `config`，凭据与自测结果合成 `secrets`，dsh 的读 / 写 / 市场 / 运行态分四片。
- **依赖方向（无环）**：`config → bubble / models`、`models → codex`、`secrets → config`、`packs → sounds`、`services-api → 各域 + services-domain`。`services-domain.d.ts` 原先从聚合入口 `./services` 取 dsh 类型，拆分后会与 `services-api` 成环，已改为直接引 `./services/dsh-{config,inspect,market,status}`。
- **核对**：脚本比对拆分前后导出名集合 —— 152 个，缺失 / 多出 / 重复均为 0；首跑 lint 揪出两条只出现在注释里的 import（`SharedSoundItem` / `DshMarketPlugin`），已删。
- **测试同步**：`test/focus-log-view.test.mjs` 的「FocusSession 类型仍保留」源码断言随类型改读 `src/types/services/todo-focus.d.ts`（断言语义不变）。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯类型声明搬移，运行时零改动）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1817 pass / 3 skipped / build `✓ built` / `check-file-size` 263 文件 / 白名单 22 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。

**preload 层第一刀（diagnostics 纯函数层）：`diagnostics-pure.js`（第五十七批 P2，2026-11-21）**

- [diagnostics.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/diagnostics.js) **836 → 673 行**（低于 700 行默认上限，白名单条目按棘轮规则整条删除，22 → 21 条）。
- 新增 [diagnostics-pure.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/diagnostics-pure.js)（199 行，零依赖叶子）：`markOf` / `severestLevel` / `severityOf` / `orderResults` 四个结果分档函数，`scanPatchLines`（C3）/ `extractPatchIds`（C2）/ `scanSettingsYaml`（C4）三个行级扫描函数。
- **切分口径**：只搬「吃字符串 / 结果对象、不读盘、不探测、不 require 宿主能力」的纯函数；C4 的 `scanSettingsYaml` 是从 `detect` 的内联循环原样抽出的（文件读取、「无 settings.yaml（跳过）」与 summary 文案留在 `diagnostics.js`，那里才知道「文件不存在」与「读失败」的区别）。
- **依赖方向**：`diagnostics-pure` 零 require，仅被 `diagnostics` 引用；`diagnostics.js` 顶层解构引入后**原样再导出**，外部调用点与既有断言零改动。另加一条「再导出必须是同一引用」的断言，防止两处各持一份、改了一边另一边静默不动。
- **测试**：`test/diagnostics.test.mjs` 新增 `scanSettingsYaml` 四态（顶层键计数 / Tab / 漏冒号 / 空文件兜底）与同引用断言；该文件 48 条全 PASS，全量 1822 条（1819 pass / 3 skipped / 0 fail）。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1819 pass / 3 skipped / build `✓ built` / `check-file-size` 264 文件 / 白名单 21 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。

**preload 层第二刀（dsh-dump 纯解析层）：`dsh-dump-parse.js`（第五十八批 P2，2026-11-21）**

- [dsh-dump.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/dsh-dump.js) **774 → 344 行**（低于 700 行默认上限，白名单条目整条删除，21 → 20 条）。
- 新增 [dsh-dump-parse.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/dsh-dump-parse.js)（465 行，零依赖叶子）：`stripAnsi` / `parseSectionHead` / `shortSource` / `parseDump` / `buildLayers` / `diffTrees` / `entriesOf` / `indexEntries` / `parseDshWarnings` / `parseSkipWarnings` / `normPkgName` / `sectionBundles` / `seenInTree`。
- **切分口径**：只搬「吃字符串 / 解析结果、不 spawn、不读缓存、不 require 宿主能力」的纯解析；`dsh-dump.js` 只剩子进程（`run` / `dumpEffective` / `dumpDefault`）、编排（`collectDshDump` / `summarizeDump`）、生效判定（`verifyActivation`）与磁盘缓存。
- **依赖方向**：`dsh-dump-parse` 零 require，仅被 `dsh-dump` 引用；`dsh-dump.js` 顶层解构引入后原样再导出，外部调用点与既有断言零改动。新增「再导出必须是同一引用」与 `normPkgName` / `seenInTree` 三源命中两条断言。
- **测试**：`test/dsh-dump.test.mjs` 75 条全 PASS（新增 2 条）；全量 1824 条（1821 pass / 3 skipped / 0 fail）。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1821 pass / 3 skipped / build `✓ built` / `check-file-size` 265 文件 / 白名单 20 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。

**preload 层第三刀（api 模型纯解析层）：`model-parse.js`（第五十九批 P2，2026-11-21）**

- [api.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/api.js) **851 → 694 行**（低于 700 行默认上限，白名单条目整条删除，20 → 19 条）。
- 新增 [model-parse.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/model-parse.js)（190 行）：`pickPath` / `pathNum` / `normResetAt` / `modelMoney` / `modelAuthHeaders` / `resolveModelUrl` / `modelBusinessError` / `quotaWindow` / `parseModelQuota` / `normStateWindows` / `normStateCodexWindows`。
- **切分口径**：只搬「吃响应体 / 配置对象、不发请求、不写状态」的纯解析；`fetchModelJson` / `parseModelBalance` / `parseModelCodex` / `fetchModelBalance` / `notifyModelLow` / `getModelsPayload` 与批量刷新仍在 `api.js`。
- **依赖方向**：`model-parse` 只 require `constants` 的 `MODEL_MONEY_PREFIX`，仅被 `api` 引用并原样再导出；`MODEL_MONEY_PREFIX` 随之从 api 的 constants 解构里删除（`no-unused-vars` 是防线）。
- **测试**：`test/api.test.mjs` 新增「再导出同一引用」与 `normResetAt` / `quotaWindow` 边界；该文件 31 条全 PASS，全量 1828 条（1825 pass / 3 skipped / 0 fail）。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1825 pass / 3 skipped / build `✓ built` / `check-file-size` 267 文件 / 白名单 18 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。

**preload 层第四刀（market-compat 纯字符串解析）：`market-parse.js`（第六十批 P2，2026-11-21）**

- [market-compat.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/settings/market-compat.js) **734 → 684 行**（低于 700 行默认上限，白名单条目整条删除，19 → 18 条）。
- 新增 [market-parse.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/settings/market-parse.js)（68 行，零依赖叶子）：`tailLines`（长输出只留尾部，pnpm 关键报错在末尾）/ `parseAllowBuilds`（从 `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED` 原文抠出带 commit hash 的 key 与 yaml 路径）。
- **切分口径**：只搬纯字符串解析；`runPnpmWithCompat`（会起进程）与 `cleanupPatchRows`（会写 patch 文件）留在 `market-compat`。
- **依赖方向**：`market-parse` 零 require，仅被 `market-compat` 引用并原样再导出；`settings` 门面仍是「(...a) => 域函数(...a)」的薄转发，不是同一引用，故测试断言「新模块解析结果与门面一致」而非引用相等。
- **测试**：`test/settings-allowbuilds.test.mjs` 新增直载新模块的口径一致性断言；该文件 49 条全 PASS，全量 1828 条（1825 pass / 3 skipped / 0 fail）。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1825 pass / 3 skipped / build `✓ built` / `check-file-size` 267 文件 / 白名单 18 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。

**preload 层第五刀（market-write 安装预检单据）：`market-plan.js`（第六十一批 P2，2026-11-21）**

- [market-write.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/settings/market-write.js) **735 → 675 行**（低于 700 行默认上限，白名单条目整条删除，18 → 17 条）。
- 新增 [market-plan.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/settings/market-plan.js)（93 行）：`planInstall(o, base)` —— dryRun 时判断「装没装 / 是否已是最新 / 要不要走精确重装」，并组装 `hostCompat` / `hostIncompatible` / `hostForced` 与下一步命令文案。
- **切分口径**：只搬 dryRun 的单据组装；上下文归一、`globalDsh` 告警、兼容闸与真写编排仍在 `market-write`。新模块不写盘、不起进程、不建快照。
- **依赖方向**：`market-plan` 是工厂，`dsh` / `dshMarket` / `enforceHostCompat` / `hostBlockedResult` / `realizedOf` / `hostCompatView` 由 `market-write` 在工厂求值期按位置注入（惰性代理不在求值期访问属性）；不 require 同层工厂、不 require 上级 dsh。
- **测试**：`test/settings-allowbuilds.test.mjs` 新增「工厂可独立加载并返回 planInstall」；该文件 50 条全 PASS，全量 1829 条（1826 pass / 3 skipped / 0 fail）。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1826 pass / 3 skipped / build `✓ built` / `check-file-size` 268 文件 / 白名单 17 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。

**设置页层第一刀（气泡纯参数层）：`src/bubble/bubble-metrics.js`（第六十二批 P2，2026-11-21）**

- [bubble-render.js](file:///e:/Github/AI/Balance-Whale-Widget/src/bubble/bubble-render.js) **705 → 680 行**（低于 700 行默认上限，白名单条目整条删除，17 → 16 条）。
- 新增 [bubble-metrics.js](file:///e:/Github/AI/Balance-Whale-Widget/src/bubble/bubble-metrics.js)（46 行）：`THEMES`（四套配色）/ `BUBBLE_STYLE_CLASS` / `BUBBLE_FONT` / `FONT_TIERS` / `FIT_W` / `FIT_H` / `FIT_HARD_MIN`，外加各常量原有的「为什么是这个数」注释。零 import、不碰 DOM。
- **切分口径**：只搬常量与常量自身的注释；渲染函数、`fitRowOverflow` 等逻辑一律留在渲染器。渲染器 `import { … } from './bubble-metrics.js'` 后 `export { THEMES, BUBBLE_STYLE_CLASS, BUBBLE_FONT, FONT_TIERS }` 原样再导出，**esbuild 入口与全局 `window.BubbleRender` 不变**，设置页与挂件页调用点零改动。
- **副本校验同步（关键）**：[check-shared.mjs](file:///e:/Github/AI/Balance-Whale-Widget/scripts/check-shared.mjs) 的三条气泡校验（`BUBBLE_FONT` ↔ CSS 四条 font-size、`THEMES.default` ↔ CSS 变量兜底、`/ 1026` 注释 ↔ `--dshw-u`）取数路径改指 `BUBBLE_METRICS`，marker 补 `export ` 前缀（新文件里常量是导出的）。不一起改会两侧都取不到值、校验静默失效。
- **测试**：`test/check-shared.test.mjs` 新增一条结构用例，钉住「三条校验指向 metrics 文件、不得指回渲染器、marker 带 export 前缀」；`test/offwork-render.test.mjs` 的两条都是行为断言（建 DOM 三行 / `applyLines` 一起隐藏），仍读渲染器，只补了注释。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移，数值一字未改）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1830 条 1827 pass / 3 skipped / 0 fail / build `✓ built` / `check-file-size` 269 文件 / 白名单 16 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。

**设置页层第二刀（两份样式表按段拆分）：`src/styles/main|app/*.css`（第六十三批 P2，2026-11-21）**

- [main.css](file:///e:/Github/AI/Balance-Whale-Widget/src/main.css) **1167 → 15 行**、[app.css](file:///e:/Github/AI/Balance-Whale-Widget/src/app.css) **1665 → 16 行**（两个入口都只剩头注释 + `@import` 清单，白名单条目整条删除，16 → 14 条）。
- 新增 `src/styles/main/` 10 段：`01-theme`（390）/ `02-buttons`（79）/ `03-chart`（115）/ `04-buttons-row`（25）/ `05-actions-row`（14）/ `06-modal-mask`（26）/ `07-scrollbar`（92）/ `08-flash`（18）/ `09-card-base`（204）/ `10-form`（196）；`src/styles/app/` 11 段：`01-shell-tabs`（150）/ `02-search`（165）/ `03-dsh-diagnose`（132）/ `04-dsh-patch`（133）/ `05-dsh-isolate`（91）/ `06-backup`（142）/ `07-market`（464）/ `08-dsh-buttons`（72）/ `09-result-notes`（112）/ `10-guide-tests`（104）/ `11-stats-focus`（99）。
- **切分口径**：只在「花括号深度 0 的条目边界」下刀（整条规则 / `@media` / `@keyframes`），段首块注释随规则一起搬，段内规则一条不改。回放校验把新段按 `@import` 顺序拼回去，与原文**逐字比对通过**（app 侧 32304 个非空白字符完全一致）。
- **级联顺序即优先级**：`@import` 清单顺序 = 拆分前写在一个文件里的顺序，别随手重排（`09-card-base` 里 `.card` 基类要压在后续各卡私有规则之前）。
- **产物零变化**：[main.css](file:///e:/Github/AI/Balance-Whale-Widget/src/main.css) / [app.css](file:///e:/Github/AI/Balance-Whale-Widget/src/app.css) 的 `@import` 被 Vite 内联进同一个 CSS chunk，仍是单个 `dist/assets/index-*.css`（不产生额外请求，挂件页不受影响）。核对方式：把 `dist` 产物按选择器拆开归一化（`::before`→`:before`、去引号、去空白）后与拆分前逐条比对，**379 条规则全部命中、未命中 0**。
- **`check-shared.mjs` 已核**：该脚本当前**不含**任何 `src/main.css` / `src/app.css` 取数（CSS 侧取数早已收敛到 `floating-*.css` 与 `bubble-metrics.js`），本批无需改它 —— 上一批担心的「静默失效」未成立，这条假设在此更正。
- **测试侧适配**：新增 [test/_css.mjs](file:///e:/Github/AI/Balance-Whale-Widget/test/_css.mjs)（`mainCss()` / `appCss()` 读目录下全部片段按文件名排序拼接），9 个样式断言测试改走它，避免只读入口清单导致断言假绿。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯样式文件搬移，选择器与声明值一字未改）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1830 条 1827 pass / 3 skipped / 0 fail / build `✓ built` 产物 `index-Bl6n8zU2.css` 79.79 kB gzip 14.81 kB / `check-file-size` 290 文件 / 白名单 14 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。
- **下一刀候选（已评估、未开工）**：白名单存量里 views 层最大的是 `src/views/AssetsView.vue` 1806 / `src/views/AccelView.vue` 1092 / `src/App.vue` 1864 / `src/views/UsageView.vue` 869 / `src/views/FocusView.vue` 767。首选 `AssetsView.vue`：它已拆出多域，剩余部分仍以卡壳与跨卡回调为主，可继续按「卡内一段一个组合式函数」的口径搬（比照 `useSharedSounds` / `useSkinOrganizeMenu` 的既有做法）。

**设置页层第三刀（资源页「形象」卡整卡下沉）：`views/AssetsSkinsCard.vue`（第六十四批 P2，2026-11-21）**

- [AssetsView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/AssetsView.vue) **1806 → 1044 行**（仍在 700 行上限之上，白名单条目就地降到 1044，条数不变仍 14 条）。
- 新增 [AssetsSkinsCard.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/AssetsSkinsCard.vue)（567 行）：卡头（含「整理」下拉的 Teleport 面板）/ 上段「我的形象」画廊 / 下段「可下载形象」两段 / 下载源输入，整卡模板 + 手势 + 专属样式。
- 新增 [RemoteSkinGroup.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/RemoteSkinGroup.vue)（78 行）：「随包内置」与「共享角色」两批格子原本同结构各抄一遍（约 60 行），差异只有清单来源 / 缩略图拼法 / 点击事件 / 展示名；抽成组件后卡本身才压得进上限。
- 新增 [useAssetsSkinView.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useAssetsSkinView.ts)（118 行）：格子的类名 / 悬停文案 / 当前使用行 / 随机池规模等纯展示推导，从模板表达式里搬出来。
- 新增 [useSoundRoleConsts.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useSoundRoleConsts.ts)（29 行）：六个实播槽位的常量单一来源（`SOUND_ROLES` / `SOUND_ROLE_LABEL` / `ALERT_SOUND_WHEN` / `isAlertRole` 等），[SharedSoundsPanel.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/SharedSoundsPanel.vue) 与 AssetsView 同时引用，去掉各自副本。
- **样式归口（本批关键）**：新增 [12-assets-skins.css](file:///e:/Github/AI/Balance-Whale-Widget/src/styles/app/12-assets-skins.css)（313 行）承载 `.skin-grid` / `.skin-cell*` / `.skin-box` / `.skin-op` / `.skin-sub-title` 全批。原先 AssetsSkinsCard 与 AssetsView 各留一份 scoped 副本（scoped 样式跨不了组件，而父级「气泡图」网格用的是同一批 class），收成全局一份后「一格长什么样」只有一个来源；在 [app.css](file:///e:/Github/AI/Balance-Whale-Widget/src/app.css) 的 `@import` 清单**末尾**追加（顺序即级联优先级，未重排）。
- **划界**：卡片根节点的显隐 / 置顶 class 仍由父级 `v-if` / `:class` 挂在组件标签上；折叠态归父级 `useAssetsFolds`（`galleryOpen` / `dlFolds.skins`），按 `:open` 传入、`@toggle` 上抛；画廊 / 选中 / 拖拽 / 下载清单 / 整理面板开合仍全在父级，子组件只读并转发动作，不直接改 `cfg`、不落盘。
- **一处易错点（记下来防回退）**：父级模板传 computed 时 Vue 自动解包，子组件收到的已是值（`string[]` / `string`），不能声明成 `ComputedRef`；子组件内部再 `computed(() => props.x)` 包回 `ComputedRef` 喂给 `useAssetsSkinView`。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移，模板结构与文案一字未改）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1830 条 1827 pass / 3 skipped / 0 fail / build `✓ built` / `check-file-size` 295 文件 / 白名单 14 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。
- **下一刀候选（已评估、未开工）**：`AssetsView.vue` 仍 1044 行，剩余大头是「音效」卡（六槽位表 + 共享音效段）与「气泡图」卡的模板，可继续按整卡下沉的口径搬（比照本批 `AssetsSkinsCard`）；其次 `src/views/AccelView.vue` 1092 / `src/App.vue` 1864。

**设置页层第四刀（资源页剩余四卡整卡下沉 + 卡头样式上提）：`views/Assets*Card.vue`（第六十五批 P2，2026-11-21）**

- [AssetsView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/AssetsView.vue) **1044 → 640 行**（低于 700 行默认上限，白名单条目整条删除，14 → 13 条）。至此该文件只剩外层容器、分区标题与五张卡的接线。
- 新增 [AssetsOverviewCard.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/AssetsOverviewCard.vue)（171 行）：概览汇总 / 数据目录 / 素材包（导出 · 读取 · 勾选 · 二次确认）。素材包三项勾选改走 `@toggle-pick`，由父级翻转 `assetsPicks` 并清掉确认态（子组件不改 prop）。
- 新增 [AssetsBubblesCard.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/AssetsBubblesCard.vue)（84 行）：气泡图画廊 + 导入格 + 删除（复用全局 `.skin-*` 格子样式）。
- 新增 [AssetsSoundsCard.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/AssetsSoundsCard.vue)（395 行）：六槽位 + 「从共享库添加」面板 + 可下载音效段。**`useSoundSlots` 改由该卡自己构造**（它只服务这张卡）；一键下载的编排也随段组件一起搬进来 —— 卡头按钮与 `SharedSoundsPanel` 现在同属一个组件，`panelRef` 不再跨层。
- **[useSharedSounds.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useSharedSounds.ts) 收窄**（119 → 104 行）：删掉 `sharedSoundsRef` / `doDownloadAllSounds` / `expandDownloads` 选项，只留清单、剩余量与试听通道（占用统计仍要清单）。
- **样式上提（本批关键，同时修掉一处真实回归）**：`.fold-title` / `.head-actions` / `.group-title` / `.dl-title` / `.dl-caret` / `.dl-action` / `.dl-body` / `.skin-group-title` 原先只写在 AssetsView（部分在 UsageView / ModelsView）的 scoped 块里，卡片一拆成子组件就匹配不上 —— 症状是卡头标题变成原生按钮、分段标题丢上边框与间距，而四关全绿。现统一上提到 [09-card-base.css](file:///e:/Github/AI/Balance-Whale-Widget/src/styles/main/09-card-base.css)（与 `.card-sub` 同一处理方式），并删掉 AssetsView / UsageView / ModelsView 里的副本；[.dir-path](file:///e:/Github/AI/Balance-Whale-Widget/src/styles/main/10-form.css) 同样上提到 `10-form.css`（它早前已在一次样式收敛中丢失）。
- **测试侧适配**：[media-ui.test.mjs](file:///e:/Github/AI/Balance-Whale-Widget/test/media-ui.test.mjs) 的音效卡用例改为三处读（段内归 `SharedSoundsPanel`、卡内接线归 `AssetsSoundsCard`、父级只剩显隐 / 折叠 / 清单），并新增「清单域不得再持有 `sharedSoundsRef`」的反向断言。
- 对外可观察面：存储键无变化、IPC 通道无变化；用户可见交互无变化（纯搬移），另**修复**了卡头标题与分段标题在子组件里丢样式的问题。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1830 条 1827 pass / 3 skipped / 0 fail / build `✓ built` / `check-file-size` 298 文件 / 白名单 13 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键 / `check-orphan-css` 0 条）。
- **下一刀候选（已评估、未开工）**：`src/views/AccelView.vue` 1092（GitHub 加速：状态卡 / 操作日志 / 写入编排已搬出，剩余多为表单与说明）、`src/App.vue` 1864（外壳与跨 Tab 状态）、`src/views/UsageView.vue` 869、`src/components/BubbleModPanel.vue` 908。

**设置页层第五刀（GitHub 加速两张折叠区下沉 + 执行中按钮态上提）：`views/GhAccel*Fold.vue`（第六十六批 P2，2026-11-21）**

- [AccelView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/AccelView.vue) **1092 → 601 行**（低于 700 行默认上限，白名单条目整条删除，13 → 12 条）。
- 新增 [GhAccelLogFold.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/GhAccelLogFold.vue)（307 行）：操作日志（进行中 / 已结束、逐条展开步骤）+ 最近一次 IP 获取来源表。模板与 `.gh-op*` / `.gh-step*` / `.gh-trace*` 样式随组件走。
- 新增 [GhAccelSourcesFold.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/GhAccelSourcesFold.vue)（283 行）：来源勾选 + 行序优先级 + 自定义源增删。`.gh-order*` / `.gh-move*` / `.gh-src*` 随组件走。
- **执行中按钮态 `.btn-busy` 上提**：[02-buttons.css](file:///e:/Github/AI/Balance-Whale-Widget/src/styles/main/02-buttons.css) 新增 `button.btn-busy`（亮度呼吸 + 强调色描边，含 `prefers-reduced-motion` 降速）与 `button.utils-btn.btn-busy:disabled`（0,3,1，抢回被全局禁用态压掉的 opacity）。原先写在 AccelView 的 scoped 块里，两张折叠区拆出后要共用同一套；keyframes 同时由 `gh-btn-busy` 更名为通用的 `btn-busy`。
- **划界**：折叠展开态、哪条日志展开、清空日志、勾选 / 排序 / 增删全部仍由父级的四个组合式函数持有，子组件只读 + 上抛；子组件不直接改 `cfg`。`ips`（IP 表草稿）仍在父级 —— 它同时被 `useGhAccelActions` 读取，下一刀再考虑。
- **一处易错点（记下来防回退）**：拆分时 `.guide` 的 `min-width: 0; overflow-wrap: anywhere` 是 AccelView 对全局 `.guide` 的覆写，子组件拿不到，故在两处子组件里各保留一份（值未改），否则来源表与长 URL 在窄卡片里会顶破容器。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移，模板结构与文案一字未改）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1830 条 1827 pass / 3 skipped / 0 fail / build `✓ built` / `check-file-size` 300 文件 / 白名单 12 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键 / `check-orphan-css` 0 条）。
- **下一刀候选（已评估、未开工）**：`AccelView.vue` 剩余大头是「编辑 IP 表」折叠区（`ips` 草稿与校验）与卡头状态区；其次 `src/views/UsageView.vue` 869、`src/components/BubbleModPanel.vue` 908、`src/views/FocusView.vue` 767、`src/App.vue` 1864。

**设置页层第六刀（用量卡两块下沉）：`views/UsagePriceBox|UsageModelShare.vue`（第六十七批 P2，2026-11-21）**

- [UsageView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/UsageView.vue) **869 → 663 行**（低于 700 行默认上限，白名单条目整条删除，12 → 11 条）。
- 新增 [UsagePriceBox.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/UsagePriceBox.vue)（166 行）：自定义单价（四列价目网格 + 按模型覆盖 + 删除二次确认）。折叠态 `priceFold` 与确认态 `priceDelConfirm` 一并收进该组件 —— 它们只服务这一块。
- 新增 [UsageModelShare.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/UsageModelShare.vue)（114 行）：今日模型占比（四列对齐的占比条），渲染条件仍由父级 `v-if` 控制。
- **测试侧修正（本批关键）**：[build-gates.test.mjs](file:///e:/Github/AI/Balance-Whale-Widget/test/build-gates.test.mjs) 的「字段名 ↔ 搜索关键词」闸门原先把所有视图拼成一个大字符串再按 `<section>` 分段，片段组件（无 `<section>`）的字段会漏进「上一个文件的最后一张卡」—— 实测「自定义单价 / 币种 / 汇率」被算到 `timer` 卡。现改为**按文件切段**，并对无 `<section>` 的片段按 `import` 归属到唯一卡片（如 `UsagePriceBox` → `usage`），多卡视图里的片段跳过（宁可漏检不误判）。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移，模板结构与文案一字未改）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1830 条 1827 pass / 3 skipped / 0 fail / build `✓ built` / `check-file-size` 302 文件 / 白名单 11 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键 / `check-orphan-css` 0 条）。
- **下一刀候选（已评估、未开工）**：`src/components/BubbleModPanel.vue` 908（气泡模块面板：模板 375 / 样式 387）、`src/views/FocusView.vue` 767、`src/App.vue` 1864、`AccelView.vue` 的「编辑 IP 表」折叠区。

**设置页层第七刀（气泡模块面板的编辑区下沉）：`components/BubbleModEditor.vue`（第六十八批 P2，2026-11-21）**

- [BubbleModPanel.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/components/BubbleModPanel.vue) **908 → 553 行**（低于 700 行默认上限，白名单条目整条删除，11 → 10 条）。
- 新增 [BubbleModEditor.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/components/BubbleModEditor.vue)（469 行）：展开模块的**内容区 + 样式区 + 模块级操作**（原 `.bmp-mod-body`，模板 249 行 + 样式 105 行）。内容按类型分支（文本 / 链接 / 随机句池 / 取图 / 随机图池 / 峰谷 / 保留字数 / 时间窗口 / 模板）、公共样式（字号 / 颜色 / 预设色 / 跑马灯 / 字体 / 底色 / 加粗斜体下划线 / 图片缩放）、峰谷两态配色、挪到第 N 行 / 存入模块库 / 删除模块。
- **划界**：本组件只吃模块对象与父级的字段编辑函数（`patchMod` / `textPatch` / `numPatch` / `boolPatch` / `contentPatch` / 句池 / 取图），所有改动都经这些函数回抛父级，再由父级 `push` 落盘 —— 自己不改 `rows`、不写存储；展开与否仍由父级 `v-if` 控制。
- **常量直接 import**：`BUBBLE_*` 与 `isImgMod` / `modNeedsTpl` 来自 `composables/useBubble`，不占 props。
- **样式副本（记下来防回退）**：`.bmp-chip` / `.bmp-chip-color` / `.bmp-ask` / `.bmp-help` 同时被面板外层（A/B 切换、预览卡头的问号）与编辑区用到，scoped 样式跨不了组件，故两边各留一份（值逐字相同，已加注释）。`.bmp-chip-color` 只在编辑区用，父级那份已删（孤儿样式闸门会拦）。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移，模板结构与文案一字未改）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1830 条 1827 pass / 3 skipped / 0 fail / build `✓ built` / `check-file-size` 303 文件 / 白名单 10 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键 / `check-orphan-css` 0 条）。
- **下一刀候选（已评估、未开工）**：`src/views/FocusView.vue` 767（只差 67 行即可退出白名单）、`src/App.vue` 1864、`AccelView.vue` 的「编辑 IP 表」折叠区。

**设置页层第八刀（专注卡的两张待办清单下沉）：`views/TodoList.vue`（第六十九批 P2，2026-11-21）**

- [FocusView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/FocusView.vue) **767 → 475 行**（低于 700 行默认上限，白名单条目整条删除，10 → 9 条）。
- 新增 [TodoList.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/TodoList.vue)（404 行）：未完成清单（常显）+ 已完成清单（折叠）+ 行内「更多」高级设置（计时方式 / 时长 / 提醒 / 改名）+ 条数统计与「清除已完成」。模板与 `.todo-list*` / `.todo-item*` / `.todo-act*` / `.todo-remind*` 等两百余行样式随组件走。
- **划界**：本组件不碰 `services`、不写存储 —— 勾选 / 开始 / 改名 / 计时 / 提醒 / 删除全部经 props 回调交回父级，父级再调宿主并回填快照；展开与否由父级 `v-if`（`foldOpen('done')`）控制。
- **行内改名的聚焦随输入框搬入子组件**：父级的 `editInput` ref 与 `watch(editingId)` 已删（输入框在子组件里，父级拿不到它的 ref），改为子组件内 `watch` + `nextTick` 聚焦全选，行为不变。
- **测试侧适配**：`todo-row-fold` / `focus-today-view` / `focus-gate-decouple` / `card-sub-shared` 四个用例按归属改读 `TodoList.vue`（行级模板 / 样式断言），卡壳断言仍读 `FocusView.vue`；`focus-gate-decouple` 的段落标记由 `\n\n//` 改为 `\n//`（文件行尾统一为 CRLF 后前者匹配不到）。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移，模板结构与文案一字未改）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1830 条 1827 pass / 3 skipped / 0 fail / build `✓ built` / `check-file-size` 304 文件 / 白名单 9 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键 / `check-orphan-css` 0 条）。
- **下一刀候选（已评估、未开工）**：`src/App.vue` 1864（外壳与跨 Tab 状态，最大的一块）、`AccelView.vue` 的「编辑 IP 表」折叠区（~110 行）。

**设置页层第九刀（GitHub 加速的「编辑 IP 表」下沉）：`views/GhAccelIpsFold.vue`（第七十批 P2，2026-11-21）**

- [AccelView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/AccelView.vue) **601 → 547 行**（本批后该文件的三张折叠区全部下沉，只剩卡头状态区与按钮排）。
- 新增 [GhAccelIpsFold.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/GhAccelIpsFold.vue)（131 行）：IP 表草稿行（域名 + IP）、单行状态标签、添加 / 保存 / 校验 / 清除不可用、校验结论说明。
- **划界**：草稿表本体仍归父级 `useGhAccelIpTable`（`useGhAccelActions` 要读它判「表是否改过」），故子组件只读，输入改动经 `@edit-row` 上抛、父级 `onIpInput` 写回 —— 不改 props 里的行对象（`vue/no-mutating-props` 对嵌套同样报错）。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移，模板结构与文案一字未改）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1830 条 1827 pass / 3 skipped / 0 fail / build `✓ built` / `check-file-size` 305 文件 / 白名单 9 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键 / `check-orphan-css` 0 条）。
- **下一刀候选（已评估、未开工）**：`src/App.vue` 1864（外壳：顶部 Tab / 跨 Tab 的 cfg / 模型列表 / 任务栏轮询 + 自己的 scoped 样式，需按「一段一个组合式函数」分多批推进）。

**设置页层第十刀（App 生命周期下沉）：`composables/useAppLifecycle.ts`（第七十一批 P2，2026-11-21）**

- [App.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/App.vue) **1864 → 1821 行**（白名单基线同步下调，条数仍 9 条）。
- 新增 [useAppLifecycle.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useAppLifecycle.ts)（122 行）：挂载启动顺序（首帧只做轻量同步读 → rAF 后补账本 / 模型 / 素材 → 更新检查与首次引导最后弹）与卸载清理（订阅解绑 / 轮询停止 / 事件移除 / 片头收尾）。
- **划界**：依赖全部由调用方注入（26 个函数 / ref），不反向 `import App.vue`，避免成环；`unsubConfig` / `unsubNavigate` 两个订阅句柄随生命周期一起搬入。顺序与注释原样保留。
- **测试侧适配**：`boot-intro` / `lite-mode` / `settings-tab-ux` 三处读 App.vue 的生命周期断言改读该组合式函数。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移，启动顺序逐字保留）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1830 条 1827 pass / 3 skipped / 0 fail / build `✓ built` / `check-file-size` 306 文件 / 白名单 9 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键 / `check-orphan-css` 0 条）。
- **说明（重要）**：本批前曾尝试「一次性」把 App 的 443 个顶层绑定拆成两个组合式函数 + 模板分片，但用脚本生成「返回 / 解构清单」时把重命名解构解析错（出现 `ke`、`r` 等假名），随即完整回滚（`git checkout` + 删临时文件），仓库未留半成品。结论：App 剩余部分只能按域人工小步搬，每批四关全绿后下调基线。
- **下一刀候选**：App 里仍可独立下沉的小域 —— 帮助类动作（`copyHotkeyCmd` / `addHotkey` / `openDoc` 已在外，剩 `openSystemAnimationSettings`）、素材回调（`bumpAssetRev` / `sharedSkinThumbDataUrl`）、`onBubbleNavigate` / `onWindowActive` 两个导航 / 回窗入口。

**设置页层第十一刀（系统设置跳转并入帮助域）：`useHelpActions.ts`（第七十二批 P2，2026-11-21）**

- [App.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/App.vue) **1821 → 1814 行**（白名单基线同步下调）。
- `openSystemAnimationSettings` 并入 [useHelpActions.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useHelpActions.ts)（44 → 54 行）：它和「复制指令名 / 新增快捷键 / 打开文档」同属「把用户送到系统或外部设置」这一类，宿主服务缺失时同样退回 `ms-settings` 快捷方式。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1830 条 1827 pass / 3 skipped / 0 fail / build `✓ built` / `check-file-size` 306 文件 / 白名单 9 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。
- **节奏说明**：`App.vue` 剩余 1814 行里约 720 行是模板（逐卡传 props）、约 400 行是两段大解构（`useDsh` / 素材域），能独立搬的小函数已不多；继续推进只能按「模板分片 + 注入上下文」或「大解构拆域」两种方式，单批收益会明显变小。
- **下一刀候选**：`bumpAssetRev` / `sharedSkinThumbDataUrl` / `onBubbleNavigate` / `onWindowActive` 四个入口（合计约 40 行，可并进 `useAssetLibrary` 与新建的 `useAppNavigation`）。

**设置页层第十二刀（卡片导航与回窗刷新下沉）：`useAppNavigation.ts`（第七十三批 P2，2026-11-21）**

- [App.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/App.vue) **1814 → 1799 行**（白名单基线同步下调）。
- 新增 [useAppNavigation.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/useAppNavigation.ts)（55 行）：`onBubbleNavigate`（挂件菜单深链 + 跨卡链接 → 切 Tab / nextTick 后滚到卡）与 `onWindowActive`（回窗重拉账本 / 模型快照、开发者 Tab 补 dsh deep 探测、同步任务栏与挂件显隐）。
- **划界**：订阅与事件监听仍由 `useAppLifecycle` 挂（卡片是 v-if 的，订阅必须留在常驻层）；本文件只放纯动作，依赖全部注入。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（逻辑逐字搬移）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1830 条 1827 pass / 3 skipped / 0 fail / build `✓ built` / `check-file-size` 306 文件 / 白名单 9 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` 136 键）。
- **收尾判断**：`App.vue` 现在 1799 行，其中模板约 720 行、`useDsh` 与素材域两段大解构约 400 行、其余为常量与逐卡接线。**零风险小函数已搬完**；再往下必须动模板（注入上下文分片）或拆大解构，单批收益与风险都会明显上升，建议在此收束，后续另开专项。

**preload 层第六刀（market-compat 的 pnpm 包装与 patch 清理）：`settings/market-pnpm.js` + `settings/market-patch.js`（第七十四批 P2，2026-11-21）**

- [market-compat.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/settings/market-compat.js) **696 → 521 行**（低于 700 行默认上限；该文件不在白名单，拆完留出 179 行余量）。
- 新增 [market-pnpm.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/settings/market-pnpm.js)（96 行）：`profileDirOf` / `hasPnpmWorkspace` / `storeContext` / `runPnpmWithCompat` / `compatText`。依赖 `../pnpm-compat` / `../pnpm-store` / `../log` 叶子，`dshBackup` 由装配层注入。
- 新增 [market-patch.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/settings/market-patch.js)（113 行）：`shortName` / `patchRowsOf` / `cleanupPatchRows` / `realDepKey`。依赖 `../util` / `../log` 叶子，`dsh` / `dshMarket` / `dshPatchPath` / `parsePatch` / `removePatchItem` 由装配层注入。
- **切分口径**：两片各自闭合，互不调用、也不被 market-compat 其余函数调用；`market-compat` 只在工厂开头各调一次子工厂，末尾用 `...pnpmOps` / `...patchOps` 原样展开，**导出的 28 个键名与拆分前逐一对应**（已用独立加载断言核对）。
- **依赖方向**：两个子模块只 require lib 叶子，不反向 require `market-compat` / 装配层；`settings.js` 的 `market-write` 注入仍按名解构，零改动。
- **测试**：新增 [settings-market-split.test.mjs](file:///e:/Github/AI/Balance-Whale-Widget/test/settings-market-split.test.mjs)（9 条）：pnpm 包装的「成功不重试 / 只重试白名单 / root-add 才补 -w / store 语境透传」与 patch 清理的「只清真存在的 id / 写完回读 / 依赖键反查」。
- 对外可观察面：存储键无变化、IPC 通道无变化、用户可见交互无变化（纯搬移，函数体与注释逐字搬移）。
- 四道闸门 + 仓库闸门全绿（lint / typecheck / test 1860 条 1857 pass / 3 skipped / 0 fail / build `✓ built` / `check-file-size` 310 文件 / 白名单 9 条 / `check-public-tracked` / `check-doc-refs` / `check-dead-settings` / `check-orphan-css` 0 条）。
- **下一刀候选（已评估、未开工）**：`market-compat.js` 剩余 522 行，最大一块是「更新检测」（`marketCheckUpdates` / `blockedByPolicy` / `downgradedBy` / `mismatchResolved`，约 160 行）；其次「宿主兼容」`enforceHostCompat` 一族（约 120 行）。白名单存量（`floating-page.js` / `dsh.js` / `store.js`）属大件专项，不在这条线上顺手做。

- **跨链路共享纯逻辑抽离（2026-11-30，对标 DSHL 1.0.4 补主控进度时顺带做）**：新增 [dsh-progress-core.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/dsh/dsh-progress-core.ts)（`tailOf` / `elapsedText` / `phaseOf` / `phaseOfLatest`，零依赖纯函数）。背景：插件市场进度回显（[useDshMarketProgress.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/dsh/useDshMarketProgress.ts)）与本次新增的主控进度（[useDshCoreProgress.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/dsh/useDshCoreProgress.ts)）都要做同一组纯变换（日志取尾去 `\r` 空行、耗时分秒文案、按正则规则猜阶段），照抄会两处漂移。
  - **抽「怎么算」，不抽「算什么」**：只把纯函数抽走；阶段规则数组各域自带。市场域保留 `dshMarketTailOf` / `dshMarketElapsedText` / `dshMarketPhaseText` 三个函数名（`test/dsh-market-progress.test.mjs` 逐字钉死它们在本文件里），改为薄封装调公共纯逻辑 —— **测试约束优先于「抽得更彻底」**。
  - **两个阶段函数语义必须分清**：`phaseOf` = 规则优先级（市场用：稳定粗粒度阶段，进入后不该被后续输出刷走）；`phaseOfLatest` = 最近事件、从日志尾反向逐行扫（主控用：阶段是离散先后的，而日志累积）。**踩坑记录**：主控最初误用 `phaseOf`，「更新：先结束…」一直在尾部前段、规则先命中，导致 npm 已在下载仍显示「正在结束旧的 dsh」（三个阶段实测全误判）；改反向扫描后全部正确。两个语义各有测试钉住，别互换。
  - 主控进度域 `useDshCoreProgress` 复用同一套纯逻辑，进度值挂 dsh 快照的 `corePhase` / `coreElapsed` / `coreLogTail` / `coreLastCmd` / `coreTicking` / `coreAction`（App.vue 在白名单只缩不涨，进度值走快照、卡片读 `dsh.core*`，App.vue 一行不改）。
  - 注册 `test/dsh-core-progress.test.mjs`（11 条）：公共纯函数行为（含 `phaseOfLatest` 反向扫描）、主控域必须用 `phaseOfLatest`、市场薄壳保留被钉死的函数名、起表/收表/停表/异常兜底停表、卡片进度区位置。四道闸门全绿。
  - **不抽公共「进度状态机」**：两个域的 tick 循环形似但起收表时机不同（市场在确认落笔 / `.then` 收尾，主控在 `dshDo` / `dshSettle`），强行共用一个带 timer 的壳只会把两套时机塞进一个参数堆里；共享纯函数已消除真正会漂移的部分（取尾 / 文案 / 阶段判定）。

### 13.6 P3 · 模块纪律与文档

- 新增 `test/helpers/lib.mjs`：统一从 lib 取模块（按路径导出 + 可选桩），把「拆 lib 文件要改一百余处测试」压成改一处。**先从新增测试用起，存量测试按改动顺路迁**，不做一次性全量改写。
- `docs/spec/` 各分片头部登记 `lastVerified: <版本>`，与 [check-doc-refs.mjs](file:///e:/Github/AI/Balance-Whale-Widget/scripts/check-doc-refs.mjs) 联动：被引用的文件 / 常量消失即报错，避免枚举型事实漂移（项目规则已记录过这个坑）。

**落地记录（2026-11-19）**

- [test/helpers/lib.mjs](file:///e:/Github/AI/Balance-Whale-Widget/test/helpers/lib.mjs) 已建立，导出 `loadLib` / `loadModule` / `libPath` / `utoolsStub` / `withStub`；[test/lib-helper.test.mjs](file:///e:/Github/AI/Balance-Whale-Widget/test/lib-helper.test.mjs) 11 条自检钉住其语义。存量迁移按「顺路」逐步推进，进度见本节末尾。
- **一条被实测推翻的假设（记下来防回退）**：原计划写「桩必须在 require 之前挂，因为 lib 是求值期读全局」。逐文件核实后结论相反 —— `store` / `data-dir` / `disk-cache` / `notify` / `skins` / `sounds` / `bubbles` / `media` / `holidays` / `widget` / `backup` / `legacy-cache-purge` / `notice-claim` **全部是函数体内**才 `utools.xxx()`，无任何顶层调用。因此「加载时挂桩、加载后摘掉」对调用期毫无作用：实测 `data-dir.baseDir()` 会静默落到系统临时目录且测试不报错。helper 由此改为 **`withStub(stub, fn)` 把调用一起框进桩作用域**，并把该坑写进文件头与自检用例。
- 路径解析另有一个坑：`createRequire(import.meta.url)` 解析相对 id 以**本文件目录**为基准，写 `'public/preload/lib/x.js'` 会变成 `test/helpers/public/...`。故 helper 从自身位置反推项目根再拼绝对路径。
- [check-doc-refs.mjs](file:///e:/Github/AI/Balance-Whale-Widget/scripts/check-doc-refs.mjs) 先前已落地并在 `prebuild` 里以 `--fail` 运行，本轮无改动。
- **首轮顺路迁移（3 个，覆盖 helper 的三种用法）**：[data-dir.test.mjs](file:///e:/Github/AI/Balance-Whale-Widget/test/data-dir.test.mjs) 改用 `loadLib` + `withStub`（顺带修掉旧写法「每个用例各自给 `globalThis.utools` 赋值、永不清理」的跨文件污染）；[hide-amounts.test.mjs](file:///e:/Github/AI/Balance-Whale-Widget/test/hide-amounts.test.mjs) 的 `store.js` 源码改用 `libPath`（静态断言，不加载）；[widget-midnight-refresh.test.mjs](file:///e:/Github/AI/Balance-Whale-Widget/test/widget-midnight-refresh.test.mjs) 的 `widget.js` 源码同样改用 `libPath`，省掉手拼 `fileURLToPath` 路径。三者均做了变异验证（改坏被断言的源码后必须转红，还原后转绿），确认不是「路径指错也照样通过」的假绿。存量仍剩 84 个待顺路迁。
- **第二轮批量迁移（2026-11-19，56 个文件）**：按桩形态分批做机械替换 —— 「单条 lib 取值」19 个、「多条 lib 取值」12 个、「无 `require.cache`、无本地桩」22 个、`settings-allowbuilds`（重桩但只取 lib）与 `dsh-cookie` 各 1。替换只有三条：删 `createRequire` 两行 → `require('../public/preload/lib/x.js')` 改 `loadLib('x')` → 顶部补 import，断言与桩逻辑零改动。全量 `npm test` 1764 通过 / 0 失败。
- **三个「不能机械迁」的例外，都留了注释说明原因**：[legacy-cache-purge.test.mjs](file:///e:/Github/AI/Balance-Whale-Widget/test/legacy-cache-purge.test.mjs) 的 `fresh()` 与 [log.test.mjs](file:///e:/Github/AI/Balance-Whale-Widget/test/log.test.mjs) 的 `loadLog()` 都要清 `require.cache` 热重载（后者的轮转 / 折叠计数是模块级变量，必须重新求值），必须自持 `createRequire`（前者在批量里被误删、跑出 `require is not defined`，已修回）；[diagnostics.test.mjs](file:///e:/Github/AI/Balance-Whale-Widget/test/diagnostics.test.mjs) 的断言字符串里含 `require('net')`，会误触「残留 require」检查，只能手工改。
- **收尾核对口径**：迁完后用 `Get-ChildItem test -Filter *.test.mjs | Where-Object { ... -match 'createRequire\(import\.meta\.url\)' }` 复扫，仅应剩上述两例；不是「脚本报 OK 就算完」——批量脚本的残留自检本身会漏判（见下条）。
- **教训（写进迁移手法）**：批量正则的残留自检要区分「注释 / 断言字符串里的 `require(`」与真调用，否则会误判或误删；每批都必须跑一次该批文件的 `node --test` + `npm run lint` 再往下，单看 diff 看不出 `require is not defined` 这类运行期错。

### 13.7 P4 · 配置版本化

- 给 `WhaleConfig` 增加 `cfgVersion`，`store.js` 读配置时按版本走迁移表（`{ 1: 迁移函数 }`），新字段默认值仍集中在 `defaultConfig`。
- 迁移必须**幂等 + 失败可回退**：迁移前把旧配置整体备份到独立键（或走既有备份通道），失败时保留原配置并 `logErr`，不写半成品。
- [06-storage-config.md](06-storage-config.md) 同步登记 `cfgVersion` 与新字段的引入版本。

**进展（第一刀，已落地）**：

- `store.js` 新增 `CFG_VERSION = 1` 与 `CFG_MIGRATIONS = {}`（空表正确，不是没做完）；`storedCfgVersion(raw)` 归一版本号（缺省 / 非法一律 0）；`migrateConfig(raw)` 在 `readConfig()` 读完盘、**进归一化之前**逐级迁移，全部迁完再**一次性** `writeConfig(next)` —— 写回的必是完整归一化配置，顺带把盘上的脏值收敛。
- **版本号只写盘、不进 `readConfig()` 返回值**：它是存储元数据，不是用户设置。进了返回值就会同时进备份 JSON 与「按项清除数据」的比对面，等于凭空多一个分叉点，而它对用户没有任何意义。`cfgVersion` 因此不在 `defaultConfig` 里，也不在 `patchConfig` 的可改字段里，只在 `writeConfig` 落盘那一处写入。
- **口径**：纯加新键不 +1（新键缺省由归一化兜底，不算 schema 变更），只有「老数据需要改写」时才 +1 并补一条迁移；迁移步必须幂等（写盘失败下次读会重跑）。
- **回退口径**：「失败保留原配置」这条按「不写半成品」实现 —— 迁移异常或写盘失败都只 `logErr` 并让读路径继续用原值（迁移后的内存对象只在写盘成功后才算数），不发散成额外的备份键：`whale:config` 本身的迁移步是幂等纯函数，真正的回退手段仍是既有的「设置备份导出 / 恢复」，为一次空迁移再造一套备份通道属于过度设计。
- 测试：`test/config.test.mjs` 的键集四联钉（default / read / write / patch）已把 `cfgVersion` 计入写盘键集；新增四条 —— 只写盘不回读 / 老数据补版本不改值 / 已最新不重写 / 非法版本号按 0 且空存储不写盘。其中「老数据不改值」有一条坑：`bubbleOn` 的升降级归一要看盘上的 `bubble.on`，首次读时盘上还是老形态，故只能拿第二、三次读比稳定态。
- 对外可观察面：**存储键无变化**（`cfgVersion` 是 `whale:config` 内的字段，不是新键）、**IPC 通道无变化**、用户可见交互无变化。唯一的新行为是「升级上来的老用户第一次读配置时，盘上会多一个 `cfgVersion` 字段」。

### 13.8 每批的完成定义

一批算完成，必须同时满足：

1. 四道闸门全绿，且体积棘轮没被上调基线（只允许因瘦身而删条目）。
2. 该批涉及的规格分片已更新（契约面 / 存储面 / 构建面各改哪份就更新哪份）。
3. 行为零变化（除明确声明的除外）：拆分批次不夹带功能改动；契约批次不夹带语义改动。
4. 对外可观察面（存储键、IPC 通道、用户可见交互）在本批说明里逐条列出「有无变化」。

### 13.9 版本传播自动化（2026-12-02）

- 旧口径：`AGENTS.md` 写死「`package-lock.json` 顶层 + `packages.""` 两处**脚本不写、必须手工同步**」。v1.18.0 发版后 `package.json` / `plugin.json` / `constants.js` / `dist/plugin.json` 全到 1.18.0，锁文件两处仍停 1.17.3 —— 没有任何构建闸门看得见。
- 修法不是再加一道「检查锁版本」的门禁，而是把手工步骤消掉：`scripts/sync-version.mjs` 改为可导入的 `syncVersion({ root })`，除原两处外同时写锁文件两处，保留 CRLF / 2 空格格式；高处只改 `package.json`，其余三处由 prebuild 传播。修掉的漂移是 `package-lock.json` 两行 `1.17.3 → 1.18.0`。
- `test/sync-version.test.mjs` 用临时目录钉死：四处同版不写文件 / 全漂移一次修 / 锁文件只漂一处两处一起修 / CRLF 保持 / 三种缺字段报错 / 当前仓库四处一致（这条会在 `npm test` 里直接暴露新的漂移）。
- `AGENTS.md` 的版本传播段落与 README 构建说明同步改口径；`release.mjs` 原有的 `versionBackup` 四处还原逻辑不变，兼容自动写入。

### 13.10 输入白名单按文件清单管（2026-12-02）

- 同日审计确认：「profile 白名单已全量覆盖 / URL 白名单已加」的自述**只覆盖了最显眼入口**，另漏 `diagnostics` / `market-compat` / `market-pnpm` 三处路径拼接，以及 `dsh-host-compat.fetchFacts` / `dsh-market.fetchRegistryLatest` 两处 registry fetch。后者可由页面经 `dshHostCompatCheck` / `dshMarketRegistryLatest` 直接传入任意 URL，是真实 SSRF 面。
- 口径变化：白名单不再靠「记得改过几处」维护，而是列成 `PROFILE_PATH_FILES` / `REGISTRY_FETCH_FILES` / `PREFIX_URL_FILES` / `IPC_URL_FILES` 四份文件清单，由 `check-shared.mjs` 逐处核对；`SECURITY_GATES` 从 5 条扩到 7 条，汇总自检文案同步改为「7 条闸门在真实仓库上全通过」。下载源前缀（`assets-packs` / `skin-packs`）与 IPC 外链（`open-builtin` / `open-external`）都是收尾时发现的同类入口，归到「页面 URL 入参进 fetch / 外链」这条门禁里管。
- `test/check-shared.test.mjs` 增正反自检（任一处删掉白名单必红、IPC 两处只修一处必红），并补 `test/security-input-guard.test.mjs` 5 条（validProfile / safeWebUrl / buildSources 非法源回落 / registryLatest 与 hostCompat 非法 registry 零请求）。
- 对外可观察面：存储键、IPC 通道、用户可见交互均无变化；非法入参从「静默拼路径 / 发请求」改为「拒绝或回落安全默认值」，合法入参行为不变。
