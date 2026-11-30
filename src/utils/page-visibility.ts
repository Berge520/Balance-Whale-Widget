/*
 * 页面可见性判断（跨卡片共用的纯函数，零依赖）。
 *
 * 为什么单独成文件：设置页里有多个高频轮询要在「页面隐藏」时让路。目前接入的有四处 ——
 *   · 素材下载进度 250ms（useDownloadProgress.dlTick）
 *   · 背景视频下载 250ms（PageVisualCard.bgDlTick）
 *   · dsh 主控动作进度 1Hz（useDshCoreProgress.dshCoreTick）
 *   · dsh 插件市场动作进度 1Hz（useDshMarketProgress.dshMarketTick）
 * 项目自己的 usePolling 早就带这道闸门（`document.visibilityState !== 'hidden'`），
 * 但这几处手写 setInterval 最初都是裸的：用户把窗口切到后台 / 最小化后，定时器仍全速跑，
 * 每次还去读宿主快照（IPC）并写响应式状态 —— 用户根本看不到，纯浪费。
 *
 * 未接入的（有意，别再被误当成遗漏）：
 *   · useDshNotes 的 600ms 快轮询：只在「展开版本说明」期间跑几秒，量级太小
 *   · useCodexWindows 的 30s 时钟：30 秒一拍，代价可忽略
 *   · useGhAccelOps 的 500ms：只在执行加速操作那十几秒内跑
 *
 * 这里收成一处，谁要用谁 import，避免每个 composable 各写一份三目判断。
 */

// 页面此刻是否可见。隐藏 = 用户看不到这个窗口的更新。
//
// ⚠️ `typeof document` 兜底是为了无桩环境（node:test / 非浏览器构建）不抛错：
//    拿不到 document 视为「可见」，宁可多跑一拍，也不要把进度永久冻住。
export function isPageVisible(): boolean {
  if (typeof document === 'undefined' || !document) return true
  return document.visibilityState !== 'hidden'
}
