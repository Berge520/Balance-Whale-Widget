/*
 * 「资源 → 音效」卡里「可下载音效」段的清单与试听通道。
 *
 * 为什么单独成文件：AssetsView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 段内的分组 / 筛选 / 行展开 / 忙碌位已在 SharedSoundsPanel.vue；这里只剩「清单 + 剩余量 + 试听」。
 * 占用统计（assetTotalBytes）与槽位挂载反查仍要用清单，故清单由本域持有并对外暴露。
 *
 * 外部触点全部注入：域内不反向引用 AssetsView。
 */
import { computed, onUnmounted, ref } from 'vue'
import type { SharedSoundList, WhaleServices } from '../types/services'
import type { Flash } from './useFlash'
import { SOUND_ROLES } from './useSounds'

export function useSharedSounds(opts: {
  getServices: () => Partial<WhaleServices>
  flash: Flash
  // 池段勾了哪些实播槽位（闲置判定用）：父级只拿去算，不持副本
  onMeta: (meta: Record<string, string[]>) => void
  // 试听音量来自 cfg.vol（父级持有），每次播放现取
  getVolume: () => number
}) {
  const sharedSoundList = ref<SharedSoundList | null>(null)
  const sharedSoundItems = computed(() => sharedSoundList.value?.items || [])
  const sharedSoundInstalledItems = computed(() => sharedSoundItems.value.filter((it) => it.installed))
  // 共享库未下载的段数 / 体积：卡头「下载剩余 N 段」与卡收起时的摘要都按它算，
  // 用户不必分别数「槽位导了几段 + 库里少了多少段」。清单在父级，所以这两个数也在父级。
  const sharedSoundRemainBytes = computed(() => Number(sharedSoundList.value?.totalSize || 0)
    - sharedSoundItems.value.reduce((n, it) => n + (it.installed ? (Number(it.size) || 0) : 0), 0))
  const sharedSoundRemainCount = computed(() =>
    sharedSoundItems.value.length - sharedSoundInstalledItems.value.length)

  // 一键下载的编排在 AssetsSoundsCard.vue（段组件与卡头按钮现在同属那张卡：
  // 先把段展开、再调段组件暴露的 doDownloadAll，两处都在同一个组件里才不用跨层拿 ref）。
  function refreshSharedSounds() {
    const r = opts.getServices().listSharedSounds?.()
    sharedSoundList.value = r && Array.isArray(r.items) ? r : null
    // 池段勾了哪些槽位只在这份清单里；父级只拿去做闲置判定（不持副本）。
    // 段组件在下载 / 删除后也会 @refresh 回来走这里，两个入口口径相同。
    const meta: Record<string, string[]> = {}
    for (const k of SOUND_ROLES) meta[k] = []
    for (const it of sharedSoundList.value?.items || []) {
      for (const k of it.roles || []) if (meta[k]) meta[k].push(it.file)
    }
    opts.onMeta(meta)
  }
  // 试听共享库里的一段：读数据要 services，播放走本域的同一根音频（与槽位试听互斥）。
  // 段组件只管「哪一行在响」的视觉态，播完由 done 回调复位。
  function doPreviewSharedSound(file: string, done: () => void) {
    opts.flash.msg = ''
    opts.flash.err = false
    const r = opts.getServices().readSharedSoundData?.(file)
    if (!r || !r.ok || !r.url) {
      opts.flash.msg = (r && r.error) || '没有可试听的音效'
      opts.flash.err = true
      done()
      return
    }
    playAudioUrl(r.url, done)
  }
  // 停掉共享段试听：playAudioUrl 的 done 回调会复位段组件的「哪一行在响」，所以这里不用再通知它
  function stopSharedPreviewAudio() {
    stopAudio()
  }

  // —— 试听音频实例（本域自持，父级无需感知） ——
  let audio: HTMLAudioElement | null = null
  let onDone: (() => void) | null = null
  function playAudioUrl(url: string, done?: () => void) {
    stopAudio()
    onDone = done || null
    try {
      const el = new Audio(url)
      audio = el
      el.volume = Math.min(1, Math.max(0, Number(opts.getVolume()) || 0))
      el.onended = () => { opts.flash.msg = ''; const cb = onDone; onDone = null; audio = null; if (cb) cb() }
      el.onerror = () => {
        opts.flash.msg = '音效播放失败'
        opts.flash.err = true
        const cb = onDone; onDone = null; audio = null; if (cb) cb()
      }
      void el.play().catch(() => { opts.flash.msg = '音效播放失败'; opts.flash.err = true })
    } catch (err: any) {
      opts.flash.msg = '音效播放失败：' + String(err?.message || err)
      opts.flash.err = true
    }
  }
  function stopAudio() {
    const cb = onDone
    onDone = null
    if (audio) {
      try { audio.pause(); audio.currentTime = 0 } catch (err) { /* 预期分支：音频已释放 */ }
      audio = null
    }
    if (cb) cb()
  }
  onUnmounted(stopAudio)

  return {
    sharedSoundList, sharedSoundItems, sharedSoundInstalledItems,
    sharedSoundRemainBytes, sharedSoundRemainCount,
    refreshSharedSounds, doPreviewSharedSound, stopSharedPreviewAudio,
  }
}
