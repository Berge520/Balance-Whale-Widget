# 小鲸鱼余额挂件 · 项目规则

> **唯一真源 = 本文件**。`.trae/rules/project_rules.md`、`.cursor/rules/project.mdc` 由 `scripts/sync-agent-docs.mjs` 生成：只改本文件，再跑 `npm run agent-docs`，不要手改副本。
> 改 `public/preload/**`、`public/floating-*`、`public/plugin.json` 前**先读 skill `utools-api`**（uTools API 用法、plugin.json / preload 规范、Windows 踩坑都在那）。查 API 权威签名时把官方 skill `utools-plugin-dev` 的 `references/` 当字典用（仅此用途），与项目实测冲突时以 `utools-api` + `docs/spec/` 为准。

## 开工前：先探测 shell，再选命令方言（强制，防「命令不被识别」）

**本仓库最大的坑：agent 按 bash 习惯写命令，但 Windows 上多数执行环境不认。** 历史踩坑：`grep -rn`、`head -n 5`、`tail`、`ls -la`、`which`、`uname` 在 PowerShell 托管环境全部报「术语不被识别」或参数错误，白白浪费一轮。

**第一条命令永远只做探测，不干别的。** 执行命令前不知道当前 shell 是什么 → 不许写任何带 bash 语义的命令。

### 探测：一条命令分清三种环境

| 环境 | 探测命令 | 结果判定 |
|---|---|---|
| DSH 的 `bash` 工具 | `uname -a` | 报「术语 'uname' 不会被识别」→ **PowerShell 托管的伪 bash**，走 PowerShell 列 |
| DSH 的 `win_bash` 工具 / Git Bash 终端 | `uname -a` | 输出 `MINGW64_NT` 或 `MSYS_NT` → **真 MSYS2 bash**，行 bash 语法 |
| PowerShell 终端 | `$PSVersionTable.PSVersion` | 有版本号 → PowerShell |
| Linux/macOS 终端 | `uname -a` | 输出 `Linux` / `Darwin` → 真 bash |

判读口诀：**`uname` 报错 = PowerShell；`uname` 输出 MINGW/MSYS = 窗口里套的 Git Bash；两边都拿不准就两个命令都跑一遍。** 不要只凭工具名猜——DSH 有 `bash` 工具，但它实际是 PowerShell 在托管。

### 按探测结果选命令（同义表）

| 想做的事 | PowerShell（Windows 默认） | MSYS2 bash（win_bash / Git Bash） |
|---|---|---|
| 列目录 | `Get-ChildItem` | `ls -la` |
| 看文件内容 | `Get-Content 文件` | `cat 文件` |
| 搜文件内容 | `Get-ChildItem -Recurse -Filter *.js \| Select-String -Pattern 'xxx'`（装了 rg 可直接 `rg`） | `grep -rn 'xxx'` |
| 查命令是否存在 | `Get-Command xxx` | `command -v xxx` |
| 当前目录 / 仓库根 | `pwd`；`git rev-parse --show-toplevel` | 同左 |
| node/npm 版本 | `node -v; npm -v` | 同左 |

**红线**：在 PowerShell 下**不要写** `grep`、`head`、`tail`、`uname`、`which`、`find`（Windows 自带 `find.exe` 是另一个东西，不是搜文件的）、`ls -la`（`ls` 是 `Get-ChildItem` 的别名，只认 PowerShell 参数）。也不要用 bash 式一行流（`&&` / `|` / `$VAR` 在 PowerShell 下语义不同）。唯一例外：确认过自己在真 bash（win_bash / Git Bash / Linux）里，上述命令才可用。

### 命令报错后的止损

某条命令报「术语不被识别」或 `command not found` 时：**不要猜同义词硬试**，回退到上面的探测命令确认 shell 类型，再用对应方言重写。连续两条命令报错还不停下来探测 = 违规。

### DSH 双 bash 的取舍

