// 「可下载形象」的两批来源（随包内置 skinPack / 共享角色 sharedSkin）状态与下载动作。
// 从 AssetsView.vue 抽出：那文件已撞行数棘轮，且这两批语义一致（上游有、还没落盘、点缩略图下一张），
// 放一起才能保证「下载剩余 N 张」这类汇总口径只写一处。
// 只负责状态与 IPC 调用；落盘后的画廊 / 配置刷新一律经 emit 交父级。
import { computed, ref } from 'vue'
import { useFlash, type Flash } from './useFlash'
import { failText, fetchAsDataUrl } from '../utils/format'
import type { SharedSkinList, SkinPackList, WhaleServices } from '../types/services'

export function useSkinDownloads(opts: {
  cfg: any
  services: () => Partial<WhaleServices>
  sharedSkinPackSkins: () => Array<{ id: string; name: string }>
  // 读打包缩略图转 data URL：LookView 域的 backfillMissingThumbs 也要用，父级是唯一来源
  sharedSkinThumbDataUrl: (id: string) => Promise<string>
  dlTickStart: () => void
  doUseSkin: (id: string) => void
  refreshSkin: () => void
  openDl: (key: 'skins' | 'sounds') => void
}) {
  // 两批下载「点在下载中时」的统一回执：原先几处 busy 守卫都是裸 return，
  // 用户点下去屏幕上什么都不发生，只能当成「按钮坏了」反复点。也要写进**另一批**的消息槽 ——
  // 宿主 skin-packs 的 running 锁是两批共用的，只提示本批会让人以为另一批没在跑
  function busyNote(own: Flash, other?: Flash) {
    own.err = false
    own.msg = '正在下载中，请等当前这批下完再点'
    if (other) {
      other.err = false
      other.msg = own.msg
    }
  }
  // —— 随包内置（整包 Release / 单张 raw 直链） ——
  function skinPackThumb(id: string) {
    return './whale-pack/thumbs/' + encodeURIComponent(id) + '.webp'
  }
  // 宿主定位不到插件目录，缩略图必须由渲染进程给；下载内置形象时若不带缩略图，
  // 画廊只能回落读原图（MB 级），很快耗尽回落预算变「无预览」。
  function skinPackThumbDataUrl(id: string) {
    return fetchAsDataUrl(skinPackThumb(id))
  }
  const skinPackList = ref<SkinPackList | null>(null)
  const skinPackBusy = ref(false)
  const skinPackFlash: Flash = useFlash()
  const skinPackInstalled = computed<Record<string, boolean>>(() => {
    const out: Record<string, boolean> = {}
    for (const it of (skinPackList.value?.items || [])) out[it.id] = it.installed === true
    return out
  })
  const skinPackItems = computed(() => skinPackList.value?.items || [])
  const skinPackInstalledCount = computed(() => skinPackItems.value.filter((it) => it.installed).length)
  const skinPackRemainBytes = computed(() => skinPackItems.value.reduce((n, it) => n + (it.installed ? 0 : Number(it.size) || 0), 0))
  // 清单里没有 name 字段，展示名一律回落成 id —— 全卡统一，免得标题用 name、缩略图用 id 对不上
  function skinPackLabel(id: string) {
    return id
  }
  function refreshSkinPacks() {
    const r = opts.services().listSkinPacks?.()
    skinPackList.value = r && Array.isArray(r.items) ? r : null
  }
  async function doDownloadSkinPacks() {
    if (skinPackBusy.value) { busyNote(skinPackFlash, sharedSkinFlash); return }
    skinPackFlash.msg = ''
    skinPackFlash.err = false
    skinPackBusy.value = true
    opts.dlTickStart()
    try {
      const r = await opts.services().downloadSkinPacks?.(opts.cfg.skinPackSrc || '')
      opts.refreshSkin()
      refreshSkinPacks()
      if (r && r.cancelled) {
        skinPackFlash.msg = '已取消下载'
        skinPackFlash.err = false
        return
      }
      if (!r || !r.ok) {
        skinPackFlash.msg = (r && r.error) || '下载失败，请稍后重试'
        skinPackFlash.err = true
        return
      }
      const n = (r.installed || []).length
      skinPackFlash.msg = n ? `已下载 ${n} 张形象`
        : (r.errors && r.errors.length ? `部分形象未能写入：${r.errors[0]}` : '形象已是最新，无需重复下载')
      skinPackFlash.err = !!(r.errors && r.errors.length)
    } finally {
      skinPackBusy.value = false
    }
  }
  async function doSkinPackCell(id: string) {
    if (skinPackInstalled.value[id]) { opts.doUseSkin(id); return }
    if (skinPackBusy.value) { busyNote(skinPackFlash, sharedSkinFlash); return }
    skinPackFlash.msg = ''
    skinPackFlash.err = false
    skinPackBusy.value = true
    opts.dlTickStart()
    try {
      // 单张下载：宿主按 id 取那一张的原始图，逐张 sha256 校验后落盘。
      // 与共享角色（点一张下一张）语义一致，用户不必记「这张卡点缩略图会连带下别的」。
      const thumb = await skinPackThumbDataUrl(id)
      const r = await opts.services().downloadSkinPackItem?.(id, opts.cfg.skinPackSrc || '', thumb)
      opts.refreshSkin()
      refreshSkinPacks()
      if (r && r.cancelled) {
        skinPackFlash.msg = '已取消下载'
        skinPackFlash.err = false
        return
      }
      if (!r || !r.ok) {
        skinPackFlash.msg = (r && r.error) || '下载失败，请稍后重试'
        skinPackFlash.err = true
        return
      }
      skinPackFlash.msg = `已下载「${skinPackLabel(id)}」`
      skinPackFlash.err = false
      opts.doUseSkin(id)
    } finally {
      skinPackBusy.value = false
    }
  }

  // —— 共享角色 ——
  const sharedSkinList = ref<SharedSkinList | null>(null)
  const sharedSkinBusy = ref(false)
  const sharedSkinFlash: Flash = useFlash()
  const sharedSkinInstalled = computed<Record<string, boolean>>(() => {
    const out: Record<string, boolean> = {}
    for (const it of (sharedSkinList.value?.items || [])) out[it.id] = it.installed === true
    return out
  })
  const sharedSkinItems = computed(() => sharedSkinList.value?.items || [])
  const sharedSkinInstalledCount = computed(() => sharedSkinItems.value.filter((it) => it.installed).length)
  const sharedSkinRemainBytes = computed(() => Number(sharedSkinList.value?.totalSize || 0)
    - sharedSkinItems.value.reduce((n, it) => n + (it.installed ? (Number(it.size) || 0) : 0), 0))
  const sharedSkinNames = computed<Record<string, string>>(() => {
    const out: Record<string, string> = {}
    for (const s of opts.sharedSkinPackSkins()) out[s.id] = s.name
    return out
  })
  function refreshSharedSkins() {
    const r = opts.services().listSharedSkins?.()
    sharedSkinList.value = r && Array.isArray(r.items) ? r : null
  }
  // 36 张串行、单张失败不中断；调方（卡头「下载剩余」/ 点缩略图）只关心把请求发出去，
  // 失败明细由 sharedSkinFlash 回显。
  // 返回值 = 用户是否中途取消：「下载剩余 N 张」的编排据此停掉后面的整包下载，
  // 否则取消完共享角色还会接着下随包内置那批，与「取消」的预期相反。
  async function doDownloadSharedSkins(): Promise<boolean> {
    if (sharedSkinBusy.value) { busyNote(sharedSkinFlash, skinPackFlash); return false }
    sharedSkinFlash.msg = ''
    sharedSkinFlash.err = false
    sharedSkinBusy.value = true
    opts.dlTickStart()
    try {
      const todo = sharedSkinItems.value.filter((it) => !it.installed)
      const failed: string[] = []
      let done = 0
      for (const it of todo) {
        const r = await opts.services().downloadSharedSkin?.(it.id, opts.cfg.skinPackSrc || '',
          await opts.sharedSkinThumbDataUrl(it.id))
        // 用户点了取消：立刻停掉整批（36 张串行时尤其重要），提示已下多少、不当失败报红
        if (r && r.cancelled) {
          sharedSkinFlash.msg = `已取消下载（本次已下载 ${done} 张）`
          sharedSkinFlash.err = false
          return true
        }
        if (!r || !r.ok) failed.push(it.name + '：' + ((r && r.error) || '下载失败'))
        else done++
        refreshSharedSkins()
        opts.refreshSkin()
      }
      const okCount = todo.length - failed.length
      if (failed.length) {
        sharedSkinFlash.msg = `已下载 ${okCount} 张，${failed.length} 张失败 —— ${failText(failed)}`
        sharedSkinFlash.err = true
        return false
      }
      sharedSkinFlash.msg = todo.length ? `已下载 ${todo.length} 张共享角色` : '共享角色已是最新，无需重复下载'
      sharedSkinFlash.err = false
      return false
    } finally {
      sharedSkinBusy.value = false
    }
  }
  // 点共享角色缩略图：已下载 → 直接选用；未下载 → 只下这一张（不是整批）。
  // 不用 async：内层用 .then 串起来，避免被调用处 await 后与整批下载的 busy 守卫互相卡住。
  function doSharedSkinCell(id: string) {
    if (sharedSkinInstalled.value[id]) { opts.doUseSkin(id); return }
    if (sharedSkinBusy.value) { busyNote(sharedSkinFlash, skinPackFlash); return }
    sharedSkinFlash.msg = ''
    sharedSkinFlash.err = false
    sharedSkinBusy.value = true
    opts.dlTickStart()
    opts.sharedSkinThumbDataUrl(id).then((thumb) => {
      const p = opts.services().downloadSharedSkin?.(id, opts.cfg.skinPackSrc || '', thumb)
      // 老宿主（无该 API）时 p 为 undefined，退回一个立即失败的结果，走同一套提示
      return p && typeof p.then === 'function' ? p : { ok: false, error: '当前版本不支持单张下载' }
    }).then((r) => {
      opts.refreshSkin()
      refreshSharedSkins()
      if (r && r.cancelled) {
        sharedSkinFlash.msg = '已取消下载'
        sharedSkinFlash.err = false
        return
      }
      if (!r || !r.ok) {
        sharedSkinFlash.msg = (r && r.error) || '下载失败，请稍后重试'
        sharedSkinFlash.err = true
        return
      }
      sharedSkinFlash.msg = `已下载「${r.name || id}」`
      sharedSkinFlash.err = false
      opts.doUseSkin(id)
    }).catch((err) => {
      sharedSkinFlash.msg = String((err && err.message) || err || '未知错误')
      sharedSkinFlash.err = true
    }).finally(() => {
      sharedSkinBusy.value = false
    })
  }

  // —— 合并卡的汇总（两批并成一个口径，用户不必分别数「内置剩几张 + 共享剩几张」） ——
  const remoteSkinCount = computed(() => skinPackItems.value.length + sharedSkinItems.value.length)
  const remoteSkinInstalledCount = computed(() => skinPackInstalledCount.value + sharedSkinInstalledCount.value)
  const skinRemainCount = computed(() =>
    (skinPackItems.value.length - skinPackInstalledCount.value)
    + (sharedSkinItems.value.length - sharedSkinInstalledCount.value))
  const skinRemainBytes = computed(() => skinPackRemainBytes.value + sharedSkinRemainBytes.value)
  const skinAnyBusy = computed(() => skinPackBusy.value || sharedSkinBusy.value)
  // 先补共享角色（36 张串行、每张独立失败反馈，是大头），再补随包内置（整包 Release）。
  // 共享角色被用户取消时不再接着下随包内置 —— 否则「取消」只停了一半
  async function doDownloadAllSkins() {
    if (skinAnyBusy.value) return
    opts.openDl('skins') // 进度条与 flash 都在「可下载形象」段内，收起时用户看不到下载反馈
    if (sharedSkinItems.value.some((it) => !it.installed)) {
      const cancelled = await doDownloadSharedSkins()
      if (cancelled) return
    }
    if (skinPackItems.value.some((it) => !it.installed)) await doDownloadSkinPacks()
  }

  return {
    skinPackThumb, skinPackThumbDataUrl, skinPackList, skinPackBusy, skinPackFlash, skinPackInstalled,
    skinPackItems, skinPackInstalledCount, skinPackRemainBytes, skinPackLabel, refreshSkinPacks,
    doDownloadSkinPacks, doSkinPackCell,
    sharedSkinList, sharedSkinBusy, sharedSkinFlash, sharedSkinInstalled, sharedSkinItems,
    sharedSkinInstalledCount, sharedSkinRemainBytes, sharedSkinNames, refreshSharedSkins,
    doDownloadSharedSkins, doSharedSkinCell,
    remoteSkinCount, remoteSkinInstalledCount, skinRemainCount, skinRemainBytes, skinAnyBusy,
    doDownloadAllSkins,
  }
}
