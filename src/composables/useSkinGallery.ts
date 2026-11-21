/*
 * 设置页「自定义挂件形象」画廊的全部状态与动作。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域内聚度很高 —— 画廊快照、缩略图懒补、导入裁剪、使用 / 随机 / 排序 / 删除 / 参与随机，
 * 外部触点只有四个：宿主服务、cfg 的 skin 与 randomIncludeBuiltin、patchCfg 落盘、以及
 * 「资产页下载态」的重拉信号 bumpAssetRev。
 *
 * 外部触点全部注入：域内不反向引用 App.vue，常量（BUILTIN_SKINS / DEFAULT_SKIN）由父级传入
 * —— 它们在 scripts/check-shared.mjs 里是从 App.vue 抠取比对的，必须留在原处。
 */
import { computed, reactive, ref } from 'vue'
import type { SkinGallery, SkinMeta } from '../types/services'
import { useFlash, type Flash } from './useFlash'

export function useSkinGallery(opts: {
  services: () => any
  cfg: any
  patchCfg: (p: Record<string, any>) => unknown
  bumpAssetRev: () => void
  sharedSkinThumbDataUrl: (id: string) => Promise<string> | string
  builtinSkins: string[]
  defaultSkin: string
}) {
  const cfg = opts.cfg
  const patchCfg = opts.patchCfg
  const svc = opts.services

  // —— 自定义挂件形象画廊（多张图片，复制进本地数据目录） ——
  const skinGallery = ref<SkinGallery>({ current: '', items: [] })
  // 当前正在使用的那张的元信息（画廊为空时 null）
  const skinMeta = computed<SkinMeta | null>(() => {
    const g = skinGallery.value
    return g.items.filter((it) => it.id === g.current)[0] || null
  })
  // 当前选中的那些（「置顶 / 删除 / 参与随机」三个卡头动作的作用对象）。
  // 与 skinGallery.current（正在使用的那张）是两回事：选中只是「接下来要操作它们」，
  // 单击缩略图 = 切换选中，双击 = 切换使用 —— 这样动作不必每张图各挂一套按钮。
  const skinPicked = ref<string[]>([])
  // 选中项被删掉 / 列表刷新后可能已不存在，用它安全回退（返回值即「仍存在的选中项」，交给宿主时不会带脏 id）
  const pickedSkinned = computed(() => {
    const ids = skinPicked.value
    return skinGallery.value.items.filter(it => ids.indexOf(it.id) >= 0)
  })
  const skinFlash: Flash = useFlash()
  // 缩略图加载失败的格子（键是 item.id）：宿主把缩略图读成 data URL 给出后，浏览器端仍可能解码失败
  // （落盘文件被外部删掉、data URL 被截断、动图格式浏览器不认）。不记这一笔的话，img 加载失败就是一块空白格 ——
  // 用户看到「这张没有预览」却不知道其实坏在读取环节，这正是一堆格子显示「无预览」的观感来源
  const thumbBroken = reactive<Record<string, boolean>>({})
  // 「导入的形象」卡片底部操作说明的展开态：默认收起，把「当前使用 + 随机规则」压成一行，
  // 免得 30+ 格的画廊下面再堆三行说明
  const skinHintOpen = ref(false)
  // 批量随机设置（卡片内「随机设置」下拉的各项动作）：组件只转发，落到 doBatchSkinRandom
  function doBatchRandom(mode: 'all' | 'none' | 'keepCurrent') {
    doBatchSkinRandom(mode)
  }
  // 裁剪弹层：非空时显示（选图片 → 裁剪 → 确认后才落盘）
  const skinCrop = ref<{ dataUrl: string; name: string } | null>(null)
  // 导入进行中（防连点重入）：doImportSkin 里有一次 `await makeThumb`，期间再点会并发跑第二遍
  // —— 弹两个裁剪窗、或两张图同时写（后写的顶掉先写的）。进入置真、finally 复位，按钮据此禁用
  const skinImportBusy = ref(false)
  function refreshSkin() {
    const g = svc().listSkins?.()
    skinGallery.value = g && Array.isArray(g.items) ? g : { current: '', items: [] }
    // 重新拉过一轮列表，之前那批「坏图」标记要清掉 —— 否则补上缩略图 / 重新导入同 id 后仍显示坏图提示
    for (const k of Object.keys(thumbBroken)) delete thumbBroken[k]
    backfillMissingThumbs()
  }
  // 懒补缩略图（老数据升级用）：v1.9.x 早先版本下载共享角色时没落缩略图，listSkins 只能回落读原图
  // （0.9~2.7MB 一张，8MB 回落预算撑不过 4 张），后面的项全显示「无预览」。
  // 设置页手上有打包好的 resources/thumbs/<id>.webp，哪张缺就补哪张 —— 补完再刷新一次列表，
  // 让回落那几张换成几 KB 的缩略图。只跑一轮（补完 refreshSkin 再进来时列表里已都有 thumb，直接返回）。
  // 不打 flash / 不报错：这是后台自愈动作，读不到资源就算了（回落原图仍能显示），不该打扰用户。
  const backfillingThumbs = ref(false)
  function backfillMissingThumbs() {
    const missing = skinGallery.value.items.filter(it => !it.thumb && it.builtin === true)
    if (!missing.length || backfillingThumbs.value) return
    backfillingThumbs.value = true
    Promise.all(missing.map(async (it) => {
      const url = await opts.sharedSkinThumbDataUrl(it.id)
      if (url) svc().setSkinThumb?.(it.id, url)
    })).then(() => {
      backfillingThumbs.value = false
      const g = svc().listSkins?.()
      if (g && Array.isArray(g.items)) skinGallery.value = g
    })
  }
  // 缩略图（等比缩到 128px 内、PNG data URL）：画廊网格要同时显示多张，直接读原图（动图可能好几 MB）
  // 既慢又占内存；宿主 preload 跑在渲染进程，没有 canvas / nativeImage 可用，只能在这里生成后传过去。
  // 生成失败（图片损坏等）回空串，宿主侧会回落到原图或由网格显示占位
  function makeThumb(dataUrl: string): Promise<string> {
    return new Promise((resolve) => {
      const img = new Image()
      img.onload = () => {
        try {
          const iw = img.naturalWidth || img.width || 1
          const ih = img.naturalHeight || img.height || 1
          const scale = Math.min(1, 128 / Math.max(iw, ih))
          const cv = document.createElement('canvas')
          cv.width = Math.max(1, Math.round(iw * scale))
          cv.height = Math.max(1, Math.round(ih * scale))
          const ctx = cv.getContext('2d')
          if (!ctx) return resolve('')
          ctx.drawImage(img, 0, 0, cv.width, cv.height)
          resolve(cv.toDataURL('image/png'))
        } catch (err) {
          resolve('')
        }
      }
      img.onerror = () => resolve('')
      img.src = dataUrl
    })
  }
  // 导入先取文件（宿主只读成 data URL，不落盘）→ 弹裁剪窗 → 确认后才写盘。
  // 导入后自动切到「自定义」：导了图却还在用内置形象会很困惑
  async function doImportSkin() {
    if (skinImportBusy.value) return
    skinImportBusy.value = true
    skinFlash.msg = ''
    skinFlash.err = false
    try {
      const r = svc().pickImageFile?.()
      if (!r) throw new Error('宿主 API 不可用')
      if (r.canceled) return
      if (!r.ok || !r.dataUrl) throw new Error(r.error || '未知错误')
      // 动图（gif/apng）走直接复制，不裁剪：canvas 只取首帧会丢掉动画
      if (r.ext === 'gif' || r.ext === 'apng') {
        const thumb = await makeThumb(r.dataUrl)
        const ir = svc().importSkinFromPath?.(r.ticket || '', r.name || '', thumb)
        if (!ir) throw new Error('宿主 API 不可用')
        if (!ir.ok) throw new Error(ir.error || '未知错误')
        skinFlash.msg = `已导入形象「${ir.name || r.name || ''}」（动图不裁剪，保留动画）`
        refreshSkin()
        cfg.skin = 'custom'
        return patchCfg({ skin: cfg.skin })
      }
      skinCrop.value = { dataUrl: r.dataUrl, name: r.name || '' }
    } catch (err: any) {
      skinFlash.err = true
      skinFlash.msg = '导入失败：' + String(err?.message || err)
    } finally {
      skinImportBusy.value = false
    }
  }
  async function onSkinCropConfirm(p: { dataUrl: string; name: string }) {
    skinCrop.value = null
    skinFlash.msg = ''
    skinFlash.err = false
    try {
      const thumb = await makeThumb(p.dataUrl)
      const r = svc().importSkinFromData?.(p.name, p.dataUrl, thumb)
      if (!r) {
        skinFlash.err = true
        skinFlash.msg = '宿主 API 不可用'
        return
      }
      if (!r.ok) {
        skinFlash.err = true
        skinFlash.msg = '导入失败：' + (r.error || '未知错误')
        return
      }
      skinFlash.msg = `已导入形象「${r.name || p.name}」`
      refreshSkin()
      cfg.skin = 'custom'
      patchCfg({ skin: cfg.skin })
    } catch (err: any) {
      skinFlash.err = true
      skinFlash.msg = '导入失败：' + String(err?.message || err)
    }
  }
  // 随机换一张形象。抽签池 = 画廊里所有「未取消参与随机」的项（含用户自己导入的），
  // 再加上随包内置那张 —— 但内置是否参与由「内置形象也参与随机」开关决定（默认参与）。
  // 抽签用全集：内置 id（仅在开关打开时）去重后合并画廊里参与随机的项
  const allSkinChoices = computed(() => {
    const out: string[] = []
    if (cfg.randomIncludeBuiltin !== false) {
      for (const s of opts.builtinSkins) if (out.indexOf(s) < 0) out.push(s)
    }
    for (const it of skinGallery.value.items) {
      if (it.random !== false && out.indexOf(it.id) < 0) out.push(it.id)
    }
    return out
  })
  function doRandomSkin() {
    const pool = allSkinChoices.value.filter(s => s !== cfg.skin)
    if (!pool.length) {
      // 池子只剩当前这张：要么总共只有一张，要么其它张都退出了随机池 —— 明确说明而非静默不动。
      // 文案与整理面板里「全部参与随机」对齐，让用户知道去哪加回来。
      const galleryCount = skinGallery.value.items.length
      skinFlash.msg = allSkinChoices.value.length <= 1
        ? (cfg.randomIncludeBuiltin === false
          ? '随机池是空的：内置形象没参与、画廊里也没有参与随机的项，用「整理 → 全部参与随机」加回来'
          : '只有一张形象可随机，先多下载或导入几张')
        : `其它 ${galleryCount - 1} 张都未参与随机，用「整理 → 全部参与随机」加回来`
      skinFlash.err = true
      return
    }
    skinFlash.msg = ''
    skinFlash.err = false
    const pick = pool[Math.floor(Math.random() * pool.length)]
    // 顺序要紧：先让宿主把 current 切到 pick，成功后再写配置。
    // 反过来（先写 cfg.skin 再切）一旦 setSkinCurrent 失败，配置说用 A、宿主 current 还是 B，
    // 挂件仍显示 B、刷新后选择器又被拉回旧值 —— 这正是「随机了挂件不换 / 又变回内置」的根因。
    if (skinGallery.value.items.some(it => it.id === pick)) {
      const r = svc().setSkinCurrent?.(pick)
      if (!r || !r.ok) {
        skinFlash.err = true
        skinFlash.msg = '随机失败：' + ((r && r.error) || '无法切换形象')
        return
      }
      refreshSkin()
      cfg.skin = 'custom'
      patchCfg({ skin: cfg.skin })
    } else {
      // 抽到内置：直接把配置切到那个内置 id（无需动宿主 current）
      cfg.skin = pick
      patchCfg({ skin: pick })
    }
    const label = pick === 'custom' ? '自定义' : (
      skinGallery.value.items.filter(it => it.id === pick)[0]?.name || pick
    )
    skinFlash.msg = '已随机到「' + label + '」'
  }
  // 开关：内置（随包）形象是否也算进随机池。只影响后续抽签，不动当前这张。
  function onToggleIncludeBuiltin(on: boolean) {
    cfg.randomIncludeBuiltin = on
    patchCfg({ randomIncludeBuiltin: on })
  }

  // 换用画廊里的某一张（顺带把「形象」切到自定义，否则点了没反应）
  function doUseSkin(id: string) {
    skinFlash.msg = ''
    skinFlash.err = false
    try {
      const r = svc().setSkinCurrent?.(id)
      if (!r || !r.ok) {
        skinFlash.err = true
        skinFlash.msg = '切换失败：' + ((r && r.error) || '未知错误')
        return
      }
      refreshSkin()
      if (cfg.skin !== 'custom') {
        cfg.skin = 'custom'
        patchCfg({ skin: cfg.skin })
      }
    } catch (err: any) {
      skinFlash.err = true
      skinFlash.msg = '切换失败：' + String(err?.message || err)
    }
  }
  // 点缩略图 = 切换选中（卡头「整理」面板里「选中的 N 张」那一段作用于这批），再点一次取消选中。
  // 与「切换使用」分开：切换改走双击（见 doUseSkinPick），这样每张图不必再挂按钮。
  // 多选：图片够多时「删掉这几张旧图」要比一张张点快得多，所以选中态是个集合而非单个。
  function pickSkin(id: string) {
    const i = skinPicked.value.indexOf(id)
    if (i >= 0) skinPicked.value.splice(i, 1)
    else skinPicked.value.push(id)
    // 选中反馈：整理面板的批量动作反馈也写同一个 skinFlash（由「资源」页画廊与「外观」页渲染），
    // 这里补一句选中提示。只在选中（而非反选）时说一句 —— 取消是用户主动反悔，不必再确认一遍
    if (i < 0) {
      skinFlash.err = false
      skinFlash.msg = `已选中 ${skinPicked.value.length} 张：再到卡头「整理」里统一使用 / 排序 / 删除 / 参与随机`
    }
  }
  // 双击缩略图 = 切换使用（原来单击干的事）
  function doUseSkinPick(id: string) {
    skinPicked.value = [id]
    doUseSkin(id)
  }
  // 整理面板「使用选中的」：单击选中后承接「切换使用」，不必再双击。
  // 双选时取最后点中的那张（skinPicked 是数组，取末位即最近一次选择，符合「刚点的那张」直觉）
  function doUsePicked() {
    const picked = pickedSkinned.value
    if (!picked.length) { skinFlash.err = true; skinFlash.msg = '先点一下缩略图选中它，再切换使用'; return }
    doUseSkinPick(picked[picked.length - 1].id)
  }
  // 卡头「移到最前 / 移到最后」：把选中的这几张按画廊顺序整体搬到一端。
  // 置底的落点写 items.length 而不是 length-1：doMoveSkins 内部是「先剔除再插到第 want 个」，
  // 剔除后列表短了一截，传入原先的总长度会被它夹到 rest.length（即真正的末尾）。
  function doPinPicked() {
    const picked = pickedSkinned.value
    if (!picked.length) { skinFlash.err = true; skinFlash.msg = '先点几张缩略图选中它们，再置顶'; return }
    doMoveSkins(picked.map(it => it.id), 0, 'top')
  }
  function doBottomPicked() {
    const picked = pickedSkinned.value
    if (!picked.length) { skinFlash.err = true; skinFlash.msg = '先点几张缩略图选中它们，再置底'; return }
    doMoveSkins(picked.map(it => it.id), skinGallery.value.items.length, 'bottom')
  }
  // 卡头「删除」：一次删掉选中的这几张，删完清空选中
  function doRemovePicked() {
    const picked = pickedSkinned.value
    if (!picked.length) { skinFlash.err = true; skinFlash.msg = '先点几张缩略图选中它们，再删除'; return }
    doRemoveSkins(picked.map(it => it.id))
    skinPicked.value = []
  }
  // 参与随机点名的「应用」：把选中的这几张一次性设为参与 / 不参与
  // （与「整理」下拉里「全部」那段的批量动作同源，都走 setSkinRandomBatch 一次写盘）
  function applyPickedRandom(on: boolean) {
    const picked = pickedSkinned.value
    if (!picked.length) { skinFlash.err = true; skinFlash.msg = '先点几张缩略图选中它们，再点这里'; return }
    const map: Record<string, boolean> = {}
    for (const it of picked) map[it.id] = on
    try {
      const r = svc().setSkinRandomBatch?.(map)
      if (!r || !r.ok) {
        skinFlash.err = true
        skinFlash.msg = '应用失败：' + ((r && r.error) || '未知错误')
        return
      }
      refreshSkin()
      skinFlash.err = false
      skinFlash.msg = `已把 ${picked.length} 张设为${on ? '参与' : '不参与'}随机`
        + `（现共 ${skinGallery.value.items.filter(it => it.random !== false).length}/${skinGallery.value.items.length} 张参与）`
    } catch (err: any) {
      skinFlash.err = true
      skinFlash.msg = '应用失败：' + String(err?.message || err)
    }
  }
  // 调整画廊顺序（可批量）：把 ids 里的项按原相对顺序整体搬到 index 落点，不影响正在使用的那张。
  // 调用方：置顶（index=0）/ 置底（index=items.length）/ 拖拽（落点下标，组件内算好），
  // 见 doPinPicked / doBottomPicked。
  // 关键：**本地先重排（乐观更新），不调 refreshSkin()**。
  // 每动一次就整屏重建列表的话，会闪一下、悬停态丢失，鼠标停的位置还可能换成另一张，根本没法连点。
  // 这里只把 items 数组重新排一次 —— Vue 以 it.id 为 key 复用 DOM，只有顺序变化被 patch。
  // 宿主成功即完事；失败才回滚 + 重新拉列表兜底。
  // （宿主 moveSkin 还支持 'up' / 'down' 上下挪一格，但前端已改用拖拽排序，不再产生这两个值）
  //
  // label 只影响提示文案：同一个「没变化」的结果，置顶说「已经在最前一张」、置底说「已经在最后一张」，
  // 不传就退化成中性说法（拖拽落点用）。
  function doMoveSkins(ids: string[], index: number, label?: 'top' | 'bottom') {
    skinFlash.msg = ''
    skinFlash.err = false
    const before = skinGallery.value.items
    const set: Record<string, boolean> = {}
    // 允许传进「已被删掉 / 不在列表里」的 id，这里顺手滤掉，省得宿主为一个脏 id 整批失败
    for (const id of ids) if (before.some(it => it.id === id)) set[id] = true
    const movingCount = Object.keys(set).length
    if (!movingCount) return
    // 先筛出要搬的那批（保持画廊顺序），再把剩下的与它们拼接 —— 单张置顶 / 批量置顶共用这一段
    const moving = before.filter(it => set[it.id])
    const rest = before.filter(it => !set[it.id])
    const want = Math.max(0, Math.min(Number(index) || 0, rest.length))
    if (moving.length === before.length) {
      skinFlash.msg = '选中的就是全部，无需调整'
      return
    }
    const next = rest.slice(0, want).concat(moving, rest.slice(want))
    // 顺序没变就别白写盘（如单张已在该位置）
    if (next.every((it, i) => it.id === before[i].id)) {
      skinFlash.msg = movingCount > 1 ? '顺序已是这样，无需调整'
        : label === 'top' ? '已经在最前一张'
        : label === 'bottom' ? '已经在最后一张'
        : '位置没有变化'
      return
    }
    // 乐观更新：先动本地数组，用户立刻看到新顺序
    skinGallery.value = { ...skinGallery.value, items: next }
    try {
      const r = svc().moveSkins?.(moving.map(it => it.id), want)
      if (!r || !r.ok) {
        skinFlash.err = true
        skinFlash.msg = '调整顺序失败：' + ((r && r.error) || '未知错误')
        refreshSkin()  // 回滚成宿主真值
        return
      }
      // 宿主把落点夹回合法范围后可能与本地算的不同（并发改动），以宿主返回的 index 为准校一次
      if (typeof r.index === 'number' && r.index !== want) refreshSkin()
      const name = moving[0]?.name || '形象'
      if (movingCount === 1) {
        skinFlash.msg = label === 'bottom' ? `已把「${name}」移到最后` : `已置顶「${name}」`
      } else {
        skinFlash.msg = label === 'bottom' ? `已把 ${movingCount} 张移到最后` : `已把 ${movingCount} 张移到最前`
      }
    } catch (err: any) {
      skinFlash.err = true
      skinFlash.msg = '调整顺序失败：' + String(err?.message || err)
      refreshSkin()
    }
  }
  // 批量改「参与随机」：mode = all（全启用）/ none（全停用）/ keepCurrent（只留当前使用那张）。
  // 走宿主的 setSkinRandomBatch —— 整张清单只读改写盘一次；逐张改会做 N 次全量读改写盘
  // （37 张 = 37 次），这里不再那么干。
  function doBatchSkinRandom(mode: 'all' | 'none' | 'keepCurrent') {
    skinFlash.msg = ''
    skinFlash.err = false
    const items = skinGallery.value.items
    if (!items.length) return
    const map: Record<string, boolean> = {}
    for (const it of items) {
      if (mode === 'all') map[it.id] = true
      else if (mode === 'none') map[it.id] = false
      else map[it.id] = it.id === skinGallery.value.current
    }
    try {
      const r = svc().setSkinRandomBatch?.(map)
      if (!r || !r.ok) {
        skinFlash.err = true
        skinFlash.msg = '批量设置失败：' + ((r && r.error) || '未知错误')
        return
      }
      refreshSkin()
      skinFlash.msg = mode === 'all' ? '已全部设为参与随机'
        : mode === 'none' ? '已全部取消随机' : '已只保留当前使用那张参与随机'
    } catch (err: any) {
      skinFlash.err = true
      skinFlash.msg = '批量设置失败：' + String(err?.message || err)
    }
  }
  // 一次删掉多张（卡头「删除」作用于选中的那批）：走宿主 removeSkins —— 一趟读改写盘删完，
  // 逐张调 removeSkin 会做 N 次全量读改写盘，删 10 张就是 10 趟。
  function doRemoveSkins(ids: string[]) {
    skinFlash.msg = ''
    skinFlash.err = false
    try {
      const r = svc().removeSkins?.(ids)
      if (!r || !r.ok) {
        skinFlash.err = true
        skinFlash.msg = '删除失败：' + ((r && r.error) || '未知错误')
        return
      }
      skinFlash.msg = `已删除 ${r.removed ?? ids.length} 张形象`
      refreshSkin()
      noteSkinRemoved()
    } catch (err: any) {
      skinFlash.err = true
      skinFlash.msg = '删除失败：' + String(err?.message || err)
    }
  }
  function doRemoveSkin(id: string) {
    skinFlash.msg = ''
    skinFlash.err = false
    try {
      const r = svc().removeSkin?.(id)
      if (!r || !r.ok) {
        skinFlash.err = true
        skinFlash.msg = '删除失败：' + ((r && r.error) || '未知错误')
        return
      }
      skinFlash.msg = '已删除该形象'
      refreshSkin()
      noteSkinRemoved()
    } catch (err: any) {
      skinFlash.err = true
      skinFlash.msg = '删除失败：' + String(err?.message || err)
    }
  }
  // 删完形象后回正配置：早先只在「画廊被删空」时回退默认，删掉的恰好是正在用的那张、
  // 但还剩别的图时，宿主会把 current 悄悄换成剩余第一张 —— 挂件跟着换图，用户却不知道
  // 自己「换了形象」。这里把配置与宿主 current 对齐，并在被换掉时明说换成了哪张。
  function noteSkinRemoved() {
    // 删掉的若是共享角色 / 内置形象，资产页的下载卡片要跟着回正（唤醒重拉「已下载」态）
    opts.bumpAssetRev()
    const g = skinGallery.value
    if (cfg.skin === 'custom') {
      if (!g.items.length) {
        cfg.skin = opts.defaultSkin
        patchCfg({ skin: cfg.skin })
        skinFlash.msg += '；画廊已空，已改用默认形象'
      } else if (g.current) {
        // 宿主删掉 current 时已把当前位交给剩余第一张（顺序可能变），这里取回来告知用户换成哪张了。
        // cfg.skin 保持 custom 是对的：custom 的语义就是「用宿主 current 那张」，回填反而会改掉这一层
        skinFlash.msg += `；现在使用「${g.current}」`
      }
      return
    }
    // 选的是内置 / 共享角色：它被删掉时配置仍指着它，挂件会退回默认而界面上没有任何提示
    if (g.items.some((it) => it.id === cfg.skin)) return
    cfg.skin = opts.defaultSkin
    patchCfg({ skin: cfg.skin })
    skinFlash.msg += '；画廊里已没有它了，已改用默认形象'
  }

  return {
    skinGallery, skinMeta, skinPicked, pickedSkinned, skinFlash, thumbBroken, skinHintOpen,
    skinCrop, skinImportBusy, refreshSkin, doBatchRandom, doImportSkin, onSkinCropConfirm,
    doRandomSkin, onToggleIncludeBuiltin, doUseSkin, pickSkin, doUseSkinPick, doUsePicked,
    doPinPicked, doBottomPicked, doRemovePicked, applyPickedRandom, doMoveSkins, doRemoveSkins,
    doRemoveSkin, makeThumb,
  }
}
