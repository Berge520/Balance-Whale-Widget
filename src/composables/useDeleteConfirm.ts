/*
 * 「资源」页共用的删除二次确认：第一下切「确认删」、3 秒内再点才真删。
 *
 * 为什么单独成文件：AssetsView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 全组删除动作（共享音效段 / 用户导入形象 / 气泡图 / 槽位音效段）共用这一个 key，
 * 用前缀区分来源（如 'skin:<id>'）—— 删错形象或删错音效段都不可撤销，交互必须一致。
 *
 * 外部触点全部注入：域内不反向引用 AssetsView。
 */
import { onUnmounted, ref } from 'vue'

export function useDeleteConfirm() {
  // 二次确认：第一下点「删」只把该行切成「确认删」，3 秒内再点才真删。
  const removeConfirmId = ref<string | null>(null)
  let removeConfirmTimer: ReturnType<typeof setTimeout> | null = null
  // 返回 true = 已进入确认态、本次不执行；返回 false = 用户已二次点下，调用方照常执行删除。
  // 类型里声明 peeking：段组件行内按钮要据此把文案切成「确认删」，值在下一行的 defineProperty 挂上。
  const needDeleteConfirm = ((key: string): boolean => {
    if (removeConfirmId.value !== key) {
      removeConfirmId.value = key
      if (removeConfirmTimer) clearTimeout(removeConfirmTimer)
      removeConfirmTimer = setTimeout(() => { removeConfirmId.value = null }, 3000)
      return true
    }
    if (removeConfirmTimer) { clearTimeout(removeConfirmTimer); removeConfirmTimer = null }
    removeConfirmId.value = null
    return false
  }) as ((key: string) => boolean) & { peeking: string | null }
  Object.defineProperty(needDeleteConfirm, 'peeking', { get: () => removeConfirmId.value })
  onUnmounted(() => {
    if (removeConfirmTimer) { clearTimeout(removeConfirmTimer); removeConfirmTimer = null }
  })

  return { removeConfirmId, needDeleteConfirm }
}
