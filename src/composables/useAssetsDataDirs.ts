/*
 * 「资源」页的素材目录：路径展示与「打开目录」动作，并持有该卡的消息槽。
 *
 * 为什么单独成文件：AssetsView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只读宿主给的目录路径、只传枚举键打开目录；消息槽同时被「素材包」域复用，故一并返回。
 *
 * 外部触点全部注入：域内不反向引用 AssetsView。
 */
import { ref } from 'vue'
import { useFlash, type Flash } from './useFlash'
import type { WhaleServices } from '../types/services'

type DirKey = 'skins' | 'sounds' | 'bubbles' | 'media'

export function useAssetsDataDirs(opts: {
  getServices: () => Partial<WhaleServices>
}) {
  const assetsFlash: Flash = useFlash()
  const dataDirs = ref<{ skins: string; sounds: string; bubbles: string; media: string } | null>(null)
  const dataDirsOpen = ref(false)
  function toggleDataDirs() {
    dataDirsOpen.value = !dataDirsOpen.value
    if (dataDirsOpen.value && !dataDirs.value) {
      try { dataDirs.value = opts.getServices().dataDirs?.() || null } catch (err) { dataDirs.value = null }
    }
  }
  function openDataDir(key: DirKey) {
    assetsFlash.msg = ''
    assetsFlash.err = false
    try {
      // 只传枚举键：宿主按 key 现算绝对路径 —— 渲染层传不了任意路径（uTools 审核 1.16.0）。
      // 展示用的路径仍来自 dataDirs()，不参与「打开」这条链路
      const r = opts.getServices().openDir?.(key)
      if (!r || !r.ok) {
        assetsFlash.err = true
        assetsFlash.msg = '打开目录失败，可手动复制上面的路径到文件管理器'
      }
    } catch (err: any) {
      assetsFlash.err = true
      assetsFlash.msg = '打开目录失败：' + String(err?.message || err)
    }
  }

  return { assetsFlash, dataDirs, dataDirsOpen, toggleDataDirs, openDataDir }
}
