// 自定义音效（按压/释放两段 + 四类提醒各一组）的状态与动作。
// 从 App.vue 抽出（P2 设置页去枢纽化）：这一域自带一套完整的「导入 → 裁剪 → 试听 → 删除」闭环，
// 与形象 / 气泡图 / 背景媒体的状态互不相交，唯一的外部触点只有三处：宿主服务、试听音量（cfg.vol）、
// 删除后要通知资产页重拉（bumpAssetRev）。三处都由调用方注入，本模块不反向引用 App.vue。
//
// 每个槽位只保留一段：再导入就是替换掉旧的（挂件端不再有「随机播」这回事）。
// 同值副本：preload 不参与打包，设置页读不到宿主常量（见 public/preload/lib/sounds.js 的 ROLES / ROLE_LABEL）。
import { ref } from 'vue'
import { useFlash, type Flash } from './useFlash'
import type { AlertRole, SoundMeta, SoundRole, WhaleServices } from '../types/services'

export const SOUND_ROLES: SoundRole[] = ['press', 'release', 'low', 'budget', 'peak', 'pass']
// 四类提醒各自的提醒音：留空 = 用内置提醒音（挂件页 ALERT_FALLBACK），导入后跟随音效开关与音量
// 类型是 SoundRole 的提醒子集：它们还要索引 cfg.alertVols（音色两段没有独立音量）
export const ALERT_SOUND_ROLES: AlertRole[] = ['low', 'budget', 'peak', 'pass']
export const SOUND_ROLE_LABEL: Record<SoundRole, string> = {
  press: '按压音效', release: '释放音效',
  low: '低余额提醒音', budget: '预算提醒音', peak: '峰谷提醒音', pass: '穿透提醒音',
}

// 六槽位统一初始化：宿主返回值缺键时也保证是空值（模板里到处取值）
function blankSoundMap<T>(fill: T): Record<SoundRole, T> {
  const out = {} as Record<SoundRole, T>
  for (const r of SOUND_ROLES) out[r] = fill
  return out
}

