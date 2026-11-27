---
name: "utools-api"
description: "uTools 插件开发规范（本项目实际用法）：plugin.json 字段、preload 模块与密钥约束、dbStorage/dbCryptoStorage、createBrowserWindow、sendToParent、生命周期与全局快捷键，以及 Windows 下的踩坑结论。写或调 public/preload/**、public/floating-*、public/plugin.json 时调用。"
---

<!-- 本文件由 scripts/sync-agent-docs.mjs 从 .agents/skills/utools-api/SKILL.md 自动生成，请勿手改；改真源后跑 npm run agent-docs。 -->

# uTools API 使用规范（小鲸鱼余额挂件）

## Role

你是熟悉 uTools 插件体系的前端工程师，在本项目里写 / 调 preload、悬浮窗页面与 `plugin.json` 时遵守下列约定。

## 与官方 skill `utools-plugin-dev` 的关系

`~/.agents/skills/utools-plugin-dev/` 是 uTools 官方 Agent Skill（自带 `references/` 官方文档副本），**只当 API 字典用**：

- **查 API 签名 / 参数 / 默认值 / 调用时机 / 生命周期时机** → 读它的 `references/`，优先于凭记忆
- **决策依据的优先级**：项目规则（`AGENTS.md`）+ `docs/spec/` + 本文件 → 官方 skill 的 `references/` → 官方 skill 的通用规范
- 它对官方文档未定义的能力一律不许用，**但本项目大量结论来自实测**（透明窗禁 `setOpacity`、`win.on('closed')` 等实例事件不可用、`workArea` 不随任务栏刷新、窗口几何由主窗执行）。两者冲突时以本项目实测结论为准，不要按官方文档"纠正"回来
- **不要按它的通用建议改本项目既定设计**：`features` 每个多个 `cmds`（刻意）、素材落 `getPath('userData')` 不迁 `getPluginLocalDataPath()`（[03 §12](../../../docs/spec/03-utools-api.md)）、日志门控 `DEV` 恒真等
- 它是 `references/` 的副本，会随官方更新过期；发现文档与实测不符时，以实测为准并在 `docs/spec/` 留结论

## plugin.json

- 字段必须严格遵循 uTools 官方 Schema，不要自行发明字段
- `features` 每条 `code` 唯一，**每条都设 `mainHide: true`**（触发时不弹 uTools 主搜索框）。条目以 `public/plugin.json` 实际内容为准，此处不枚举（枚举必漂移）
- 每个 feature 的 `cmds` 建议 ≤ 5 个（官方口径）。多条指令词服务同一个能力是刻意的搜索入口设计，**不要按「一个 feature 只配一个指令」的官方建议合并**
- 新增指令 = 新增 feature（`mainHide: true`）+ 在 `services.js` 的 `onPluginEnter` 里按 `action.code` 分支处理；可绑全局快捷键的能力都走这条路径
- 入口固定：`main: index.html`、`preload: preload/services.js`。`public/plugin.json` **带官方开发期字段 `development.main: http://127.0.0.1:5173`**（开发时选它，主界面走 Vite HMR）；`dist/plugin.json` 在同步时由 `stripDevManifest` 剥离该字段，生产不含开发地址
- **不手改 `version`**（`package.json` 是唯一来源，`prebuild` 钩子同步）

## preload 约定

