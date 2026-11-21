/*
 * 气泡模块面板的「真气泡形预览」：行草稿压平 + 示例值替换 + 图片 / 随机句 / 峰谷样式。
 *
 * 为什么单独成文件：BubbleModPanel.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只做只读换算，不碰行草稿；示例值刻意取固定样本（调样式时数字不跳，才看得出改了什么）。
 *
 * 外部触点全部注入：域内不反向引用 BubbleModPanel。
 */
import { computed } from 'vue'
import { bubbleApplyRowLayout, imgIdOf } from './useBubble'

export function useBubblePreviewModel(opts: {
  getRows: () => any[][]
  getBubbles: () => any[]
}) {
  // 行草稿压平成交给渲染器的 modules[]，走的正是落盘那支 bubbleApplyRowLayout ——
  // 预览的行分组与左侧行列表必然同源，不会出现「预览和编辑区对不上」
  const previewLines = computed(() => ({ mods: bubbleApplyRowLayout(opts.getRows()) }))

  // 预览用的示例值：不取实时数据。取固定样本而非每次刷新换数字 —— 调样式时数值得稳定，
  // 否则每次改字号预览里的数字都在跳，看不出自己改了什么
  const PREVIEW_TOKENS: Record<string, string> = {
    balance_ds: '¥ 12.34', expense_ds: '¥ 3.21', status: '高峰时段', countdown: '30m',
    balance: '¥ 12.34', today: '¥ 3.21', peak: '高峰时段', next: '¥ 8.00',
    change: '-¥ 1.20', model: 'DeepSeek', currency: '¥', date: '10-06', time: '10:30',
    weekday: '周二', session: '—',
  }
  // 模板替换：口径同浮动页 floating-bubble-mods.js 的 bubbleApplyTpl —— 长键优先，否则 {balance_ds} 会先被 {balance} 咬掉半截
  function previewTpl(tpl: any, auto: string) {
    const s = String(tpl == null ? '' : tpl)
    if (!s) return auto
    return Object.keys(PREVIEW_TOKENS)
      .sort((a, b) => b.length - a.length)
      .reduce((acc, k) => acc.split('{' + k + '}').join(PREVIEW_TOKENS[k]), s)
  }
  // 文本里的占位符也换成样本值，与浮动页 renderLinePlaceholders 同口径
  function previewPlaceholders(text: any) {
    return String(text == null ? '' : text)
      .replace(/\{(\w+)\}/g, (mm, k) => (k in PREVIEW_TOKENS ? PREVIEW_TOKENS[k] : mm))
  }
  // 模块正文示例值：分支顺序与 floating-bubble-mods.js 的 bubbleModText 一一对应（含 tpl 套用）
  function previewModText(m: any): string {
    switch (m?.type) {
      case 'text': return previewPlaceholders(m.text)
      case 'link': return previewPlaceholders(m.text || m.url || '')
      case 'random': {
        const lines = Array.isArray(m.lines) ? m.lines : []
        if (!lines.length) return ''
        const it = lines[0]
        return previewPlaceholders(typeof it === 'string' ? it : String(it?.t || ''))
      }
      case 'time': return previewTpl(m.tpl, PREVIEW_TOKENS.time)
      case 'balance': return previewTpl(m.tpl, PREVIEW_TOKENS.balance)
      case 'today': return previewTpl(m.tpl, PREVIEW_TOKENS.today)
      // bonus / recharge / session / quota / plan 本项目暂无数据源，与浮动页一致回「—」
      case 'bonus': case 'recharge': case 'session': case 'quota': case 'plan':
        return previewTpl(m.tpl, '—')
      case 'peak': {
        const auto = m.peakStyle === 'count' ? PREVIEW_TOKENS.countdown
          : m.peakStyle === 'mini' ? '峰' : PREVIEW_TOKENS.peak
        return previewTpl(m.tpl, auto)
      }
      default: return ''
    }
  }
  // 图片模块取图：下标语义同浮动页 bubbleImgSrc（1..N 指定，0/空 = 随机）。
  // 预览里把「随机」固定成第 1 张 —— 要在预览中检查某张图的缩放，图就不能每次都在换
  function previewModImageSrc(m: any): string | null {
    if (m?.type !== 'image') return null
    const n = Number(imgIdOf(m.imgId))
    return opts.getBubbles()[(n > 0 ? n : 1) - 1]?.thumb || null
  }
  // random 模块抽中台词的样式（字号 / 配色逐条带，同 floating-bubble-mods.js 的 bubbleModPick）：真机每次随机抽，
  // 预览固定取第 1 条 —— 否则一渲染一个样，用户根本没法照着调。与 previewModText 的 random 分支
  // 取同一条（都 lines[0]），文本与字号/配色才不会对不上
  function previewModPick(m: any): Record<string, unknown> | null {
    if (m?.type !== 'random') return null
    const lines = Array.isArray(m.lines) ? m.lines : []
    const it = lines[0]
    if (!it || typeof it !== 'object' || Array.isArray(it)) return null
    const o: Record<string, unknown> = {}
    if (it.size != null) o.size = it.size
    if (it.color) o.color = it.color
    if (it.rgb) o.rgb = it.rgb
    if (it.bold === true) o.bold = true
    if (it.italic === true) o.italic = true
    if (it.ul === true) o.ul = true
    return o
  }
  // 峰谷模块的动态配色：渲染器不知道该取峰还是谷，这里固定按「峰」态预览（可见性最好）
  // 底色跑马灯 peakBgRgb 必须一起传：默认模板把峰态做成「白字压 rouge 底」，
  // 漏传就只有白字没有底 —— 预览里整个模块隐形（真机不隐形，浮窗 bubbleModStyle 传了它，
  // 两边不一致会让用户以为真机也是这样）。改这里须与 floating-bubble-mods.js 的 bubbleModStyle 对齐
  function previewModStyle(m: any): Record<string, string> | null {
    if (m?.type !== 'peak') return null
    const o: Record<string, string> = {}
    if (m.peakColor) o.color = m.peakColor
    if (m.peakRgb) o.rgb = m.peakRgb
    if (m.peakBg) o.bg = m.peakBg
    if (m.peakBgRgb) o.bgRgb = m.peakBgRgb
    return o
  }

  return { previewLines, previewModText, previewModImageSrc, previewModPick, previewModStyle }
}
