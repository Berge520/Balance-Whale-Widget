/*
 * 气泡模块面板的展示辅助：模块名 / 行内摘要 / 选项表 / 行计数。
 *
 * 为什么单独成文件：BubbleModPanel.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只做只读文案与常量表，不改行草稿。
 *
 * 外部触点全部注入：域内不反向引用 BubbleModPanel。
 */
import { computed, ref } from 'vue'
import { BUBBLE_MOD_TYPES, imgIdRandom, isImgMod } from './useBubble'

export function useBubbleDisplay(opts: {
  getRows: () => any[][]
  imgIdCurrent: (m: any) => string
  getSides: () => number | undefined
  getSide: () => number | undefined
}) {
  function modLabel(type: string) {
    return BUBBLE_MOD_TYPES.find((m) => m.type === type)?.label || type
  }
  // 模块在行内的摘要（列表里那一行小字）
  function modSummary(m: any): string {
    switch (m?.type) {
      case 'text': return String(m.text || '').slice(0, 24)
      case 'random': return `${Array.isArray(m.lines) ? m.lines.length : 0} 句 · ${String((m.lines?.[0]?.t) || '').slice(0, 14)}`
      case 'link': return String(m.url || '')
      case 'image': {
        const s = opts.imgIdCurrent(m)
        return s === imgIdRandom() ? '随机一张' : `第 ${s} 张`
      }
      case 'randimg': return Array.isArray(m.imgs) && m.imgs.length ? `限定 ${m.imgs.length} 张随机图` : '整池随机图'
      case 'peak': return `峰谷 · ${m.peakStyle === 'count' ? '倒计时' : m.peakStyle === 'mini' ? '简式' : '文字'}`
      default: return modLabel(m?.type || '')
    }
  }
  const peakStyleLabel: Record<string, string> = { mini: '简式', text: '文字', count: '倒计时' }
  const planWinLabel: Record<string, string> = { all: '全部', '5h': '近 5 小时', week: '本周', month: '本月' }
  const fontOptions = [
    { v: '', label: '默认字体' },
    { v: '"Microsoft YaHei",sans-serif', label: '微软雅黑' },
    { v: '"PingFang SC","Microsoft YaHei",sans-serif', label: '苹方 / 雅黑' },
    { v: 'SimSun,serif', label: '宋体' },
    { v: 'SimHei,sans-serif', label: '黑体' },
    { v: 'KaiTi,serif', label: '楷体' },
    { v: '"Courier New",monospace', label: '等宽' },
    { v: 'Consolas,monospace', label: 'Consolas' },
    { v: 'Georgia,serif', label: 'Georgia' },
  ]
  // 跑马灯方案（与宿主 BUBBLE_RGB_SCHEMES 同值，'' = 无渐变）
  const rgbOptions = [
    '', 'macaron', 'candy', 'rouge', 'bamboo', 'aurora', 'deepsea', 'sunset', 'forest',
    'champagne', 'lavender', 'mint', 'lava', 'galaxy', 'ink', 'indigo', 'blaze', 'amber',
  ]

  const rowCount = computed(() => opts.getRows().length)
  const emptyHint = computed(() => !opts.getRows().length)
  // 已放图片（图片独占一行，放过后「图片」按钮要禁用）
  const hasImg = computed(() => opts.getRows().some((r) => r.length && isImgMod(r[0].type)))

  // —— A/B 侧（并列泡）：chip 高亮当前侧，点击切到另一侧 ——
  const sideCount = computed(() => Math.max(1, Number(opts.getSides()) || 1))
  const curSide = computed(() => Math.max(0, Number(opts.getSide()) || 0))

  // —— 问号圈：长说明收进弹出，不再平铺占版面（对齐上游 dshwvAskDot）——
  const help = ref('')
  function toggleHelp(k: string) { help.value = help.value === k ? '' : k }

  return {
    modLabel, modSummary, peakStyleLabel, planWinLabel, fontOptions, rgbOptions,
    rowCount, emptyHint, hasImg, sideCount, curSide, help, toggleHelp,
  }
}