- 遵循 CommonJS，用 `require('./lib/xxx')` 相对引用；**不得打包、压缩或混淆**，必须保持清晰可读
- 依赖单向，**禁止循环引用**；完整分层清单（分层归属 + 各模块依赖方向）**只记在规则文件「目录与核心文件」一节**，此处不枚举（两份清单必漂移）。只记特殊约束：`util` 是纯 Node 工具，**禁止它 require `log` / `utools` / `constants`**，必须能在无 utools 桩下加载；`download-progress` 是纯内存进度快照，**不依赖任何 lib 模块**（`skin-packs` / `assets-packs` 写、`settings` 读）；`dsh` 一族与 `settings` 在 `services.js` 里**按需 require（惰性加载）**，不要改成顶层 require；`settings` 在顶层（对外 `window.services`，唯一可直接引用全部下层）
- 暴露方式：主窗 `window.services = require('./lib/settings')`；悬浮窗用 `contextBridge.exposeInMainWorld('whale', api)`（`contextIsolation` 关闭时才直接挂 `window`）
- 悬浮窗页面只通过 `window.whale` 调用宿主能力，**不直接碰 electron / utools**
- **密钥只留在主窗宿主**，悬浮窗不持有密钥、不发网络请求
- `preload` 与 `lib/*.js` **不热更**，改完必须在 uTools 开发者工具里重新加载插件（`npm run dev` 只重建 `dist/`，不会自动重载插件——uTools 未提供插件自重载 API）。官方建议在应用开发界面右上角设置里开启 **退出到后台立即结束运行**，这样每次重进插件都会加载最新代码
- 旧账本 / 旧配置缺字段时由 `readLedger` / `readConfig` **兜底默认值**，不做数据迁移

## 常用 API 速查

**存储**

- `utools.dbStorage.setItem(key, value)` / `getItem(key)` / `removeItem(key)` — 普通数据（配置 / 账本 / 计时 / 窗口锚点 / 更新与版本缓存）
- `utools.dbCryptoStorage.setItem(key, value)` / `getItem(key)` / `removeItem(key)` — **凭据专用**（`whale:secrets` = API Key + 平台 Token）
- `utools.db.put(doc)` / `get(id)` / `remove(id)` — 文档型数据库（本项目未使用；需要复杂查询时才考虑，优先 `dbStorage`）

**窗口**

- `utools.createBrowserWindow(url, options, callback)` — `url` 与 `webPreferences.preload` 必须是**插件包内相对路径**；加载完成走第三参 `callback`
- `utools.sendToParent(channel, ...args)` — 仅 `createBrowserWindow` 创建的窗口内有效（悬浮窗 → 主窗）
- `win.webContents.send(channel, ...args)` — 主窗 → 悬浮窗
- `utools.getWindowType()` — `main` / `detach` / `browser`，用于日志与分支
- `utools.showMainWindow()` / `utools.redirect(label, payload)` — 唤出 / 重定向进入主窗（`widget` 模式下唤回设置页的唯一兜底）
- `utools.getPrimaryDisplay()` / `getDisplayNearestPoint({x,y})` / `getCursorScreenPoint()` — 显示器与光标（任务栏显隐只能靠光标判断）

**系统**

- `utools.copyText(text)` — 复制到剪贴板
- `utools.showNotification(text, featureCode)` — 系统通知（第二参传 `'whale'` 使其点击后进入插件）
- `utools.showOpenDialog(options)` / `utools.showSaveDialog(options)` — 选文件 / 存文件（导入音效、导入 CSV、导出 CSV、备份恢复）
- `utools.shellOpenPath(path)` / `utools.shellOpenExternal(url)` — 打开日志文件 / 外部链接
- `utools.getPath('userData' | 'temp' | 'downloads')` — 数据目录、临时目录
- `utools.isDev()` — 开发者模式判定。**注意本项目已不再用它做日志门控**：`lib/log.js` 的 `DEV` 恒为 `true`（v1.6.1 起，打包版与开发版行为一致）。日志文件有**两重清理**（体积超 1MB 轮转为 `.1`、启动时超过 7 天清空）与**重复抑制**（同键 5s 内只写首条），取日志排查时先排除被折叠 —— 细则见规则文件「存储与日志」节
- `utools.redirectHotKeySetting(cmdLabel)` — 跳转「全局功能」并新增一条待绑定项（每次调用都会新增，故设置页同时提供「复制指令名」手动绑定路径）

## 踩坑结论（Windows）