export function useSounds(opts: {
  cfg: any
  services: () => Partial<WhaleServices>
  // 删除槽位后要让资产页重拉「已下载」态与共享池勾选态；父级持有那个信号
  bumpAssetRev: () => void
}) {
  const soundsMeta = ref(blankSoundMap<SoundMeta[]>([]))
  // 音效本体（base64 data URL）只用于「试听」：元信息里只有文件名，播不了
  const soundData = ref(blankSoundMap<string[]>([]))
  const soundFlash: Flash = useFlash()
  // 试听实例放在模块级：再点「试听」先停掉上一个，避免两段音频叠在一起
  let previewAudio: HTMLAudioElement | null = null
  // 当前实例的收尾回调（自然放完 / 被停掉时调用），见 playAudioUrl
  let previewOnDone: (() => void) | null = null
  // 波形裁剪弹层：非空时显示（选文件 → 裁剪 → 确认后才落盘）
  const soundTrim = ref<{ dataUrl: string; name: string; role: SoundRole } | null>(null)
  // 模板里取某个槽位的元信息：直接写 soundsMeta[r] 的索引访问收窄不稳，统一走这个小函数
  function soundMetaOf(role: SoundRole): SoundMeta[] {
    return soundsMeta.value[role] || []
  }
  // 槽位概览文案：报该槽位当前那段的名字（空则回空串）。
  // 每个槽位最多一段，所以不再有「首个 等 N 段」的分支 —— 那种写法在两段同名时会拼成
  // 字面量「来财 等 2 段」，读着像一个叫「来财等2段」的音效，是块旧伤。
  // 为兼容用户升级前存下的多段数据（旧 meta 里可能仍有 2 段），这里只取第一段展示。
  function soundLabel(role: SoundRole): string {
    const list = soundMetaOf(role)
    return list.length ? list[0].name : ''
  }
  function refreshSounds() {
    const m = opts.services().getSounds?.()
    const next = blankSoundMap<SoundMeta[]>([])
    if (m) for (const r of SOUND_ROLES) next[r] = m[r] || []
    soundsMeta.value = next
    const d = opts.services().getSoundData?.()
    const nextData = blankSoundMap<string[]>([])
    if (d) for (const r of SOUND_ROLES) nextData[r] = d[r] || []
    soundData.value = nextData
  }
  // 「勾了哪些槽位」的共享音效段：池段自身的 roles 不随实播槽位下发（getSounds 只给六个实播槽位），
  // 缺了它设置页会把「池里还有段在用」当成闲置而清空。清单只在 AssetsView 里（那是唯一能操作池的地方），
  // 由它拉到后 emit 上来，父级只做判定，不再自己查一遍
  const soundsSharedMeta = ref<Record<SoundRole, string[]>>(blankSoundMap<string[]>([]))
  function onSharedSoundsMeta(meta: Record<string, string[]>) {
    const out = blankSoundMap<string[]>([])
    for (const r of SOUND_ROLES) out[r] = (meta && meta[r]) || []
    soundsSharedMeta.value = out
  }
  // 停止试听。onDone 是当前实例的收尾回调（见 playAudioUrl）：停掉时也要调用，
  // 否则「试听中」的状态标记会留在界面上，按钮一直显示「停止」。
  function stopPreviewSound() {
    const el = previewAudio
    if (!el) return
    previewAudio = null
    const done = previewOnDone
    previewOnDone = null
    try { el.pause() } catch (err) {}
    if (done) done()
  }
  // 试听一段音频（自定义音效与内置音色共用）：错误写进传入的消息态，各自卡片里显示。
  // onDone 在自然放完 / 被 stopPreviewSound 打断时各调一次，供调用方清「正在播哪一段」的标记。
  function playAudioUrl(url: string, flash: Flash, onDone?: () => void) {
    stopPreviewSound()
    try {
      const el = new Audio(url)
      el.volume = Math.min(1, Math.max(0, opts.cfg.vol))
      previewAudio = el
      previewOnDone = onDone || null
      // 只有「当前实例」才清状态：用户连点两段时，先一段的 ended 会晚于 stopPreviewSound 触发，
      // 不加这层判断会把后一段的状态标记误清掉，按钮刚亮又灭。
      el.onended = () => {
        if (previewAudio === el) { previewAudio = null; previewOnDone = null }
        if (onDone) onDone()
      }
      // play() 是 Promise：解码失败或被自动播放策略拦下时给个提示，不要静默
      el.play().catch((err: any) => {
        flash.err = true
        flash.msg = '试听失败：' + String(err?.message || err)
        if (previewAudio === el) { previewAudio = null; previewOnDone = null }
        if (onDone) onDone()
      })
    } catch (err: any) {
      flash.err = true
      flash.msg = '试听失败：' + String(err?.message || err)
      if (onDone) onDone()
    }
  }
  // 试听某一段（idx 是该槽位里的第几段；一段一槽位后恒为 0，留 idx 是为迁就旧数据的多段形态）
  function doPreviewSound(role: SoundRole, idx: number) {
    soundFlash.msg = ''
    soundFlash.err = false
    const url = soundData.value[role][idx]
    if (!url) {
      soundFlash.err = true
      soundFlash.msg = '没有可试听的音效，请先导入'
      return
    }
    playAudioUrl(url, soundFlash)
  }
  // 试听一段内置音色（「挂件外观 → 音色」里小黄鸭 / 音效 1 的试听）。
  // 内置音色的路径是挂件页同值副本（见下面 BUILTIN_SOUND_FILES 与 check-shared 的比对），
  // 直接 new Audio(url) 即可，不走 soundData —— 那份只装用户导入的槽位音。
  function doPreviewBuiltinSound(url: string) {
    soundFlash.msg = ''
    soundFlash.err = false
    playAudioUrl(url, soundFlash)
  }
  // 试听共享库里的一段（资源 tab 槽位内的「选用…」面板用）：按落盘文件名取 data URL。
  // 本来只有「共享音效」卡自己的试听函数，但那条路在 AssetsView 内部、只认卡内的选中 id，
  // 槽位面板没法复用，故在父级单开一条（两边读的是同一个素材池，取数据方式一致）。
  function doPreviewSharedSound(file: string, done?: () => void) {
    soundFlash.msg = ''
    soundFlash.err = false
    const r = opts.services().readSharedSoundData?.(file)
    if (!r || !r.ok || !r.url) {
      soundFlash.msg = (r && r.error) || '没有可试听的音效'
      soundFlash.err = true
      if (done) done()
      return
    }
    playAudioUrl(r.url, soundFlash, done)
  }
  // 导入先取文件（宿主只读成 data URL，不落盘）→ 弹波形裁剪窗 → 确认后才写盘
  function doImportSound(role: SoundRole) {
    soundFlash.msg = ''
    soundFlash.err = false
    try {
      const r = opts.services().pickSoundFile?.()
      if (!r) {
        soundFlash.err = true
        soundFlash.msg = '宿主 API 不可用'
        return
      }
      if (r.canceled) return
      if (!r.ok || !r.dataUrl) {
        soundFlash.err = true
        soundFlash.msg = '导入失败：' + (r.error || '未知错误')
        return
      }
      soundTrim.value = { dataUrl: r.dataUrl, name: r.name || '', role: role }
    } catch (err: any) {
      soundFlash.err = true
      soundFlash.msg = '导入失败：' + String(err?.message || err)
    }
  }
  function onSoundTrimConfirm(p: { dataUrl: string; name: string }) {
    const role: SoundRole = soundTrim.value ? soundTrim.value.role : 'press'
    soundTrim.value = null
    soundFlash.msg = ''
    soundFlash.err = false
    try {
      const r = opts.services().importSoundFromData?.(role, p.name, p.dataUrl)
      if (!r) {
        soundFlash.err = true
        soundFlash.msg = '宿主 API 不可用'
        return
      }
      if (!r.ok) {
        soundFlash.err = true
        soundFlash.msg = '导入失败：' + (r.error || '未知错误')
        return
      }
      soundFlash.msg = `已导入${SOUND_ROLE_LABEL[role]}「${r.name || p.name}」`
      refreshSounds()
    } catch (err: any) {
      soundFlash.err = true
      soundFlash.msg = '导入失败：' + String(err?.message || err)
    }
  }
  // 删除：给了 file 只删这一段，不给就清空整个槽位（批量清除走后者）
  function doRemoveSound(role: SoundRole, file?: string) {
    soundFlash.msg = ''
    soundFlash.err = false
    try {
      const r = opts.services().removeSound?.(role, file)
      if (r && r.ok) {
        // r.removed === 0：文件其实早已不在（例如手动清了 userData 目录），别报「已删除」
        soundFlash.msg = r.removed === 0
          ? `${SOUND_ROLE_LABEL[role]}本来就没有可删的音频，已同步记录`
          : (file ? `已删除${SOUND_ROLE_LABEL[role]}的一段` : `已删除${SOUND_ROLE_LABEL[role]}`)
        refreshSounds()
        // 共享库清单由 AssetsView 自己拉（父级不持副本），删掉的若是池里那段，
        // 池列表的勾选态要跟着变 —— 资源卡在本 Tab 里也是异步组件，走同一个素材刷新信号
        opts.bumpAssetRev()
      } else {
        // 早先只在 ok 时写消息：失败时界面静默，用户以为删掉了，再点也没反应
        soundFlash.err = true
        soundFlash.msg = '删除失败：' + ((r && r.error) || '未知错误')
      }
    } catch (err: any) {
      soundFlash.err = true
      soundFlash.msg = '删除失败：' + String(err?.message || err)
    }
  }

  return {
    soundsMeta, soundData, soundTrim, soundsSharedMeta, soundFlash,
    soundMetaOf, soundLabel, refreshSounds, onSharedSoundsMeta, stopPreviewSound,
    doPreviewSound, doPreviewBuiltinSound, doPreviewSharedSound,
    doImportSound, onSoundTrimConfirm, doRemoveSound,
  }
}