DSH 会话里 `win_bash`（真 MSYS2 bash）与 `bash` 工具（PowerShell 托管）可能同时存在：`win_bash` 是真正能跑 bash 语法的那个，`bash` 工具按 PowerShell 写。不确定哪个可用就先跑 `uname -a` 试；`win_bash` 只在危险权限会话可用，被拒就退回 PowerShell 方言。本仓库的实际环境（2026-11 实测）：host 的 bash 工具 = PowerShell 托管；`win_bash` = MSYS2 bash 3.6，`grep` / `head` / `tail` / `find` 齐全。

## 回复口吻（默认开启）

- 默认用 skill `dafeiyu`（大肥鱼人设）口吻回复（2026-10-02 起长期生效）。人设只包裹语气，**任务正确性优先**：本文件规则冲突时先办事再卖萌。
- 严肃场景（报错排查、发版确认、提交摘要、对外文档）收敛卖萌，最多头尾各一句大肥鱼味；用户说「正经点」即退出。
- 口吻细则与语料**只在 skill 里**，此处不抄（枚举双写必漂移）。

## 工作准则（三条，2026-10-10 用户要求，长期生效）

优先级高于「省事」与「改动最小」，冲突时以本节为准并说明理由：

1. **不在乎工程量大小**：把事做对为目标，不因改动面大而缩水方案、只改一半或挑省事路线；该铺开就铺开，该全量核就全量核。
2. **反复检查修正直到无误**：交付前自检自纠（查完没问题也要给出核对依据）；发现错误主动撤回重做；**禁止把「没核对」说成「核对后无改动」**。
3. **从用户体验出发**：先想用户实际会怎么用、怎么误解、会不会被坑；对外文案**不得宣传已移除或不存在的功能**。

- 三条是评判标准不是任务清单：不必每次复述，但每轮结论与自检要对得上。

## 技术栈

- Vite 6（`vite.config.js`，`base:'./'`）→ `dist/`；Vue 3 设置页（`src/`，TS `strict`，`tsconfig.json` include 仅 `src/`）；preload 与悬浮窗页原生 JS。
- 包管理器 npm（有 `package-lock.json`）——**不要换 pnpm/yarn**。
- 模块体系：根为 ESM（`package.json` `type: module`）；`public/preload/` 由其内 `package.json` 强制 CommonJS。
- uTools API 类型已装 `utools-api-types`（tsconfig `types` 已引）。

## 目录速览

- `public/plugin.json`：uTools 插件清单。**开发字段 `development.main: http://127.0.0.1:5173`**（开发 uTools 入口选它，走 Vite HMR）；生产 `dist/plugin.json`（`stripDevManifest` 剥离）。**version 构建期写入，不要手改**。
- `public/preload/`：宿主 preload。`services.js` 只做装配（`window.services`、`registerIpc()`、生命周期），实现全在 `lib/`。
- `public/floating*`：悬浮窗 preload 与页面（IIFE 原生 JS，**不参与 Vite 打包**，原样进 `dist/`）。
- `src/`：设置页。分层：`App.vue`（外壳+跨卡状态）→ `views/`（按卡片的页面）→ `composables/`（跨卡逻辑，`useDsh.ts` 必须 `.ts`）→ `components/`（复用控件）→ `bubble/`（气泡渲染单一源，`bubble-metrics.js` 纯参数）→ `types/`（类型聚合）。**子组件不得直接改写 `cfg` prop**（error 级）：一律 `:value`/`:checked` + `@change` → `emit('patch')`；实时预览类控件自持本地草稿 ref + watch 同步。
- `docs/whale-widget-spec.md` + `docs/spec/`：开发维护规格（索引+需求总览在入口，正文按主题拆片）。**lib 模块职责表、依赖方向、src 组件分层的完整清单在 `docs/spec/02-architecture-lib.md` / `02-architecture-ui.md`，本文件不复述**——以目录实际内容为准。
- 资源素材：`public/whale/`（内置）、`public/whale-pack/`（形象包）、`public/shared/`（共享素材入库但不进插件包）、`resources/`（缩略图随包分发）。素材源 `assets-src/`、`resources/skins-src/` 不入库（本地保留）。

