/*
 * 「管理显示内容」的默认展开态：折叠键映射、模板默认值回落与记忆总开关。
 *
 * 为什么单独成文件：DisplayManager.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只读配置并上抛动作，折叠实例本身在各卡自己的 useFold 里。
 *
 * 外部触点全部注入：域内不反向引用 DisplayManager。
 */
import { computed } from 'vue'
import { CARD_FOLDS, FOLD_DEFAULTS, MERGED_CARD_ROOT } from '../constants/display'

export function useDisplayFoldDefaults(opts: {
  getCfg: () => any
  onUpdate: (action: any) => void
}) {
  // 一张卡一个折叠键（合并卡的 focus / timer 共用 focusTimer，见 CARD_FOLDS）
  function foldKeyOf(cardKey: string): string {
    return CARD_FOLDS[cardKey] || ''
  }
  // 只给主行显示切换按钮：合并卡的次要行与主卡共用一个折叠键，重复显示会让人以为是两张卡
  function hasFoldDefault(cardKey: string): boolean {
    return !!foldKeyOf(cardKey) && !MERGED_CARD_ROOT[cardKey]
  }
  // 未设置过时回落到模板默认值（FOLD_DEFAULTS 与各卡 useFold 的第二参数同值，由单测比对）
  function foldDefaultOpen(cardKey: string): boolean {
    const fk = foldKeyOf(cardKey)
    const v = opts.getCfg().foldDefaults?.[fk]
    return typeof v === 'boolean' ? v : (FOLD_DEFAULTS[fk] ?? false)
  }
  function onFoldDefaultToggle(cardKey: string) {
    const fk = foldKeyOf(cardKey)
    if (!fk) return
    opts.onUpdate({ type: 'foldDefault', key: fk, open: !foldDefaultOpen(cardKey) })
  }
  const foldRemember = computed(() => opts.getCfg().foldRemember !== false)
  function onRememberToggle(checked: boolean) {
    opts.onUpdate({ type: 'foldRemember', open: checked })
  }

  return { foldKeyOf, hasFoldDefault, foldDefaultOpen, onFoldDefaultToggle, foldRemember, onRememberToggle }
}
