/*
 * 「资源 → 形象」的随机 / 选中 / 删除动作：全是薄转发 + 删除确认的悬停说明。
 *
 * 为什么单独成文件：AssetsView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域不改任何素材状态，只把用户手势转成父级事件；删除说明依赖画廊当前项与共用确认态。
 *
 * 外部触点全部注入：域内不反向引用 AssetsView。
 */
import type { SkinGallery } from '../types/services'

export function useSkinActions(opts: {
  getGallery: () => SkinGallery
  emit: (e: string, ...args: any[]) => void
  // 共用二次确认：返回 true = 已进入确认态、本次不执行
  confirmDelete: (key: string) => boolean
  // 当前处于确认态的 key（'' = 无），删除说明据此切换文案
  getConfirmKey: () => string | null
}) {
  function doRandomSkin() {
    opts.emit('random-skin')
  }
  function doBatchRandom(mode: 'all' | 'none' | 'keepCurrent') {
    opts.emit('batch-random', mode)
  }
  function doUseSkin(id: string) {
    opts.emit('use-skin', id)
  }
  // 单击缩略图 = 切换选中。选中反馈文案由父级写进共用的 skinFlash（本卡只负责渲染），
  // 避免本卡自持消息槽导致父级写的批量动作反馈落不到「资源」页
  function onSkinPicked(id: string) {
    opts.emit('pick-skin', id)
  }
  function doUseSkinPick(id: string) {
    opts.emit('use-skin-pick', id)
  }
  function doUsePicked() {
    opts.emit('use-picked')
  }
  function doPinPicked() {
    opts.emit('pin-picked')
  }
  function doBottomPicked() {
    opts.emit('bottom-picked')
  }
  function applyPickedRandom(on: boolean) {
    opts.emit('apply-picked-random', on)
  }
  function doRemovePicked() {
    opts.emit('remove-picked')
  }
  function doRemoveSkin(id: string) {
    if (opts.confirmDelete('skin:' + id)) return
    opts.emit('remove-skin', id)
  }
  // 删除确认的悬停说明：删的是正在用的那张时，要把「删完会换成哪张」提前说清楚 ——
  // 宿主 skins.removeSkin 会把 current 交给剩下的第一张，挂件当场换图；等删完再在消息里
  // 说一句「现在使用 XX」已经晚了，用户往往会以为是自己点错了。
  // 下一张 = 画廊里除它之外的第一张（按画廊顺序，就是视觉上的下一张）；
  // 画廊里只剩它一张时宿主会把 current 置空、设置页随即回退默认形象，这里如实说「改用默认形象」
  function skinNextAfterRemove(id: string) {
    const rest = opts.getGallery().items.filter((it) => it.id !== id)
    return rest.length ? `「${rest[0].name || rest[0].id}」` : '画廊只剩它一张，删完会改用默认形象'
  }
  function removeSkinTitle(id: string, label: string) {
    const gallery = opts.getGallery()
    const name = label || id
    if (opts.getConfirmKey() === 'skin:' + id) {
      return id === gallery.current
        ? `再点一次确认删除（3 秒后自动取消）；删完会改用${skinNextAfterRemove(id)}`
        : '再点一次确认删除（3 秒后自动取消）'
    }
    return id === gallery.current
      ? `从本地删除「${name}」（可重新下载）；它是正在用的那张，删完会改用${skinNextAfterRemove(id)}`
      : `从本地删除「${name}」（可重新下载）`
  }

  return {
    doRandomSkin, doBatchRandom, doUseSkin, onSkinPicked, doUseSkinPick,
    doUsePicked, doPinPicked, doBottomPicked, applyPickedRandom, doRemovePicked,
    doRemoveSkin, skinNextAfterRemove, removeSkinTitle,
  }
}
