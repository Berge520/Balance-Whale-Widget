// dsh 市场域的零依赖小工具：版本号比较。
//
// 从 useDshMarket 拆出（2026-11-20）：「官方最新版」子域（useDshMarketLatest）也要同一把尺子，
// 而这个函数与市场域的任何状态都无关 —— 留一份唯一实现，避免两处各写一份比较口径漂移。
// 纯函数、零依赖，可在 node --test 里直接断言。

// 版本号比较只为「registry 是否比目录 / 实装新」这一个判断服务。解析不出来时返回 0（不报滞后），
// 宁可漏报也不误报 —— 与宿主 updateState 的保守口径一致
export function cmpVerText(a: string, b: string): number {
  const pa = String(a || '').split('.').map((x) => parseInt(x, 10) || 0)
  const pb = String(b || '').split('.').map((x) => parseInt(x, 10) || 0)
  for (let i = 0; i < 3; i++) {
    const x = pa[i] || 0
    const y = pb[i] || 0
    if (x !== y) return x > y ? 1 : -1
  }
  return 0
}