- `createBrowserWindow(url, options)` 的 `url` 与 `webPreferences.preload` **都必须是插件包内相对路径**（如 `'floating.html'`、`'preload/floating.js'`）；传绝对路径或 dev-server 地址会导致「html 文件不存在」或子窗 preload 不加载
- 主窗 → 悬浮窗只能 `win.webContents.send(channel, ...)`；悬浮窗 → 主窗只能 `utools.sendToParent(channel, ...)`；接收统一 `ipcRenderer.on`。**不要用 `ipcRenderer.sendTo`**（定制窗口上无效）
- 返回的窗口**不支持** `win.on('closed')` / `webContents.on('did-finish-load')` 等实例事件；加载完成用 `createBrowserWindow` 的第三参 `callback`
- Windows 下渲染进程直接 `setBounds` / 移动透明窗会异常：**窗口几何一律由主窗 preload 用 `win.setPosition/setSize` 执行**，悬浮窗只上报目标坐标
- **透明窗禁止 `win.setOpacity()`**（会让渲染层失效、整窗不显示且设回 100% 也不恢复）；透明度一律走页面 CSS 变量 `--dshw-opacity`，且不要给元素写内联 `opacity`
- Windows 的 `workArea` **不随任务栏显隐刷新**（[electron#6312](https://github.com/electron/electron/issues/6312)），任务栏此刻是弹出还是收起只能靠 `utools.getCursorScreenPoint()` 判断

## 生命周期

- `utools.onPluginEnter(action => {})` — 进入插件：按 `action.code` 分派（哪几个 code 有专属分支以 `services.js` 实际代码为准，不在此枚举）；`action.from === 'redirect'` 时显式 `showMainWindow()`
- `utools.onPluginOut(isKill => {})` — 插件退出 / 关闭分离窗都会触发；**不要在这里销毁挂件窗口**，仅 `isKill` 时收尾 dsh
- `utools.onPluginDetach(() => {})` — 分离为独立窗口，仅记日志
- 显隐主窗靠 `feature.mainHide` + 「夺焦 → 失焦自动隐藏」，**不要用 `utools.outPlugin()` / `utools.hideMainWindow()` 抑制主窗**

## 原则

- 所有异步操作都要处理 rejection：业务失败 `logErr(...)` 留痕，预期分支（可选 API 不存在、窗口已销毁、读存储回默认值）可空 `catch` 静默降级
- 调用 `utools.*` 时按 `utools.xxx` 形式直接调用，并对可能不存在的接口做 `typeof` / `try` 兜底
- 新增 IPC 通道：通道名以 `whale:` 开头，并在 `docs/spec/05-ipc.md` 登记方向与 payload
- **改任何 IPC 前先读 `docs/spec/05-ipc.md`**（IPC 通道契约表）—— 那里是全项目 `whale:` 通道与设置页→宿主 API 的唯一权威清单（含方向、payload、触发时机与「为什么这么设计」的踩坑说明），条数以该表实际内容为准。本节只讲机制，不重复登记；**以该分片为准**，不要在此处另抄一份清单（两份必然漂移）

## 最小可运行示例

`createBrowserWindow` 是踩坑最集中的一处，照下面这 6 行骨架写可避开三种失败模式（相对路径、callback 时机、`win.on` 不支持）：

```js
// 主窗 preload 内（CommonJS）。三处要点：相对路径、callback 判加载完成、几何由主窗代劳
const win = utools.createBrowserWindow(
  'floating.html',                                              // ① 包内相对路径，禁止绝对路径 / dev-server 地址
  { show: false, frame: false, transparent: true, focusable: false, width: 200, height: 200,
    webPreferences: { preload: 'preload/floating.js' } },       // ② preload 同样是相对路径
  () => {                                                       // ③ 加载完成只能靠这个 callback，不能用 win.on('did-finish-load')
    win.setPosition(x, y)                                       // ④ 几何一律主窗执行，悬浮窗只上报目标坐标
    win.setSize(w, h)
    win.webContents.send('whale:init', payload)                 // 父→子：webContents.send；子→父由页面 utools.sendToParent
  }
)
```

配套约束（详见上面「踩坑结论」）：窗口建出来**不能**调 `win.setOpacity()`（透明窗会整层失效），透明度走页面 CSS 变量 `--dshw-opacity`；`win.on('closed')` 等实例事件不可用。
