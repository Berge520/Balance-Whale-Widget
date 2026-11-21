/*
 * 「资源」页的素材总览 / 占用统计与媒体库只读快照。
 *
 * 为什么单独成文件：AssetsView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只做聚合计算（段数 / 体积 / 未使用计数 / 时间文案），不改任何素材；
 * 媒体列表本体在 views/MediaCard.vue，这里只留子组件回填的快照，供计数与可用性判断。
 *
 * 外部触点全部注入：域内不反向引用 AssetsView。
 */
import { computed, ref } from 'vue'
import type {
  BubbleMeta, MediaItem, SharedSoundItem, SkinGallery, SoundMeta, SoundRole,
} from '../types/services'
import { pad2 } from '../utils/format'
import { SOUND_ROLES } from './useSounds'

export function useAssetsStats(opts: {
  getCfg: () => any
  getSkinGallery: () => SkinGallery
  getBubbleItems: () => BubbleMeta[]
  getSoundsMeta: () => Record<SoundRole, SoundMeta[]>
  // 每个实播槽位被哪些「共享库段」勾着（父级按清单派生），闲置判定要用
  getSoundsSharedMeta: () => Record<string, string[]> | undefined
  getSharedSoundItems: () => SharedSoundItem[]
  getSharedSkinItems: () => Array<{ installed?: boolean; size?: number }>
  getHasAssets: () => boolean
}) {
  const importedSoundCount = computed(() => SOUND_ROLES.reduce((n, r) => n + (opts.getSoundsMeta()[r] || []).length, 0))
  // 「导入的音效」折叠标题右侧的概览：有几个槽位导入了自己那段（与每行的「已导入」同口径）。
  // 与上面的 importedSoundCount 不同 —— 后者是总段数（用于占用统计），这里是槽位数
  const soundImportedCount = computed(() => SOUND_ROLES.filter((r) => (opts.getSoundsMeta()[r] || []).length > 0).length)
  const assetTotalBytes = computed(() => {
    let n = 0
    for (const it of opts.getSkinGallery().items) n += Number(it.size) || 0
    for (const it of opts.getBubbleItems()) n += Number(it.size) || 0
    for (const r of SOUND_ROLES) for (const it of (opts.getSoundsMeta()[r] || [])) n += Number(it.size) || 0
    // 共享素材池（共享角色 + 共享音效）也是真占地方的：漏掉它们会让「合计」只报几 MB，
    // 用户在数据目录里看到几十 MB，会以为这里算错了
    for (const it of opts.getSharedSoundItems()) if (it.installed) n += Number(it.size) || 0
    for (const it of opts.getSharedSkinItems()) if (it.installed) n += Number(it.size) || 0
    return n
  })
  // assetSize：素材体积文案，已收进 utils/format.ts（此处直接引用）
  function assetAt(m: { at?: number } | null | undefined) {
    const t = Number(m && m.at) || 0
    if (!t) return '时间未知'
    const d = new Date(t)
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  }
  function assetAtShort(m: { at?: number } | null | undefined) {
    const t = Number(m && m.at) || 0
    if (!t) return '时间未知'
    const d = new Date(t)
    const now = new Date()
    const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
    const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
    if (sameDay(d, now)) return '今天 ' + hm
    const y = new Date(now.getTime() - 86400000)
    if (sameDay(d, y)) return '昨天 ' + hm
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${hm}`
  }

  // 未使用统计：磁盘上有、但按当前设置不会播放 / 显示的素材
  const unusedSkinIds = computed(() => {
    // 排除「正在用的那张」，口径与 App.vue 的 unusedSkinIds 逐字相同（那边是真正执行清理的一方，
    // 这里只用来显示「N 项未使用」的计数，两边不一致就会出现「显示有 N 项、点了却一个没删」）：
    // 选了画廊里的某张就用它；选了内置 / 共享角色（可能本机还没下载）用 cfg.skin 本身；
    // 选了 custom 用画廊 current —— 无论如何，正在用的那张永不算「未使用」
    const gallery = opts.getSkinGallery()
    const s = opts.getCfg().skin
    const keep = s === 'custom' ? (gallery.current || s) : s
    return gallery.items.filter((it) => it.id !== keep).map((it) => it.id)
  })
  const unusedSoundRoles = computed(() => {
    const out: SoundRole[] = []
    const meta = opts.getSoundsMeta()
    const sharedMeta = opts.getSoundsSharedMeta()
    const cfg = opts.getCfg()
    for (const r of SOUND_ROLES) {
      // 这个槽位「在用」的东西 = 自己导入的段 + 勾到它的共享库段；只有自己那段会被清，
      // 但它还被池里的段顶着的时候，清掉等于什么都没变（勾选态也没了），所以整槽一起跳过
      if (!(meta[r] || []).length) continue
      if ((sharedMeta?.[r] || []).length && cfg.soundOn) continue
      if (!cfg.soundOn) { out.push(r); continue }
      if (r === 'press' || r === 'release') { if (cfg.soundSet !== 'custom') out.push(r); continue }
      if (r === 'low' ? !cfg.lowAlertOn
        : r === 'budget' ? !cfg.budgetOn
          : r === 'peak' ? !cfg.peakRemindOn
            : !cfg.passThrough) out.push(r)
    }
    return out
  })

  // —— 媒体库只读快照 ——
  // 列表与全部交互（导入 / 删除 / 预览 / 设为背景·片头）已下沉到 views/MediaCard.vue：
  // 那是本页唯一不与其它卡共享状态的卡。这里只留一份**只读快照**，供「清除未使用」计数
  // （unusedMediaIds）与「清除全部素材」的可用性判断使用 —— 由子组件 emit('items') 回填。
  const mediaItems = ref<MediaItem[]>([])
  const unusedMediaIds = computed(() => mediaItems.value.filter((m) =>
    m.id !== opts.getCfg().bgMediaId && m.id !== opts.getCfg().bootIntroMediaId))
  const unusedCount = computed(() =>
    unusedSkinIds.value.length + unusedSoundRoles.value.length + unusedMediaIds.value.length)
  const hasAnyAssets = computed(() => opts.getHasAssets() || mediaItems.value.length > 0)
  function onMediaItems(items: MediaItem[]) { mediaItems.value = items }

  return {
    importedSoundCount, soundImportedCount, assetTotalBytes, assetAt, assetAtShort,
    unusedCount, hasAnyAssets, onMediaItems,
  }
}