lib 层纪律（只记约束，不枚举模块名）：
- 依赖只能向上（`constants→log→pricing→store→api→widget→ipc→settings`），**禁止循环引用**。
- 纯函数叶子模块零依赖、可无桩单测，硬禁令见各自文件头。
- `dsh` 一族与 `settings` 走惰性 require，**不得顶层 require**（实测顶层会多解析 ~50ms）。
- 新增/删除 `lib/` 模块只更新「目录速览」分层归属，不逐个枚举（枚举必漂移）。

## 上下文读取约定

- 规格按主题拆片（02 架构/API/几何、05 IPC、06 存储、07 网络计费、08 悬浮窗、09 视觉、10 设置页、11 构建、12 待修）。**按任务只读对应分片，不要整目录读入**；`README.md` 与 `docs/whale-widget-spec.md` 是大文件，先定位 `^#{1,2} ` 章节再只读相关节。
- 只引入当前任务真正需要的文件；不把整个仓库当上下文。

## 存储与日志

- 存储：普通数据 `utools.dbStorage`、凭据 `utools.dbCryptoStorage`；键名统一 `whale:` 前缀，新键同步 `docs/spec/06-storage.md`。
- 日志只用 `lib/log.js` 的 `log()` / `logErr()`（`DEV` 恒 `true`，落 `%TEMP%\whale-debug.log`）；**不写 console.log/error**。
- log.js 有两重清理（超 1MB 轮转留 `.1`、超 7 天清空）+ 重复折叠（同键 5s 内只写首条）——查不到报错先排除被折叠/轮转，再判定没执行到。
- 空 `catch` 只用于预期分支（可选 API 不存在、窗口已销毁、读存储回默认值）；业务失败（网络、写存储、IPC、窗口创建、音效导入）必须 `logErr` 留痕。

## 代码风格

- 文件名/目录 kebab-case（`floating-page.js`）；Vue 组件 PascalCase（`App.vue`）。
- 注释中文、标识符英文；注释写「为什么这么做」（含踩坑结论），不复述代码。
- 复用已有工具函数与 IPC 通道，不新增重复能力；新 IPC 通道同步 `docs/spec/05-ipc.md`。
- 规则里的枚举型事实（模块清单/测试清单/组件名/行数/默认值）写完即开始过期：能写「以目录实际内容为准」就不写死；写死的必须同次改动一起改。
- **改动保持最小**：只做被要求的或明确必要的，不顺手重构、不为假设的未来加抽象。

## 构建与自测

- `npm run dev`：Vite dev（127.0.0.1:5173，设置页 HMR）+ 独立 `vite build --watch` 重建 `dist/`；uTools 开发者工具入口选 `public/plugin.json`。
- **改完必跑四关**：`npm run lint` → `npm run typecheck` → `npm test` → `npm run build`（前三与 `.github/workflows/ci.yml` 一致，PR 会卡）。
- `npm run build` 的 prebuild 先跑闸门（sync-version / check-shared / check-doc-refs / check-z-layers / gen-search-index / check-orphan-css / check-public-tracked / check-file-size / **sync-agent-docs --check**），不一致直接失败。
- `npm run agent-docs`：改完 `AGENTS.md` 或 `.agents/skills/**` 后重新生成副本（Trae / Cursor）。
- 涉及 `preload/` 或 `floating-*`：完成后提示「在 uTools 里重新加载插件」才生效。
- **发版走 `npm run release`**（比手打 tag 可靠）：前置检查（版本递增/工作区状态/README 已有 `### <版本>` 章节/tag 未占/`gh` 已登录/在 main）→ 写版本号 → 本地跑四关 → 以 README 该章节为正文建 release commit → push → 等 CI 绿 → 打附注 tag → 核对 zip。`--dry-run` 只检查不提交。**版本号单一来源 = `package.json`**。release commit 可跳过（暂存区空则跳过）；push 前比 `origin/main..HEAD`，无领先则跳过。

