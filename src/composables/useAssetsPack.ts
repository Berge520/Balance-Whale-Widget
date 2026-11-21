/*
 * 「资源 → 概览」卡里的素材包整段：导出 / 读取 / 导入 / 取消。
 *
 * 为什么单独成文件：AssetsView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域自带一套完整闭环（预览结果 → 三项勾选 → 二次确认 → 导入后通知三张卡重拉），
 * 与画廊 / 音效槽位 / 媒体库都不共享状态，故只需注入宿主服务、消息槽、忙碌态与刷新回调。
 *
 * 外部触点全部注入：域内不反向引用 AssetsView。
 */
import { computed, reactive, ref } from 'vue'
import type {
  AssetsApplyResult, AssetsExportResult, AssetsPreviewResult, SoundRole, WhaleServices,
} from '../types/services'
import type { Flash } from './useFlash'
import { SOUND_ROLE_LABEL } from './useSounds'

export function useAssetsPack(opts: {
  getServices: () => Partial<WhaleServices>
  flash: Flash
  // 「导入 / 导出进行中」由父级持有（宿主操作期间会连点），这里只读来做重入保护
  isBusy: () => boolean
  // 导入成功后三张素材卡都要重拉（形象 / 气泡图 / 音效），由父级统一派发
  onApplied: () => void
}) {
  const assetsPack = ref<AssetsPreviewResult | null>(null)
  const assetsPicks = reactive({ skins: true, sounds: true, bubbles: true })
  const assetsConfirm = ref(false)
  const assetsAnyItem = computed(() => (assetsPicks.skins && !!assetsPack.value?.has?.skins)
    || (assetsPicks.sounds && !!assetsPack.value?.has?.sounds)
    || (assetsPicks.bubbles && !!assetsPack.value?.has?.bubbles))
  function doExportAssets() {
    if (opts.isBusy()) return
    opts.flash.msg = ''
    opts.flash.err = false
    try {
      const r: AssetsExportResult | undefined = opts.getServices().assetsExport?.()
      if (!r || (!r.ok && !r.canceled)) {
        opts.flash.err = true
        opts.flash.msg = '导出失败：' + ((r && r.error) || '未知错误')
      } else if (r.canceled) {
        opts.flash.msg = '已取消导出'
      } else {
        opts.flash.msg = `已导出素材包（形象 ${r.skins || 0} 张 · 气泡图 ${r.bubbles || 0} 张 · 音效 ${r.sounds || 0} 段）：${r.path}`
      }
    } catch (err: any) {
      opts.flash.err = true
      opts.flash.msg = '导出失败：' + String(err?.message || err)
    }
  }
  function doPickAssets() {
    if (opts.isBusy()) return
    opts.flash.msg = ''
    opts.flash.err = false
    assetsConfirm.value = false
    assetsPack.value = null
    try {
      const r: AssetsPreviewResult | undefined = opts.getServices().assetsPick?.()
      if (!r || (!r.ok && !r.canceled)) {
        opts.flash.err = true
        opts.flash.msg = '读取失败：' + ((r && r.error) || '未知错误')
      } else if (r.canceled) {
        opts.flash.msg = '已取消导入'
      } else {
        assetsPack.value = r
        assetsPicks.skins = !!r.has?.skins
        assetsPicks.sounds = !!r.has?.sounds
        assetsPicks.bubbles = !!r.has?.bubbles
        opts.flash.msg = '已读取素材包，勾选要导入的内容后点「导入选中项」'
      }
    } catch (err: any) {
      opts.flash.err = true
      opts.flash.msg = '读取失败：' + String(err?.message || err)
    }
  }
  function doApplyAssets() {
    if (opts.isBusy() || !assetsAnyItem.value) return
    if (!assetsConfirm.value) {
      assetsConfirm.value = true
      opts.flash.msg = ''
      opts.flash.err = false
      return
    }
    assetsConfirm.value = false
    try {
      const r: AssetsApplyResult | undefined = opts.getServices().assetsApply?.({
        skins: assetsPicks.skins, sounds: assetsPicks.sounds, bubbles: assetsPicks.bubbles,
      })
      if (!r || !r.ok) {
        opts.flash.err = true
        opts.flash.msg = '导入失败：' + ((r && r.error) || '未知错误')
      } else {
        const parts: string[] = []
        if (r.skins) parts.push(`形象新增 ${r.skins.added} 张${r.skins.skipped ? `（${r.skins.skipped} 张因画廊已满跳过）` : ''}`)
        if (r.bubbles) parts.push(`气泡图新增 ${r.bubbles.added} 张${r.bubbles.skipped ? `（${r.bubbles.skipped} 张因已满跳过）` : ''}`)
        if (r.sounds) parts.push(`音效写入 ${r.sounds.applied} 段`)
        let msg = '已导入素材包：' + (parts.join(' · ') || '没有可写入的内容') + '。'
        opts.flash.err = false
        if (r.errors && r.errors.length) { msg += r.errors.join('；'); opts.flash.err = true }
        opts.flash.msg = msg
        assetsPack.value = null
        opts.onApplied()
      }
    } catch (err: any) {
      opts.flash.err = true
      opts.flash.msg = '导入失败：' + String(err?.message || err)
    }
  }
  function doCancelAssets() {
    assetsPack.value = null
    assetsConfirm.value = false
    opts.flash.msg = ''
    try { opts.getServices().assetsCancel?.() } catch (err) { /* 预期分支：宿主不支持或窗口已关，取消本身无需反馈 */ }
  }
  function roleLabelOf(r: string) {
    return SOUND_ROLE_LABEL[r as SoundRole] || r
  }
  const assetsSkinNames = computed(() => (assetsPack.value?.skinNames || []).join('、'))
  const assetsBubbleNames = computed(() => (assetsPack.value?.bubbleNames || []).join('、'))
  const assetsSoundNames = computed(() => (assetsPack.value?.soundRoles || []).map(roleLabelOf).join('、'))
  function packLine(n: number | undefined, unit: string, detail: string) {
    return n ? `${n} ${unit}：${detail}` : '包里没有这一项'
  }

  return {
    assetsPack, assetsPicks, assetsConfirm, assetsAnyItem,
    doExportAssets, doPickAssets, doApplyAssets, doCancelAssets,
    assetsSkinNames, assetsBubbleNames, assetsSoundNames, packLine,
  }
}
