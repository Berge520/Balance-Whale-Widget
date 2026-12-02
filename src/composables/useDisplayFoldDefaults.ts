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
  // 合并卡的次要行（目前只有 timer → focus）：与主卡共用同一个折叠键，改任一行的按钮改的都是同一份状态
  function mergedOf(cardKey: string): boolean {
    return !!MERGED_CARD_ROOT[cardKey]
  }
  // 未设置过时回落到模板默认值（FOLD_DEFAULTS 与各卡 useFold 的第二参数同值，由单测比对）
  function foldDefaultOpen(cardKey: string): boolean {
    const fk = foldKeyOf(cardKey)
    const v = opts.getCfg().foldDefaults?.[fk]
    return typeof v === 'boolean' ? v : (FOLD_DEFAULTS[fk] ?? false)
  }
  // 按钮 title：合并卡次要行指路主行，其余按当前默认值说明点击效果。
  // 抽成函数而不是写在模板三目里 —— 模板里那串嵌套三目既难读，也把 DisplayManager 的行数吃满（棘轮 700）
  function foldDefaultTitle(cardKey: string): string {
    if (mergedOf(cardKey)) return '这张卡和「专注与待办」是同一张卡，折叠默认值请在那一行设置（这里显示的是同一份状态）'
    return foldDefaultOpen(cardKey)
      ? '默认展开：点一下改为默认收起（这张卡上次的展开状态一并清掉）'
      : '默认收起：点一下改为默认展开（这张卡上次的展开状态一并清掉）'
  }
  function onFoldDefaultToggle(cardKey: string) {
    const fk = foldKeyOf(cardKey)
    if (!fk) return
    // 次要行只做只读镜像（按钮已 disabled，这里再兜一层）：两行指向同一个折叠键，
    // 放行它等于给出两个入口改同一份状态，用户会以为改了两次
    if (mergedOf(cardKey)) return
    opts.onUpdate({ type: 'foldDefault', key: fk, open: !foldDefaultOpen(cardKey) })
  }
  const foldRemember = computed(() => opts.getCfg().foldRemember !== false)
  function onRememberToggle(checked: boolean) {
    opts.onUpdate({ type: 'foldRemember', open: checked })
  }

  return { foldKeyOf, mergedOf, foldDefaultOpen, foldDefaultTitle, onFoldDefaultToggle, foldRemember, onRememberToggle }
}
