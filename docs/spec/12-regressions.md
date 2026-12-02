## 十二、已知待修问题（v1.6.2 全量审计留档）

> C/D 基础模块 + E1–E4 全链路横向审计（并行 agent + 人工复核），按危害留档，避免被「重新发现」。
> 判据：**会不会静默失效 / 静默丢数据**；显示错、慢一点、丑一点不进表。
> 已修三条见 [10-settings-history-dsh.md](10-settings-history-dsh.md) §10.3 第 ⑩ 段；B9 在 §10.3 第 ⑪ 段顺手修掉，记入本文 §12.1。

### 12.1 已修（本轮）

| # | 位置 | 问题 | 修法 |
|---|---|---|---|
| A1 | [store.js](file:///e:/Github/Balance-Whale-Widget/public/preload/lib/store.js) `patchConfig` | `writeConfig` **返回 `false` 而不抛错**，`patchConfig` 又忽略返回值 → 各调用点拿不到「没落盘」，用户看到「保存成功」、重启变回去 | 改 `if (!writeConfig(cfg)) throw new Error(...)`，交各调用点 `try/catch`，**连带覆盖其余漏判返回值的点** |
| A2 | [ipc.js](file:///e:/Github/Balance-Whale-Widget/public/preload/lib/ipc.js) `whale:config` | 改抛错后 `patchConfig` 在 `try/catch` **之外**，异常成未捕获事件，挂件侧无反馈 | 单独 `try { cfg = patchConfig(patch) } catch` + `logErr`；副作用（窗口尺寸 / 置顶 / 清计时 / 广播）不能因写失败跳过，只包这一句 |
| A3 | [util.js](file:///e:/Github/Balance-Whale-Widget/public/preload/lib/util.js) `homeDir` / `expandHome` | `os.homedir()` 裸调，Windows 上 `USERPROFILE` / `HOMEDRIVE`+`HOMEPATH` 全被清掉时**抛错**，被候选探测 `catch (_) {}` 吞成「目录不存在」、返回 `''` → **快照空、备份报「没有可备份的文件」、诊断假通过、零日志** | 两处单独 `try { home = os.homedir() } catch { home = '' }`，取不到就**跳过该候选项**（或退回不展开）；`util.js` 有依赖硬禁令（D21）不能 require `log`，只能靠兜底 + 单测 |
| B9 | [dsh-isolate.js](file:///e:/Github/Balance-Whale-Widget/public/preload/lib/dsh-isolate.js) `selectBatch` | `MAX_BATCH` 截断在**排除勾选之后**且按输入顺序 → 用户勾选的项可能被静默丢掉 | 返回 `{ items, dropped }`：**先保勾选、再截断**，丢掉条数如实报 `dropped`，界面据此显示分批警告。见 [10-settings-history-dsh.md](10-settings-history-dsh.md) §10.3 第 ⑪ 段 |
| ~~B15~~ | [store.js](file:///e:/Github/Balance-Whale-Widget/public/preload/lib/store.js) `normHm` / `readConfig` / `writeConfig` / `patchConfig` | ~~`timerAt` 四处只判格式 `/^\d{1,2}:\d{2}$/`、**不判范围** → `'99:99'` / `'25:00'` 能写进 `whale:config`；塞进 `<input type="time">` 会让 `.value` 清成空串 → 定时提醒静默失效~~ **已修**：复用 `normHm`（校验 h 0–23 / m 0–59 并补零），三处调用点全替换；`test/config.test.mjs` 钉住（`'99:99'` 必须回落默认值） |
| ~~B16~~ | [widget.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/widget.js) `ensureOnTop` / `ensureWindowStyles` | ~~`WS_EX_TOPMOST` 只会在 Windows「重新登记窗口样式」时被顺带冲掉，冲掉之后**没有任何东西把它安回来** —— `applyOnTop` 只挂在「创建窗口」与「配置变更」上，用户没动开关就永远不再跑。带动者就在本插件自己的调用里：悬停接管 / 交回穿透 → `setIgnoreMouseEvents` 重写 `GWL_EXSTYLE`（同类还有 `setFocusable` / `show` / `moveTop` / `setResizable`）。表现：**「置顶开关明明开着，挂件却被别的窗户压住」**，真机 Win32 取证 `ex=0x08080020`（TOPMOST 没了）而配置 `onTop=true`~~ **已修**：见下一行 |
| B16 | [widget.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/widget.js) `ensureWindowStyles` | 修法的重点在**两个坑**：① 同类失效本仓库早认过一次，却只修了一半 —— `ensureSkipTaskbar` 兜住了任务栏位，置顶位没人管；② **不许用 `win.isAlwaysOnTop()` 做「不一致才修」的守卫**：真机同一时刻 Win32 实测 `topmost=False`，宿主却报 `isAlwaysOnTop()=true`（它返回 Electron 自己记的**缓存位**，不是窗口实时样式），守卫会被它骗成永远「跳过」，等于没修 —— 第一版正是这么写的，离线门禁全绿而真机毫不生效 | 统一入口 `ensureWindowStyles()` = `ensureOnTop()` + `ensureSkipTaskbar()`，凡是触发过「重登记样式」的调用点收尾一律走它（穿透下发、切 focusable、show / moveTop、改尺寸、兜底显示）；重申**无条件发**，防抖靠上游各自的去重（穿透切换只在值真变时下发，show / 开菜单本身低频，一次 `SetWindowPos` 不重绘）；`test/widget-ontop.test.mjs` 逐路径钉住（含「宿主缓存位说已置顶也照发」那条） |
| C1 | [floating-page.js](file:///e:/Github/AI/Balance-Whale-Widget/public/floating-page.js) `requestTimerDiscard` / `syncTimerConfirm` | 在「待办」组点「开始」触发放弃确认时，确认行 `rowTimerConfirm` 画在另一个（可能折叠的）计时组里 → 用户点了开始却没看到任何反馈，以为按钮坏了 | v1.14.0 合并为单「专注」组：确认行紧跟「当前」行，首次出现时 `scrollIntoView({block:'nearest'})`；`test/focus-todo-hub.test.mjs` 钉住位置与滚动调用 |
| C2 | [floating-page.js](file:///e:/Github/AI/Balance-Whale-Widget/public/floating-page.js) `withFocusTail` / `todoRow` / `timerTodoBtn`；[FocusView.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/views/FocusView.vue) | `focusOn`（专注记录）同时挡任务「开始」、气泡任务名、「完成这条」、「设为专注」→ 用户只是不想统计，却看到任务在、点不了开始 | v1.14.0 解耦：`focusOn` 只决定记录 / 轮数 / 统计 / 目标；任务开始、气泡尾注、到点完成不再受它门控。`test/focus-gate-decouple.test.mjs` 钉住 |

### 12.2 中等（已修，按危害排序）

| # | 位置 | 问题 |
|---|---|---|
| ~~B1~~ | [dsh-backup.js](file:///e:/Github/Balance-Whale-Widget/public/preload/lib/dsh-backup.js) `createSnapshot` | ~~撞名只试**一次**毫秒后缀 + `mkdirSync({recursive:true})` → 同毫秒两次建快照会**静默覆盖**前一份（`recursive:true` 让「目录已存在」不报错）~~ **已修**：改 `mkdirSync(dir)`（**不带 `recursive`**），`EEXIST` 换下一候选名重试（`-1`…`-9`），试满仍撞则报错 |
| ~~B2~~ | [dsh-backup.js](file:///e:/Github/Balance-Whale-Widget/public/preload/lib/dsh-backup.js) `listSnapshots` | ~~硬编码 `intact: true`~~ **已修**：`intact` 改为与 `restoreSnapshot` **同口径**的真 sha256 校验（只读不写），新增 `damaged` 供界面 `v-if`；建快照时就缺失的文件（`ok:false`）不参与校验。设置页据此把「还原」置灰标「已损坏」。见 [10-settings-history.md](10-settings-history.md) §10.3 第 ⑤ 段 |
| ~~B3~~ | [dsh-backup.js](file:///e:/Github/Balance-Whale-Widget/public/preload/lib/dsh-backup.js) `createSnapshot` | ~~失败路径残留半成品快照目录（已 `mkdir` 但文件没写完），下次 `listSnapshots` 会当正常快照列出~~ **已修**：写 manifest 与各受管文件任一步失败即 `rmSync(dir, {recursive:true, force:true})` 回收整份目录 |
| ~~B4~~ | [dsh-patch.js](file:///e:/Github/Balance-Whale-Widget/public/preload/lib/dsh-patch.js) `parsePatch` | ~~`eol: src.includes('\r\n')` 恒为 `false`：开头已把 `\r\n` 归一化成 `\n`；CRLF 用例能过只因落笔另有判断~~ **已修**：改从归一化**之前**的 `raw` 检测；`test/dsh-patch.test.mjs`「parsePatch：eol 按原始文本报告」钉住 |
| ~~B5~~ | [dsh-patch.js](file:///e:/Github/Balance-Whale-Widget/public/preload/lib/dsh-patch.js) `validId` | ~~不挡 `{` `}` `,` `[` `]` 等 YAML 指示符；`appendItem` 拼行后用**同一套宽松 `ITEM_RE`** 回读 → V2「写完必须回读校验」在非法 id 下形同虚设~~ **已修**：`validId` 增加 `/[{}[\],]/` 拦截；`test/dsh-patch.test.mjs`「YAML 流式指示符一律拒绝」钉住 |
| ~~B6~~ | [dsh-patch.js](file:///e:/Github/Balance-Whale-Widget/public/preload/lib/dsh-patch.js) `applyToggle` | ~~`if (hit.disabled === want && hit.disabledLineIndex >= 0)` 缺「值已达标即 noop」语义：已禁用、要设的也是禁用、但没有 `disabled:` 行时会白插一行~~ **已修**：去掉 `&& hit.disabledLineIndex >= 0`，值已达标返回 `noop`，不产生无作用 diff |
| ~~B7~~ | [dsh-dump.js](file:///e:/Github/Balance-Whale-Widget/public/preload/lib/dsh-dump.js) | ~~stdout 与 stderr 混进**同一个 `out`**，成功路径 `finish(null, out)` → dsh 的 stderr 警告被当正常输出整包缓存 60s~~ **已修**：`run(args, cb, timeoutMs)` 回调改 `(err, stdout, stderr)`，两路分开累积（stderr 单独限量），成功只回传 stdout；`collectDshDump` 用两者合并抽 `parseDshWarnings`（`patch: entry X not found` 走 stderr、在正文之前） |
| ~~B8~~ | [dsh-dump.js](file:///e:/Github/Balance-Whale-Widget/public/preload/lib/dsh-dump.js) | ~~子进程 `catch` 只 `logErr`，既不 `finish(...)` 也不 `child.kill()` → 违反「永不 cb 两次」、监听器泄漏、真实错误被超时器归因成「超时」~~ **已修**：`onErr` 补 `child.kill()` + `finish(new Error('dump 进程错误：…'), '')`；`finish` 的 `done` 闸门挡掉晚到的 close / error / 超时 |
| ~~B10~~ | [dsh-isolate.js](file:///e:/Github/Balance-Whale-Widget/public/preload/lib/dsh-isolate.js) | ~~`line: Number.isFinite(it.line) ? it.line : 0` 不兼容 `it.lineIndex` → 上游给 `lineIndex` 时行号静默变 `0`（界面显示「没有行号」）~~ **已修**：新增 `lineNoOf(it)`，`lineIndex`（0 基）**+1** 透传、`line`（1 基）原样，两者都缺才回 0；`test/dsh-isolate.test.mjs` 钉住 |
| ~~B11~~ | [backup.js](file:///e:/Github/Balance-Whale-Widget/public/preload/lib/backup.js) | ~~只 `const { log } = require('./log')`，**整个文件没有 `logErr`**；config / timer 分支的 `writeConfig` / `writeTimer` 返回 `false` 时不抛 → 无条件 `applied.push(...)`，把**写失败上报成成功**~~ **已修**：补 `logErr`；`applyBackup` 新增 `fail(label, detail)`（`logErr` + `errors.push`），config / ledger / window / timer 四个吞错点全改判返回值：失败进 `errors` 而非 `applied`，`ok` 随之 `false`；`test/backup.test.mjs`「写失败进 errors 而不是 applied」钉住 |
| ~~B12~~ | [backup.js](file:///e:/Github/Balance-Whale-Widget/public/preload/lib/backup.js) `decryptSecrets` | ~~失败路径无留痕，而该文件测试头写明这是**「全项目唯一会丢数据的路径」**~~ **已修**：凭据恢复的 `catch` 补 `logErr('[whale][backup] 恢复凭据失败（密码错或备份损坏）', errMsg(err))`；`test/backup.test.mjs`「凭据密码错时报错且不写任何东西」钉住 |
| ~~B13~~ | [check-shared.mjs](file:///e:/Github/Balance-Whale-Widget/scripts/check-shared.mjs) | ~~`catch` 把异常 `String()` 混进 `vals`，再用 `new Set(vals).size === 1` 判一致 → **两侧都读失败时字符串相同被判一致，门禁被绕过**~~ **已修**：读失败单独计数并直接 `bad++`，全部读取成功后才比一致性；改 `.dshwv-amount` 字号即被 `BUBBLE_FONT` 拦下，marker 写错报「读取失败」 |
| ~~B14~~ | [check-shared.mjs](file:///e:/Github/Balance-Whale-Widget/scripts/check-shared.mjs) | ~~覆盖缺口：`TIMER_NOTE_MAX`、`QUOTE_GROUP_MAX`、`SCALE_STEPS` 都没进 `CHECKS`~~ **已补两项**：`TIMER_NOTE_MAX`（三处：`constants.js` / `floating-page.js` / `App.vue`）、`QUOTE_GROUP_MAX`（两处：`store.js` / `App.vue`）已进 `CHECKS`；`SCALE_STEPS`（**一处**：`App.vue`，挂件页已改连续滑块）**无可比对象，不校验**。另加三项气泡校验：`BUBBLE_FONT`（挂件页 vs `floating.css`）、`THEMES.default`、`--dshw-u` |

### 12.3 低优（已修）

| # | 位置 | 问题 |
|---|---|---|
| ~~C1~~ | [assets.js](file:///e:/Github/Balance-Whale-Widget/public/preload/lib/assets.js) | ~~三处选择框 / 读文件的 `catch` 无 `logErr`~~ **已修**：导出保存框 / 导入文件框 / `readFileSync` 三处 `catch` 补 `logErr`（含失败路径） |
| ~~C2~~ | [settings.js](file:///e:/Github/Balance-Whale-Widget/public/preload/lib/settings.js) `dshPickNodeDir` | ~~全文件唯一漏 `logErr` 的选择框 `catch`~~ **已修**：补 `logErr`，全文件选择框 `catch` 一致 |
| ~~C3~~ | [hosts.js](file:///e:/Github/Balance-Whale-Widget/public/preload/lib/hosts.js) | ~~`patchConfig({ ghAccelRefreshedAt: Date.now() })` 不判返回值~~ **已修**：单独 `try/catch` 包住：A1 让写失败抛错，不接会把整个 `refreshIps` 掀掉；现写失败只 `logErr`，已探到的 IP 照样返回 |
| ~~C4~~ | [release.mjs](file:///e:/Github/Balance-Whale-Widget/scripts/release.mjs) | ~~`--dry-run` 仍**真实改写**三处版本号~~ **已修**：先把四处版本文件（`package.json` / `package-lock.json` / `public/plugin.json` / `constants.js`）原文存 `versionBackup`，`finally` 无条件还原 |
| ~~C5~~ | [release.mjs](file:///e:/Github/Balance-Whale-Widget/scripts/release.mjs) | ~~tag 回读校验只比 `body.split('\n')[0]`~~ **已修**：改比**整段正文**（`cat-file` 取头部空行之后内容，行尾归一后全等比较）（脚本自述的事故正是「第一行在、多行正文丢」） |
| ~~C6~~ | [verify-release-zip.mjs](file:///e:/Github/Balance-Whale-Widget/scripts/verify-release-zip.mjs) | ~~`require(plugin.json)` 无 `try/catch`；`-p '*.zip'` 通配未校验文件名~~ **已修**：先 `existsSync` 判在、再 `try/catch` 判可解析，缺文件报可操作诊断而非 `Cannot find module`；下载后 `readdirSync` 列所有 zip，除期望名外还有别的 zip 即失败（防遗留包被静默放过） |
| ~~C7~~ | [store.test.mjs](file:///e:/Github/Balance-Whale-Widget/test/store.test.mjs) | ~~把 `QUOTE_GROUP_MAX` 写成魔法数字 `12`~~ **已修**：`QUOTE_GROUP_MAX` 由 `store.js` 导出（注释标注「仅导出给单测」），测试改用它；补「恰好等于上限不截断」边界（off-by-one 会让配满的一组凭空消失） |
| ~~D2~~ | [floating-page.js](file:///e:/Github/AI/Balance-Whale-Widget/public/floating-page.js) `showRemindBubble` / `show-focus` / `showPassNotice` | ~~计时进行中触发「专注统计」指令完全无反馈（`showRemindBubble` 首行 `if (!bubbleOn || timerActive()) return;` 早退）~~ **已修**：`showRemindBubble(lines, force)` 加 `force` 形参；**用户主动触发**的两处（`show-focus`、`showPassNotice`）传 `!timerFinished` —— 计时运行 / 暂停中照常弹，到点态仍不顶掉（气泡下缘动作条会被 `hideBubble` 的 `clearTimerDone()` 永久清掉）。被动提醒（峰谷 / 预算 / 低余额）保持不打断计时。另补一处配套：force 顶掉正显示着的计时气泡时，`setRemindAutoHide(keepTimerBubble)` 在停留到点后把计时气泡还回去（否则气泡整个消失、只剩环，容易被当成计时停了；用户此前已点收或处于 peek 态则不还；还回去的气泡仍按「计时气泡常驻」开关决定停留）。思考气泡总开关关闭时仍无反馈（所有气泡类反馈一致） |
| ~~D3~~ | [floating-page.js](file:///e:/Github/AI/Balance-Whale-Widget/public/floating-page.js) `hoverAt` / [ipc.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/ipc.js) `whale:probe-cursor` | ~~指针本来就停在鲸鱼上时（页面刚重建 / 挂件刚被拖到光标下），第一下点击会被穿透到下层应用~~ **已修**：窗口平时 `ignoreMouse`，悬停全靠 `pointermove` 建立，指针静止就没有 move 事件。页面启动 350ms 后发 `whale:probe-cursor`，宿主用 `utools.getCursorScreenPoint() − getBounds()` 回 `whale:cursor`，页面调 `hoverAt()` 补一次命中测试 |
| ~~D1~~ | [bubble-edit.js](file:///e:/Github/Balance-Whale-Widget/src/bubble/bubble-edit.js) `newLibId` | ~~随机后缀只有 4 位 base36（约 1.7M 组合），`bubble-editor.test.mjs` 连生成 200 个 id 时生日碰撞约 1.1%，偶发失败会被误读成「本次改动弄坏了」~~ **已修**：后缀改 10 位（`slice(2, 12)`），同毫秒碰撞概率约 1e-9；`store.js#normBubbleLib` 的补号后缀同步 10 位，两处同长 |
| ~~D4~~ | [floating-page.js](file:///e:/Github/AI/Balance-Whale-Widget/public/floating-page.js) `onConfig` + [ThinkingBubbleField.vue](file:///e:/Github/AI/Balance-Whale-Widget/src/components/ThinkingBubbleField.vue) | ~~开了「按压气泡」之后，设置页的「思考气泡」总闸拨到关也不生效：`onConfig` 先按 `cfg.bubbleOn` 赋值、再由 `if (bubbleModelOn) bubbleOn = true` 顶回来，用户看到的就是「开关没反应」~~ **已修**：不动运行链路（顶开是刻意的 —— 只开按压气泡而总闸关着时，点鲸鱼什么都不弹，像开关坏了），改成设置页如实呈现：`modelOn` 为真时该开关置灰 + 说明「先关掉「按压气泡」」，并**撤掉按压气泡卡里那份同名开关**（留一个置灰副本只会持续引出「为什么两个」），总闸只留「挂件外观」卡一处入口；`test/thinking-bubble.test.mjs` 同时钉住「唯一入口 / 置灰」与页面那行顶开，两边口径不许各自漂移 |

### 12.3.1 v1.17 / v1.18 待办与计时的防回退结论

| 位置 | 结论（不要回退） |
|---|---|
| [ipc.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/ipc.js) `whale:todo` | 编辑类 op（`rename` / `remove` / `due` / `est` / `move`）**必须经 `TODO_VIA_SERVICES` 委托 `services`**，不在路由层重写业务语义 —— 删除要留 undo 快照、改提醒要重置两套幂等位，复制一份就一定会漂移。`test/todo-ops.test.mjs` 钉住「允许列表 = `TODO_OPS` 常量」与这条委托 |
| [floating-todo-edit.js](file:///e:/Github/AI/Balance-Whale-Widget/public/floating-todo-edit.js) `REMIND_KINDS` | kind 合法值必须与 `reminders.normKind` 同名：`once / daily / **weekdays** / weekly`。写成 `workday` 会被宿主静默归一成 `once` —— 用户选「工作日」，实际变成一次性提醒，且没有任何报错 |
| [floating-todo-edit.js](file:///e:/Github/AI/Balance-Whale-Widget/public/floating-todo-edit.js) `convertRemindAt` | `once` 的 `remindAt` 是**绝对 ms**，其余形态是**当天分钟数**。切换形态时必须就地换算，否则「每天 09:00」会变成 1970-01-01 的某个分钟数 |
| [floating-page.js](file:///e:/Github/AI/Balance-Whale-Widget/public/floating-page.js) 自动衔接 | 「到点自动接下一条」**必须受 `todoAutoNext` 门控（默认 false）**，且有 5 秒等待期 + 可见的「取消衔接」。v1.15 删掉的 `timerAutoNext` 根因就是无条件生效；`AUTO_NEXT_DELAY_MS` 从 1500ms 提到 5000ms 是因为 1.5 秒既读不完那句提示、也来不及点取消 |
| [floating-todo-edit.js](file:///e:/Github/AI/Balance-Whale-Widget/public/floating-todo-edit.js) `row` 进度点 | `est` clamp 到 99，**点数必须压到 8 个以内**（`Math.min(it.est, 8)`，第 8 个点代表「8 轮及以后」；精确数字放 `title`「已完成 x / 预估 y 轮」）。按 `est` 原样画 99 个点会把整行撑爆、待办文字被挤到看不见。v1.17 起渲染实体已从 `floating-page.js` 迁到 `floating-todo-edit.js` |
| [floating-todo-edit.js](file:///e:/Github/AI/Balance-Whale-Widget/public/floating-todo-edit.js) `dragHandle` | **只有 `⠿` 手柄带 `draggable`，行本身不能设** —— 整行可拖会让「按下即进入拖拽」，勾选框 / 「开始」按钮的 click 被吞；且 pointer 方案在置顶浮层移出屏幕后收不到 `pointerup`，行会永久卡在拖拽态（`dragend` 由 Chromium 保证触发）。`test/todo-ops.test.mjs` 钉住「`el.draggable = true` 不得出现」 |
| [settings.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/settings.js) `todoMove` | **先 `splice` 摘出、再找 `beforeId` 下标**。先找再摘会让「往后挪」（目标原本在被摘条之后）停错一格 —— 下标已左移一位。只调数组顺序、不动任何条目字段（已完成的条目也保持原位，挂件渲染只筛未完成的）。`test/todo-undo.test.mjs` 覆盖往前 / 往后 / 挪到末尾三种 |
| [floating-todo-edit.js](file:///e:/Github/AI/Balance-Whale-Widget/public/floating-todo-edit.js) `dragover` 委托 | 指针在**自身行 / 已完成灰行 / 清单空白**上时必须先 `clearDropMarks()` 再 return —— 只 return 会让上一次划过的行留着高亮，松手按旧落点排序（用户明明已经移开了）。同一行同半边不重设 class（`dragover` 每几十毫秒一次，反复 remove/add 会让高亮闪）。`dragend` 里**先读落点、再清标记**，顺序反了永远读不到 target |
| [floating-page.js](file:///e:/Github/AI/Balance-Whale-Widget/public/floating-page.js) `renderTodoMenu` | 容器级 `dragover` 监听只在清单容器上挂**一次**（`WhaleTodoEdit.bindDrag()`）—— 行是每次重画出来的，挂到行上会随重画重复叠加 |
| [floating-page.js](file:///e:/Github/AI/Balance-Whale-Widget/public/floating-page.js) `rowTimerHistory` | 「最近计时」**必须在 `rowTimerConfirm` 之前 append**：放弃确认问的是「要不要放弃这一轮」，被别的行隔开就看不出在问谁（`test/focus-todo-hub.test.mjs` 的组顺序断言与相邻断言两处钉住）。数据只来自 `whale:focus-session` 单条回推，**不另建历史存储** —— 计时状态机只有一条，另起一本账会让同一件事有两本；时间格式复用页面已有的 `fmtHm`，别再造一个 |
| [ipc.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/ipc.js) `whale:focus-session` | 回推取**裁剪后的末条**（`normSessions` 已按结束时刻升序排过），发送失败只 `logErr` 不影响记账。`floating.js` 的 `handlers` 表必须有 `focusSession: []` —— 漏了 `on()` 会静默丢弃，页面表现为「最近计时永远空白」且无任何报错 |

### 12.3.2 外部 dsh 识别：管理员启动 + 短命令（2026-11-30）

| 位置 | 结论（不要回退） |
|---|---|
| [dsh.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/dsh.js) `externalPid` / `portOccupiedByOther`、`probePort` | 挂件/设置页认「别的终端跑的 dsh」原本只靠**进程命令行**（`looksLikeDsh`：命令行里有 `@deepseek-ai/dsh` 路径）。用户报「外部终端**以管理员身份**启动 dsh 后挂件显示未运行、启动按钮还被禁用」，两条洞叠加：① **管理员权限墙** —— 高完整性进程的命令行普通权限插件读不到（wmic / CIM 返回空），`looksLikeDsh` 判 `null` → 认不出；② **短命令漏判** —— 终端里敲的多是 `dsh web` / `dsh.cmd web`，命令行里没有完整路径。修法：`probePort` 并行加第四路**本机 HTTP 指纹**（`dsh-web.js` 的 `probeDshWeb`，GET 配置端口首页认 dsh 认证页的 `dsh-device-pairing` / `Connect to this Host` 字样），不读进程、不受权限墙限制，写进 `probe.webDsh`；`externalPid` 的判据变成「命令行证明 **或** HTTP 指纹证明」，且**仍要求进程名像 node/dsh**（光凭 HTTP 指纹不认，避免把端口上随便一个能吐 HTML 的程序说成 dsh）。`portOccupiedByOther` 同步：HTTP 指纹认出是 dsh 就不再报「非 dsh 占用」。⚠️ `probe.webDsh` 必须在 `resetProbe()` 与 `configure()` 换端口时清零，否则残留 true 会误判。`test/dsh-port-change.test.mjs` / `test/dsh-web-alive.test.mjs` 钉住 |
| [dsh-web.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/dsh-web.js) `looksLikeDshCli` | 管理员终端短命令正则（`dsh web` / `dsh.cmd web` / `dsh.exe` / `node dsh web`）必须**锚定行首且后接空白或结尾**：否则普通程序命令行里带个 dsh 字样（`node my-dsh-tool.js`、`foo --name=dsh`）就会被误认成 dsh —— 这正是旧判据「只看进程名把裸 node 探针说成外部 dsh」的反面。`dsh.js` 的 `looksLikeDsh` 完整路径正则与本函数组合；`test/diagnostics.test.mjs` 的正反例钉住 |
| [useDshStatus.ts](file:///e:/Github/AI/Balance-Whale-Widget/src/composables/dsh/useDshStatus.ts) `dshStatus(deep)` | 首次进「开发者」Tab 曾显示「未运行」、二次进入才对。根因：宿主 `dshStatus()`（`settings/dsh-core.js`）是「异步触发 `probePort` + **立即回旧快照**」，首帧读到的是空缓存；而探测在管理员场景要 wmic 失败回退 CIM（实测 185ms+137ms）+ netstat/tasklist/父链上溯 + HTTP 指纹，单次 600ms 补读早于探测完成。改成**链式多点补读**（0.5/1.7/3.7s），探到 `external \|\| running \|\| portOther` 即停，全部走 `laterStatus` 登记（卸载时清）。⚠️ 不要退回单点 `setTimeout`：既会在已卸载组件上写状态，又赌不对探测耗时。`test/dsh-status.test.mjs` 钉住 |

### 12.3.3 dsh 崩溃自动重启的仲裁（2026-11-30）

| 位置 | 结论（不要回退） |
|---|---|
| [dsh.js](file:///e:/Github/AI/Balance-Whale-Widget/public/preload/lib/dsh.js) `shouldAutoRestart` / `adoptChild` 的 `exit` 处理 | 参考外部 dsh 壳插件加了「崩溃自动重启」，但本项目 dsh 退出已有四条路径（exit 清理 / `watchChildGone` 重启补启 / `stop()` 用户结束 / `stopOnQuit` 插件退出），自动重启必须逐条仲裁，否则「关不掉」或「重复拉起」。判据全在纯函数 `shouldAutoRestart`：开关 `dshAutoRestart`（默认关）、`stopping`（用户结束）/`quitting`（插件退出）/`busy`（更新）/`restartWatching`（重启等待中）/ 正常码 / 端口占用错误 任一命中都不重启，连续达 3 次也不再试。⚠️ 三个易错点：① 退出瞬间的 `stopping` 要在清状态**前**捕获（`wasStopping`），否则读到复位后的 false 会把「用户结束」误判成崩溃；② 自启动走 `start({fromCrash:true})` **不清** `crashRetries`，否则每次重启清零、3 次上限失效；手动 `start()` 才清零；③ 稳定运行超 `CRASH_RESET_MS`(60s) 的崩溃先清零计数再判，让偶发崩溃重新获得 3 次机会。退避定时器 `unref()`、开关关闭 / 用户结束 / 插件退出时 `cancelCrashRestart()`。`test/dsh-crash-restart.test.mjs` 钉住每个仲裁点 |

### 12.3.4 输入白名单漏网续篇（2026-12-02）

> 审核 1.16.0 第 1 条（渲染层传路径给 preload 直接读写）与第 2.2 条（请求任意 URL）的**漏网续篇**：
> 首轮只在「最显眼的三处」加了白名单，审计发现覆盖面说小了，且 URL 侧最后一步根本没落地。
> 修正口径：**白名单要按收敛面的文件清单管，不按「我记得改过几处」管**。

| 位置 | 结论（不要回退） |
|---|---|
| `util.js` `validProfile` / `market-link.js` `safeWebUrl` | 两处都是零依赖叶子里的唯一真源。`validProfile` 与历史 `dsh.js#PROFILE_RE` 完全同口径（`^[a-z0-9][a-z0-9._-]*$/i`，`String()` 归一后判定），所以数字 `123` → `'123'` 是合法 profile，不是漏洞；`safeWebUrl` 只放行 http(s) 绝对 URL，返回归一后的 `href`。任何新入口都不许再写一份正则。 |
| `settings/dsh-patch.js` `dshPatchPath` / `dsh-backup.js` `targetFiles` / `dsh-dump.js` `collectDshDump` | profile 既是路径片段又是 `child_process` argv。首轮已收敛到 `validProfile`；非法值在 `dshPatchPath` 返回 `''`、在 `targetFiles` 返回空清单、在 `collectDshDump` 回落 `web`（后两处是 UX 语义，不是穿越）。 |
| `diagnostics.js` `buildContext` / `settings/market-compat.js` `pluginManifest` + `blockedByPolicy` / `settings/market-pnpm.js` `profileDirOf` | **审计发现漏网**：这三处直接 `path.join(home, 'profiles', profile, …)`，而 profile 可经 `window.services` 传入。已统一过 `validProfile`；`diagnostics` 的 profile 来自 `dsh.snapshot()`，仍加闸门是为了防止以后改输入源时静默退化。 |
| `dsh-market.js` `buildSources` / `fetchRegistryLatest` 与 `settings/market-read.js` `marketPing` | 页面传的 `customUrl` / `registry` / `registries[].url` 都进 `fetch`。`buildSources` 是所有抓取来源的唯一收敛点（非法 custom 丢弃、非法 registry 回落内置镜像）；`fetchRegistryLatest` 与 `marketPing` 各自再兜一层，非法 URL 一项请求都不发。 |
| `dsh-host-compat.js` `fetchFacts` | **审计发现漏网，且是自述里最后一步根本没执行的那条**：`dshHostCompatCheck({ packages, registry })` 的 registry 来自页面，直接拼 `<registry>/<pkg>/latest`。现在唯一收敛点 `fetchFacts` 过 `safeWebUrl`，非法 registry 直接 `FETCH_FAILED`，零请求。 |
| `assets-packs.js` / `skin-packs.js` `sourceChain` | 低危收尾时发现的同类漏网：设置页可把自定义下载前缀直接传给 `downloadSharedSkin(id, prefix)` / `downloadSkinPacks(prefix)`，原样拼 `p + origin` 进 fetch。现在两处 `sourceChain` 都过 `safeWebUrl(prefix)`，非法前缀整条丢弃；`assets-packs.labelOf` 同步用归一后的值，避免标签判不出来。 |
| `ipc.js` `whale:open-builtin` / `whale:open-external` | 二轮自检发现的低危一致性缺口：页面传来的外链 URL 原先只用 `/^https?:\/\//i` 前缀判断，`file:` / `javascript:` 挡得住，但 `http://` 这类畸形串会漏到 `ubrowser` / `shellOpenExternal`。两处统一改走 `safeWebUrl`，同时把归一后的 `href` 传给下游；非法值只记日志、不打开。 |

**防回退**：`check-shared.mjs` 新增两条门禁，按文件清单逐处核对 `validProfile` / `safeWebUrl(o.registry)` / `safeWebUrl(prefix)` 是否还在，并要求 `ipc.js` 的 `open-builtin` / `open-external` 两处都出现 `safeWebUrl(data && data.url)`（只修一处也会红），少一处 prebuild 当场红；`test/check-shared.test.mjs` 正反两向钉死（好样本绿 / 任一处删掉必红 / IPC 只修一处必红），`test/security-input-guard.test.mjs` 钉死纯函数与「非法 registry 零 fetch」。

### 12.4 待修（未处理）

| # | 位置 | 问题 | 处置建议 |
|---|---|---|---|
| — | — | （暂无待修项） | — |

