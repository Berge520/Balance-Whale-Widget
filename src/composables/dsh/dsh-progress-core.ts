// dsh 动作进度回显的公共纯逻辑（无 vue / 无副作用，可无桩单测）。
//
// 为什么单独成文件：主控卡（启动/重启/更新）与插件市场（装/卸/更新）两条进度回显链路
// 都要做同一组纯变换 —— 日志取尾、耗时文案、按关键词猜阶段。早先市场域自带一份，
// 主控要再做一遍时若照抄，两处「怎么取尾 / 怎么判空行」一旦漂移就会各修一遍。
// 这里只放**怎么算**（纯函数），不放**算什么**（阶段规则由各域自带）。

// 阶段规则：命中第一个正则就返回对应文案。规则按优先级排序，由调用方给。
export type PhaseRule = [RegExp, string]

// 取日志尾部若干行。npm / pnpm 用 \r 刷进度条，清完 \r 会留下尾部连续空行，先去掉再截尾 ——
// 否则尾部全是空行，用户看到的是一片空白，以为卡住。
export function tailOf(text: string, lines: number): string {
  const all = String(text || '').replace(/\r/g, '').split('\n')
  while (all.length && !all[all.length - 1].trim()) all.pop()
  return all.slice(-Math.max(0, lines)).join('\n')
}

// 耗时文案：不到 1 分钟给秒，之后给「x 分 y 秒」—— 装带构建的包常等几分钟，
// 只报秒数（如 187 秒）不直观。
export function elapsedText(sec: number): string {
  const s = Number(sec) || 0
  if (s < 60) return s + ' 秒'
  return Math.floor(s / 60) + ' 分 ' + (s % 60) + ' 秒'
}

// 按规则猜当前阶段：命中第一条即返回其文案，都不中返回兜底文案。
// 语义 = **规则优先级**（谁先登记谁优先，与日志行序无关）：市场域用它，
// 因为「快照已建，pnpm 正在跑」是刻意设计的稳定粗粒度阶段，一旦进入就不该被后续输出刷走。
// ⚠️ 文案一律写「正在…」而非「已完成…」：宿主只给日志流，没有细粒度进度事件，
//    说满会说错（尤其进程还没退出、日志刚刷一行时）。
export function phaseOf(tail: string, rules: PhaseRule[], fallback: string): string {
  const t = String(tail || '')
  for (const [re, text] of rules) if (re.test(t)) return text
  return fallback
}

// 按规则猜当前阶段：语义 = **最近事件**（从日志尾往前逐行扫，命中即返回）。
//
// 为什么需要第二个：主控卡的阶段是**离散先后**的（结束旧 dsh → 下载安装 → 等待授权 → 就绪），
// 而日志是累积的 —— 尾部 12 行会同时含上一阶段的标记。用 phaseOf 按规则优先级判，
// 早阶段的标记先命中，会把「npm 已经在下载」误报成「正在结束旧的 dsh」。
// 从后往前扫天然取到**最新那一行**标记，同时顺带解决另一类问题：上次启动残留的
// 「已就绪」在尾部前段，而这次的新日志在后段，反向扫描会先命中新日志。
// ⚠️ 同一行内仍按 rules 顺序取第一条，便于「一行含多个关键词」时定优先级。
export function phaseOfLatest(tail: string, rules: PhaseRule[], fallback: string): string {
  const lines = String(tail || '').split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]
    if (!line) continue
    for (const [re, text] of rules) if (re.test(line)) return text
  }
  return fallback
}

// 页面可见性判断（isPageVisible）的实现住在 src/utils/page-visibility.ts —— 它是设置页
// 多个轮询共用的，不专属 dsh，消费方直接从那里 import 即可（本模块**不** re-export：
// re-export 需要写 `.ts` 扩展名才能被 Node 直接加载，而那会触发
// TS5097「allowImportingTsExtensions 未开启」——为一行转出改全局 tsconfig 不划算）。

// 值真的变了才返回 true（用于喂响应式字段前做变更检测）。
//
// 为什么需要它：进度表每拍都从宿主快照重算 core* 字段，内容没变时若照常赋值，
// 字符串每次都是新对象（join / slice 产生），会穿透进 Vue 的 watch —— 日志 <pre>
// 明明没新输出，却每秒被「滚到底」一次，用户手动往上翻会被反复拽回去。
// 本模块只用于字符串 / 数字这类基元，故直接严格比较即可。
export function changed(prev: unknown, next: unknown): boolean {
  return prev !== next
}
