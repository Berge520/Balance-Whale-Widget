// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// dsh 运行状态、进度快照、Node 目录与 profile 写锁。
// dsh 长跑操作的轻量进度快照（安装 / 更新插件期间前端 1Hz 轮询）
// ⚠️ 与 DshStatus 分开是有意的：这里**不探端口**，只读宿主内存里的两块数据。
//    进度回显不需要端口信息，却会因 DshStatus 的探测每秒白起一个 netstat 子进程
export interface DshProgress {
  // 正在执行的命令行（宿主 setCmd 写入），未执行过为空串
  lastCmd: string
  // 宿主滚动日志的全文（含 npm 的 stdout / stderr，已清 ANSI）
  log: string
}

// dsh（DeepSeek Harness）运行状态快照
export interface DshStatus {
  running: boolean
  stopping: boolean
  // '' | 'update'
  busy: string
  pid: number
  startedAt: number
  exitCode: number | null
  exitAt: number
  keepAlive: boolean
  // 以管理员身份启动：配置值 / 本次运行是否提权 / 宿主是否已是管理员 / 正在等 UAC 结果
  elevated: boolean
  runElevated: boolean
  admin: boolean
  elevating: boolean
  url: string
  port: number
  // 实际生效的 Node.js 目录与版本
  nodeDir: string
  nodeVersion: string
  // 目录是否来自自动探测
  nodeAuto: boolean
  found: boolean
  error: string
  // 最近执行过的命令（启动/更新/结束），界面直接展示
  lastCmd: string
  log: string
  // dsh 相关配置回显
  registry: string
  version: string
  // 「实际会跑」的版本（全局优先，其次插件目录）
  resolved: string
  // 已查询到 latest 且比当前用的新（界面提示「有新版本」）
  hasUpdate: boolean
  // 用哪一份：global=全局安装（优先）；plugin=插件目录；''=都没有
  source: 'global' | 'plugin' | ''
  // 全局安装的那份（没有则为空）
  globalVersion: string
  globalDir: string
  // 全局安装目录当前用户可写？（false 时「更新」会弹一次 UAC 提权）
  globalWritable: boolean
  // 更新前是否先删掉插件目录里的 dsh
  reinstall: boolean
  // 插件自己那份 dsh 的安装目录
  prefix: string
  // 「查询可用版本」结果。list 是 npm 给的**发布顺序**（不可当版本序用，挑最大版本须逐项比较）；
  // times = 版本 → 官方发布时间戳，版本先后一律按它判（dsh 会给旧分支补发版本号更低的补丁，
  // semver 会把「后发的老版本号」判反）。老缓存可能没有 times，那时才退回 semver
  versions: { at: number; latest: string; list: string[]; times?: Record<string, number> }
  // dsh 端口（默认 3080，可在设置页改）上的进程探测：external=别的终端启动的 dsh；portOther=非 dsh 进程名
  external: boolean
  externalPid: number
  externalName: string
  // 外部 dsh 实际监听的端口（0 = 无留档）。与 port 区分：改过配置端口后外部进程仍停在它上面，
  // 界面据此说明「现监听哪个端口」；被结束或自行退出后归零（宿主按 pid 校验存活）
  externalRunPort: number
  extBusy: boolean
  portOther: string
  // 本插件启动的进程是否已就绪（该端口开始监听）；npx 首次启动要下载，会有「启动中」阶段
  ready: boolean
  readyAt: number
  // dsh 打印的带 token 的页面地址（浏览器首次访问需要它，否则提示 authentication required）
  webUrl: string
  // 实际已安装的 dsh 版本（npx 缓存，探测不到为空）
  installed: string
  // 本次启动实际用的版本；缓存里已换成别的版本时 needsRestart=true（需点「重启」才生效）
  runVersion: string
  needsRestart: boolean
  // 本次启动实际监听的端口（0 = 未在运行）。与 port（配置值）区分：
  // 在跑的进程停在 runPort 上，改了配置端口后只有「重启」才能切过去
  runPort: number
  needsPortRestart: boolean
}

export interface DshDirPickResult {
  ok: boolean
  canceled?: boolean
  // 只回持久票号（真实路径不出宿主），原样交回 saveConfig 的 dshNodeDir 还原；dirName 仅用于提示
  ticket?: string
  dirName?: string
  error?: string
}
// dsh profile 写锁（<profile>/package.json.lock）的孤儿检测结果：锁进程被强杀后上游不回收，残留会让该 profile 的装/卸/更新/market 全部死锁
export interface DshLockStale {
  ok: boolean
  // 三重判据（文件存在 + 内容是纯数字 pid + 该 pid 确证不存在）全部满足才为 true
  stale: boolean
  // 判非孤儿的成因：absent（没有锁，正常态）/ bad-content（内容读不懂，保守不清理）
  // / alive（锁被真进程持有）/ unknown（查不出存活，保守不清理）；另有错误态
  // bad-profile / no-profile-dir / read-error
  reason?: string
  lockPath?: string
  profile?: string
  // 锁文件里记录的 pid（absent/bad-content 时为 0）
  pid?: number
  // 锁已存在多久（ms），仅 orphan 时有意义
  age?: number
  error?: string
}
// 清理孤儿锁的结果。cleared=true 才代表真的删了；
// already=true 表示本来就没有锁（用户目标已达成，不是失败）
export interface DshLockClearResult {
  ok: boolean
  cleared: boolean
  already?: boolean
  lockPath?: string
  profile?: string
  pid?: number
  age?: number
  reason?: string
  error?: string
}