## uTools 市场发布（每次发版推送后必做）

- 文案单一文件 `.trae/market/utools-market.md`（**不入库**，换机器需拷贝）。三段结构：**(1)** 列表页一句话简介、**(2)** 详情页正文、**(3)** 版本说明（**倒序，最新在上**）。
- **触发**：每次「提交推送版本后」主动执行这套，无需用户再要：
  1. 取 (1)(2) 原文，逐条对照本次功能核对「数量/形态/能力」类描述（例：内置形象张数、音效槽位形态），失真当场修正（改文件+输出修正版），无失真原样带出；
  2. 读 README `### <本次版本>` 章节，精炼成面向普通用户的措辞——去文件名/内部术语/测试细节，保留用户可感知的变化，`·` 列表；
  3. 追加到 (3) 最上方（保持倒序），统一输出三段。
- **改了什么必须明说**：逐段标注「原文未动/已修正」，修正的列出改了哪句、从什么到什么、依据哪个常量/文件；全没变也要明确说「本次 (1)(2)(3) 均无改动」。**禁止把「没核对」说成「核对后无改动」**。
- (1)(2) 不是写完就冻结：每次发版重核（历史坑：1.7.3「13 张内置/每槽位多段」到 1.9.0 已是「1+36 按需下载/一段一槽位」，长期无人核）。
- 市场版本线可能与 GitHub 不一致（例：市场停 1.7.3、GitHub 到 1.9.0）：生成 (3) 前先核对市场上一版，跨版本时合并中间章节精炼，否则市场用户看不到被跳过的版本。
- `.upx` 体积自检：正常约 **1.2–2.4MB**（与 CI Release zip 同量级）；异常偏大先查 `dist/resources/`（历史坑：废弃 `assets-*.whaleassets` 被拷进包，1.2MB 涨到 44MB）。

## 版本号传播（改版本号时逐处走）

单一来源 = `package.json`，但值的传播是手动的，改一处≠改全：

- **真版本号 4 处**：`package.json`（真源）、`package-lock.json`（顶层 + `packages.""` 两处，**脚本不写，必须手工同步**，漏了 CI 的 `npm ci` 报错）、`public/plugin.json` 与 `public/preload/lib/constants.js`（prebuild 写，别手改）。
- 文档/注释里的示例版本号跟着走，且**必须是真实存在过的版本**（举没发过的会撞前置检查）。
- 区分「版本号」与「历史事实」：记录某轮改动/审计/核验在哪一版的表述（spec §10.3/§12 标题、README 版本记录）属历史事实，**保留不动**；只改「该随本版本发布」的归属口径。
- 改完必查：`git tag -l` 看真实序列 + 全仓 grep 中间版本号，确保版本线没有凭空多出的版本。
- 存储键/IPC 签名未变不要 `feat!:` / BREAKING CHANGE；合并提交含大量新功能时主型用 `feat` 而非 `chore`（否则 changelog 整段漏掉）。

## Git 提交与推送（2026-09-22 用户要求）

- **任何 `git commit` 与 `git push` 必须先经用户确认，不得自动执行**：改完停下，把改动摘要（文件+关键 diff）与拟用 commit message 交用户过目，确认才提交；提交后再停下，等确认才 push。
- 只读验证（lint / typecheck / test / build）与文件编辑不受此限，照常直接做。
- `npm run release` 内部会 push 与打 tag，同属确认范围：执行前单独获得用户确认。
- 用户明确说「提交」「推送」「发版」即为对该次操作的确认，无需重复询问。