/*
 * 设置页「自定义素材」的气泡图管理与总览 / 清除动作。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域管的是「导了什么、占多大、要不要删」，与「挂件外观」只管「用哪个」分工；
 * 形象画廊与音效槽位的状态仍归各自的域，这里只按注入的引用读写。
 *
 * 外部触点全部注入：域内不反向引用 App.vue，也不引宿主 constants
 * （DEFAULT_SKIN 在 scripts/check-shared.mjs 里是从 App.vue 抠取比对的，必须留在原处）。
 * mediaRefreshTick 在 App.vue 里声明在本域构造之后，故按回调注入（只在动作里调用）。
 */
import { computed, ref } from 'vue'
import type { BubbleMeta, MediaItem, SkinGallery, SkinMeta, SoundRole } from '../types/services'
import { SOUND_ROLE_LABEL, SOUND_ROLES } from './useSounds'
import { useFlash, type Flash } from './useFlash'

export function useAssetLibrary(opts: {
  services: () => any
  cfg: any
  patchCfg: (p: Record<string, any>) => unknown
  makeThumb: (dataUrl: string) => Promise<string>
  skinMeta: { value: SkinMeta | null }
  skinGallery: { value: SkinGallery }
  skinPicked: { value: string[] }
  skinFlash: Flash
  refreshSkin: () => void
  soundsMeta: { value: Record<string, any[]> }
  soundFlash: Flash
  refreshSounds: () => void
  bumpAssetRev: () => void
  onMediaChanged: () => void
  bumpMediaRefresh: () => void
  defaultSkin: string
}) {
  const cfg = opts.cfg
  const patchCfg = opts.patchCfg
  const svc = opts.services

  // —— 自定义气泡图片（点鲸鱼抽到「动图组」时随机显示一张） ——
  // 与形象的关键差别：没有「当前用哪张」——有图就随机抽，删光即自动回退内置 rua.webp，所以没有「使用中」标记。
  // 也不裁剪（原图原样落盘）：气泡里放的多是动图或整图，canvas 重编码会丢动画帧。
  const bubbleItems = ref<BubbleMeta[]>([])
  const bubbleFlash: Flash = useFlash()
  function refreshBubbles() {
    const r = svc().listBubbles?.()
    bubbleItems.value = r && Array.isArray(r.items) ? r.items : []
  }
  // 导入：先取文件（宿主只读成 data URL，不落盘）→ 生成缩略图 → 写盘
  async function doImportBubble() {
    bubbleFlash.msg = ''
    bubbleFlash.err = false
    try {
      const r = svc().pickBubbleFile?.()
      if (!r) {
        bubbleFlash.err = true
        bubbleFlash.msg = '宿主 API 不可用'
        return
      }
      if (r.canceled) return
      if (!r.ok || !r.dataUrl) {
        bubbleFlash.err = true
        bubbleFlash.msg = '导入失败：' + (r.error || '未知错误')
        return
      }
      const thumb = await opts.makeThumb(r.dataUrl)
      const ir = svc().importBubbleFromData?.(r.name || '', r.dataUrl, thumb)
      if (!ir) {
        bubbleFlash.err = true
        bubbleFlash.msg = '宿主 API 不可用'
        return
      }
      if (!ir.ok) {
        bubbleFlash.err = true
        bubbleFlash.msg = '导入失败：' + (ir.error || '未知错误')
        return
      }
      bubbleFlash.msg = `已导入气泡图「${ir.name || r.name || ''}」，点小鲸鱼时会随机显示`
      refreshBubbles()
    } catch (err: any) {
      bubbleFlash.err = true
      bubbleFlash.msg = '导入失败：' + String(err?.message || err)
    }
  }
  function doRemoveBubble(id: string) {
    bubbleFlash.msg = ''
    bubbleFlash.err = false
    try {
      const r = svc().removeBubble?.(id)
      if (!r || !r.ok) {
        bubbleFlash.err = true
        bubbleFlash.msg = '删除失败：' + ((r && r.error) || '未知错误')
        return
      }
      bubbleFlash.msg = r.left ? '已删除该气泡图' : '已删除最后一张气泡图，挂件回退内置动图'
      refreshBubbles()
    } catch (err: any) {
      bubbleFlash.err = true
      bubbleFlash.msg = '删除失败：' + String(err?.message || err)
    }
  }

  // —— 自定义素材总览（形象 + 气泡图 + 六段音效的集中管理） ——
  // 与「挂件外观」分工：那边只管「用哪个」（选内置还是自定义），这里管「导了什么、占多大、要不要删」。
  // 素材管理不跟着「形象 / 音色」的选择走 —— 之前藏在 v-if="cfg.skin === 'custom'" 里，
  // 一旦切回内置形象，导入的素材在界面上就消失了（磁盘上还占着），既看不到也删不掉。
  const hasAssets = computed(() => !!opts.skinMeta.value || bubbleItems.value.length > 0
    || SOUND_ROLES.some((r) => opts.soundsMeta.value[r].length > 0))
  // 素材在、但设置没在用（形象/音色选的是内置）时提示一句，免得用户以为导入没生效。
  // 只管按压/释放两段：提醒音与「音色」无关，只受音效开关与音量影响
  const skinUnused = computed(() => !!opts.skinMeta.value && cfg.skin !== 'custom')
  const soundUnused = computed(() => (opts.soundsMeta.value.press.length > 0 || opts.soundsMeta.value.release.length > 0)
    && (!cfg.soundOn || cfg.soundSet !== 'custom'))

  // 「未使用」= 磁盘上有、但按当前设置不会播放 / 显示的素材：
  // 形象：画廊里「正在用的那张」以外的一些（见下）
  // 音效：音效开关关 → 全部未使用；按压/释放看「音色」是否自定义；四类提醒音看对应提醒开关
  // ⚠️ 早先这里写的是 `cfg.skin === 'custom' ? current : ''`：一旦选了内置/共享角色，
  // cfg.skin 就不是 custom，cur 恒为空 → 画廊里每一张都算「未使用」，点「清除未使用」
  // 会把用户自己导入的整柜形象连同正在用的那张一起删光。现在三种情形分别取「正在用的 id」：
  // 选了画廊里的某张就用它；选了内置/历史/共享角色（可能本机还没下载）用 cfg.skin 本身；
  // 选了 custom 用画廊 current —— 无论如何，正在用的那张永不算「未使用」
  // （同一份口径在 views/AssetsView.vue 里还有一份，改这里要同步改那里）
  const unusedSkinIds = computed(() => {
    const s = cfg.skin
    const keep = s === 'custom' ? (opts.skinGallery.value.current || s) : s
    return opts.skinGallery.value.items.filter((it) => it.id !== keep).map((it) => it.id)
  })
  const unusedSoundRoles = computed(() => {
    const out: SoundRole[] = []
    for (const r of SOUND_ROLES) {
      if (!opts.soundsMeta.value[r].length) continue
      if (!cfg.soundOn) { out.push(r); continue }
      if (r === 'press' || r === 'release') { if (cfg.soundSet !== 'custom') out.push(r); continue }
      if (r === 'low' ? !cfg.lowAlertOn
        : r === 'budget' ? !cfg.budgetOn
          : r === 'peak' ? !cfg.peakRemindOn
            : !cfg.passThrough) out.push(r)
    }
    return out
  })

  // 全部清除：形象 + 气泡图 + 六段音效（与「数据与隐私」里的按项清除同源，但只清素材、不动其它数据）。
  // 清完把形象/音色从「自定义」回退为内置，避免停在「自定义」却无素材可用。
  //
  // ⚠️ 形象这一条必须走 removeSkins（批量），不能 for 循环逐张 removeSkin：
  // 后者每张都做一次 readRaw + writeRaw（整份画廊 JSON 序列化落盘），还会推两次挂件
  //（其中一次是共享角色图池；曾经连本体一起搬 —— 单张 0.9~2.7MB 读成 base64，现在只推清单，见 skins.js）。
  // 36 张共享角色就是 36 次全量写盘 + 72 次挂件推送，渲染进程主线程被压住 —— 这就是「清了半天」的来源。
  // removeSkins 内部一趟读改写盘，且只在真删掉东西时推一次挂件（见 settings.js）。
  // 气泡图 / 音效本就走「一次调用清一类」的口子，逐张 / 逐槽循环的开销在槽位数量级，不必改。
  function doClearAssets() {
    opts.skinFlash.msg = ''
    opts.soundFlash.msg = ''
    bubbleFlash.msg = ''
    opts.skinFlash.err = false
    opts.soundFlash.err = false
    bubbleFlash.err = false
    try {
      let failed = ''
      // 画廊多张：一次批量删完（回传 failed 数，用于提示哪一类没清干净）
      const skinIds = opts.skinGallery.value.items.map((it) => it.id)
      if (skinIds.length) {
        const r = svc().removeSkins?.(skinIds)
        if (!r || !r.ok || r.failed) failed = '形象'
      }
      for (const it of bubbleItems.value.slice()) {
        const r = svc().removeBubble?.(it.id)
        if (!r || !r.ok) failed = failed || '气泡图'
      }
      for (const role of SOUND_ROLES) {
        if (!opts.soundsMeta.value[role].length) continue
        const r = svc().removeSound?.(role)
        if (!r || !r.ok) failed = failed || SOUND_ROLE_LABEL[role]
      }
      // 背景/片头媒体也属于「导入的素材」；clearAll 会把它引用的背景/片头配置回退
      const mediaR = svc().mediaClearAll?.()
      if (!mediaR || !mediaR.ok) failed = failed || '背景/片头媒体'
      opts.bumpMediaRefresh()
      opts.refreshSkin()
      refreshBubbles()
      opts.refreshSounds()
      opts.onMediaChanged()
      // 唤醒资产页重拉「已下载」态（不动 assetRev 就停在上次结果，「1 / 36 已下载」删光后还在）
      opts.bumpAssetRev()
      opts.skinPicked.value = []
      if (failed) {
        opts.skinFlash.err = true
        opts.skinFlash.msg = `部分素材清除失败：${failed}`
        return
      }
      opts.skinFlash.msg = '已清除全部导入素材'
      if (cfg.skin === 'custom') {
        cfg.skin = opts.defaultSkin
        patchCfg({ skin: cfg.skin })
      }
      if (cfg.soundSet === 'custom') {
        cfg.soundSet = 'duck'
        patchCfg({ soundSet: cfg.soundSet })
      }
    } catch (err: any) {
      opts.skinFlash.err = true
      opts.skinFlash.msg = '清除失败：' + String(err?.message || err)
    }
  }

  function doClearUnused() {
    // 先快照：删完 computed 会变 0，消息里的数量得用删除前的
    const skinIds = unusedSkinIds.value.slice()
    const roles = unusedSoundRoles.value.slice()
    let unusedMedia: MediaItem[] = []
    try {
      const list = svc().mediaList?.()
      unusedMedia = (list && list.ok ? list.items : []).filter((m: MediaItem) =>
        m.id !== cfg.bgMediaId && m.id !== cfg.bootIntroMediaId)
    } catch (err) { unusedMedia = [] }
    if (!skinIds.length && !roles.length && !unusedMedia.length) return
    opts.skinFlash.msg = ''
    opts.soundFlash.msg = ''
    opts.skinFlash.err = false
    opts.soundFlash.err = false
    try {
      let failed = ''
      // 与 doClearAssets 同口径：形象走批量接口（逐张 removeSkin 是 N 次全量写盘 + N 次挂件推送）
      if (skinIds.length) {
        const r = svc().removeSkins?.(skinIds)
        if (!r || !r.ok || r.failed) failed = '形象'
      }
      for (const role of roles) {
        const r = svc().removeSound?.(role)
        if (!r || !r.ok) failed = failed || SOUND_ROLE_LABEL[role]
      }
      let mediaRemoved = 0
      for (const m of unusedMedia) {
        const r = svc().mediaRemove?.(m.id)
        if (!r || !r.ok) failed = failed || '背景/片头媒体'
        else mediaRemoved++
      }
      if (unusedMedia.length) opts.bumpMediaRefresh()
      opts.refreshSkin()
      opts.refreshSounds()
      // 同上：形象卡的下载态由资产页自管
      opts.skinPicked.value = []
      if (failed) {
        opts.skinFlash.err = true
        opts.skinFlash.msg = `部分素材清除失败：${failed}`
        return
      }
      opts.skinFlash.msg = `已清除 ${skinIds.length + roles.length + mediaRemoved} 项未使用素材（正在使用的已保留）`
    } catch (err: any) {
      opts.skinFlash.err = true
      opts.skinFlash.msg = '清除失败：' + String(err?.message || err)
    }
  }

  return {
    bubbleItems, bubbleFlash, refreshBubbles, doImportBubble, doRemoveBubble,
    hasAssets, skinUnused, soundUnused, doClearAssets, doClearUnused,
  }
}
