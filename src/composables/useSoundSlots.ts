/*
 * 「资源 → 音效」六槽位与共享库的挂载：槽位段 / 名字、候选面板、试听与 roles 落盘。
 *
 * 为什么单独成文件：AssetsView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只读写音效槽位与共享池的勾选关系；清单本体在 useSharedSounds，槽位元信息由父级 props 下发。
 *
 * 外部触点全部注入：域内不反向引用 AssetsView。
 */
import { computed, ref } from 'vue'
import type { SharedSoundItem, SoundMeta, SoundRole, WhaleServices } from '../types/services'
import type { Flash } from './useFlash'
import { SOUND_ROLE_LABEL } from './useSounds'

export function useSoundSlots(opts: {
  getSoundsMeta: () => Record<SoundRole, SoundMeta[]>
  getCfg: () => any
  // 已下载的共享库段（清单本体在 useSharedSounds）
  getSharedSoundInstalled: () => SharedSoundItem[]
  getServices: () => Partial<WhaleServices>
  flash: Flash
  refreshSharedSounds: () => void
  onPreviewSound: (role: SoundRole, idx: number) => void
  onPreviewSharedSound: (file: string, done: () => void) => void
  onRefreshSounds: () => void
  onPatch: (patch: Record<string, unknown>) => void
}) {
  function soundMetaOf(role: SoundRole): SoundMeta[] {
    return opts.getSoundsMeta()[role] || []
  }
  // 槽位里当前那段的名字（用于提示文案里点名「已导入的那段是谁」）。
  // 自己导入的段一个槽位只保留一段，所以取第一条即可。
  function soundNameOf(role: SoundRole): string {
    const it = soundMetaOf(role)[0]
    return it ? String(it.name || '') : ''
  }
  // 共享库里「参加了某槽位播放」的段（按 roles 反查）。槽位块下方列出来，可单独摘掉。
  function sharedPinnedTo(role: SoundRole): SharedSoundItem[] {
    return opts.getSharedSoundInstalled().filter((it) => it.roles.indexOf(role) >= 0)
  }
  // 已下载、但还没挂到本槽位的段 —— 「从共享库添加…」面板里可加的那些。
  // 已挂上的不重复出现（改到槽位块下方的「来自共享音效库」列表里管理），避免同一段在一处既显示「添加」又显示「移出」。
  function sharedPickCandidates(role: SoundRole): SharedSoundItem[] {
    return opts.getSharedSoundInstalled().filter((it) => it.roles.indexOf(role) < 0)
  }
  // 候选面板的关键词过滤。45 段全下载时，一个槽位就有 44 行候选 —— 不筛的话得靠滚动肉眼找。
  // 只按文件名匹配（这是行里唯一可读的信息），大小写不敏感。
  const soundPickQuery = ref('')
  const soundPickFiltered = computed(() => {
    const q = soundPickQuery.value.trim().toLowerCase()
    const list = sharedPickCandidates(soundPickOpen.value as SoundRole)
    if (!q) return list
    return list.filter((it) => String(it.name || '').toLowerCase().indexOf(q) >= 0)
  })

  // —— 从共享音效库添加音效到槽位（本卡内「这个槽位还想再挂几段共享库的」） ——
  // 语义与旧「选用」不同：不再把音频另存一份搬进槽位，而是把**当前槽位**加进池里那段的 roles。
  // 所以这里不需要选槽位（槽位就是当前展开的这个块），也就没有那个多余的下拉了。
  // 提示与「可下载音效」段共用 soundFlash —— 两边操作的是同一份素材池。
  // 哪个槽位展开了「从共享库添加」面板（空串 = 都没展开，同时只开一个）
  const soundPickOpen = ref<SoundRole | ''>('')
  // 卡尾「音效使用说明」的展开态。低频说明文字，默认收起 —— 纯展示态、不给父级
  const soundHelpOpen = ref(false)
  // 试听走父级（与本卡其它试听同一条音频通道，两个试听不会同时响）；
  // 和槽位已有的「试听」共用一条事件，父级只认角色不关心这声是从哪张卡点进来的。
  const pickPreviewRole = ref<SoundRole | ''>('')
  const previewingPickId = ref('')
  function doPreviewPickSound(it: SharedSoundItem) {
    if (pickPreviewRole.value) {
      opts.onPreviewSound(pickPreviewRole.value, -1)
      pickPreviewRole.value = ''
      if (previewingPickId.value === it.id) { previewingPickId.value = ''; return }
    }
    previewingPickId.value = it.id
    pickPreviewRole.value = 'press'
    opts.onPreviewSharedSound(it.file, () => {
      if (previewingPickId.value === it.id) { previewingPickId.value = ''; pickPreviewRole.value = '' }
    })
  }
  // 把当前槽位加进这段共享音效的 roles（这段就多参加一个槽位的播放）。
  // 「一段可同时挂多个槽位」是这次改动的核心 —— 槽位不再有「放不下」的容量焦虑。
  async function doAddPickSound(it: SharedSoundItem) {
    const role = soundPickOpen.value
    if (!role) return
    await applySharedRoles(it, it.roles.concat(role), `已把「${it.name}」加到${SOUND_ROLE_LABEL[role] || role}`)
  }
  // 从某槽位摘掉这段共享音效（只影响这一个槽位）
  async function doUnpinPickSound(it: SharedSoundItem, role: SoundRole) {
    await applySharedRoles(it, it.roles.filter((x) => x !== role), `已把「${it.name}」从${SOUND_ROLE_LABEL[role] || role}移出`)
  }
  // 共享库某段参加哪些槽位 —— 所有写入口最终都汇到这里，避免「切音色」的收尾逻辑在几处各写一遍。
  // 忙碌位已随段组件搬走（段内按钮自己禁用），这里只做落盘 + 收尾。
  async function applySharedRoles(it: SharedSoundItem, roles: SoundRole[], okMsg: string) {
    opts.flash.msg = ''
    opts.flash.err = false
    const r = opts.getServices().setSharedRoles?.(it.file, roles)
    opts.onRefreshSounds()
    opts.refreshSharedSounds()
    const cfg = opts.getCfg()
    if (r && r.ok) {
      // 挂上「按压 / 释放」这段时，若当前音色不是「自定义」，它不会响 —— 顺手切过去
      let switched = false
      const affectsTap = roles.some((x) => x === 'press' || x === 'release')
      if (cfg.soundOn && cfg.soundSet !== 'custom' && affectsTap) {
        opts.onPatch({ soundSet: 'custom' })
        switched = true
      }
      opts.flash.msg = okMsg + (switched ? '，并把「音色」切到了「自定义」' : '')
      opts.flash.err = false
    } else {
      opts.flash.msg = (r && r.error) || '设置失败'
      opts.flash.err = true
    }
  }

  return {
    soundMetaOf, soundNameOf, sharedPinnedTo, sharedPickCandidates,
    soundPickQuery, soundPickFiltered, soundPickOpen, soundHelpOpen, previewingPickId,
    doPreviewPickSound, doAddPickSound, doUnpinPickSound, applySharedRoles,
  }
}
