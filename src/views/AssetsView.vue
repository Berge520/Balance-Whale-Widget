<script lang="ts" setup>
// ============================================================================
// 资源页：素材集中管理（概览 / 形象 / 气泡图 / 音效 / 预览/导出素材包）。
// 「形象」「音效」两张卡各自统管多个来源 —— 产物都落进同一处（skins 画廊 / sounds 六槽位），
// 故都合并成「上段我的 X + 下段可下载 X」两段，用户不必再猜「我那张 / 那段在哪张卡里」。
// 合并前的对照：形象 = 导入的形象 + 内置资源(形象部分) + 共享形象（三卡）；
// 音效 = 导入的音效(六槽位) + 共享音效库(45 段素材池)（两卡）—— 现各并成一张。
// 与「挂件外观」分工：那边只选「用哪个」，这里管「导了什么、占多大、要不要删、换机器怎么带走」。
// 抽出约定：素材状态（skinGallery / soundsMeta / bubbleItems 等）由父级持有并 props 下传，
// 本组件只做展示与交互，改动一律 emit('patch', {...}) 或语义化事件上抛，
// 不直接改写 cfg / 不直接落盘（导入形象、导入音效的两个裁剪弹层归父级所有）。
// ============================================================================
import { computed, onMounted, ref, watch, nextTick } from 'vue'
import type { Flash } from '../composables/useFlash'
import { useSkinDownloads } from '../composables/useSkinDownloads'
import { useSkinOrganizeMenu } from '../composables/useSkinOrganizeMenu'
import { useAssetsPack } from '../composables/useAssetsPack'
import { useSharedSounds } from '../composables/useSharedSounds'
import { useAssetsFolds } from '../composables/useAssetsFolds'
import { useAssetsStats } from '../composables/useAssetsStats'
import { useDownloadProgress } from '../composables/useDownloadProgress'
import { useSkinDragSort } from '../composables/useSkinDragSort'
import { useSkinPackHints } from '../composables/useSkinPackHints'
import { useAssetsDataDirs } from '../composables/useAssetsDataDirs'
import { useSkinActions } from '../composables/useSkinActions'
import { useDeleteConfirm } from '../composables/useDeleteConfirm'
import { assetSize, sharedSkinThumb } from '../utils/format'
// 背景 / 片头媒体卡（整卡下沉）：列表、导入、删除、预览、设为背景 / 片头都在里面。
// 同步加载：它与本页同属「资源」Tab，异步拆 chunk 反而多一次往返，且展开常被搜索直接命中。
import MediaCard from './MediaCard.vue'
// 概览 / 形象 / 气泡图 / 音效四张卡各自整卡下沉（比照 MediaCard）：
// 本页只剩分区标题、显隐 / 置顶 / 折叠态的接线与各卡之间的状态中转。
import AssetsOverviewCard from './AssetsOverviewCard.vue'
import AssetsSkinsCard from './AssetsSkinsCard.vue'
import AssetsBubblesCard from './AssetsBubblesCard.vue'
import AssetsSoundsCard from './AssetsSoundsCard.vue'
import type {
  BubbleMeta, SkinGallery, SkinMeta,
  SoundMeta, SoundRole, WhaleServices,
} from '../types/services'

// 统一的消息态（Flash）：定义收口在 composables/useFlash.ts，各卡不再各持一份。

const props = defineProps<{
  cfg: any
  // 卡片显隐判定：与父级同源（搜索态按 searchHits 命中，否则看 activeTab），
  // 本组件含 4 张可独立命中的卡，故逐段调用而不能整体包一层 v-if
  cardOn: (tab: string, key: string) => boolean
  searchActive: boolean
  services: Partial<WhaleServices>
  // —— 父级持有的素材状态 ——
  skinGallery: SkinGallery
  skinMeta: SkinMeta | null
  skinPicked: string[]
  pickedSkinned: SkinMeta[]
  // 形象消息槽：与「挂件外观」页共用父级同一份。整理面板里的批量动作（参与随机 / 置顶 /
  // 删除等）由父级改它，本卡负责在「资源」页把它渲染出来 —— 若自持本地 reactive，
  // 父级写的消息就落不到这里，用户点「参与随机」看不到任何反馈（「点了没反应」）
  skinFlash: Flash
  thumbBroken: Record<string, boolean>
  skinHintOpen: boolean
  soundsMeta: Record<SoundRole, SoundMeta[]>
  soundData: Record<SoundRole, string[]>
  soundFlash: Flash
  bubbleItems: BubbleMeta[]
  bubbleFlash: Flash
  hasAssets: boolean
  skinUnused: boolean
  soundUnused: boolean
  // —— 父级的忙碌态（与 assets 卡片联动） ——
  assetsBusy: boolean
  // 「形象导入进行中」由父级持有（doImportSkin 里有 await，期间连点会并发跑第二遍），
  // 这里只读来做按钮禁用；两处「导入」入口都在本组件模板里，故必须传下来
  skinImportBusy: boolean
  // 「展开形象卡」指令：新手引导的「去挑形象」会把它 +1。折叠态是本组件私有（galleryFolds），
  // 父级改不了，故用自增计数器当一次性指令（父级只写、这里 watch 后展开）
  browseSkinsTick: number
  // 「外部改了素材」信号：父级清空某个音效槽位后自增，本组件据此重拉共享库 / 下载清单
  assetRev?: number
  // 读打包缩略图转 data URL（下共享角色时一并落盘）：LookView 域的 backfillMissingThumbs 也用，父级唯一来源
  sharedSkinThumbDataUrl: (id: string) => Promise<string>
  // —— 父级常量（值来自父级，避免容器双写） ——
  builtinSkins: string[]
  legacyBuiltinSkins: string[]
  // 共享角色的 id + 展示名（清单里没 name，靠这份常量把 id 翻成中文名）
  sharedSkinPackSkins: Array<{ id: string; name: string }>
  // 每个实播槽位被哪些「共享库段」勾着（父级按 meta 的 roles 派生）。
  // 池段自身的 roles 不随实播槽位下发，缺了它就会把「池里还有段在用」当成闲置
  soundsSharedMeta?: Record<string, string[]>
  // 置顶卡 key 列表（来自父级 cfg.pinnedCards）：本组 4 张卡的置顶标记只能在这里挂 class ——
  // 它们的根节点在本组件模板里，父级 :class 透传只会落到外层容器，够不到单张卡。
  // 位置搬运由父级 syncPinned() 在 DOM 层统一做（在这 4 张卡仍是 .pin-scope 的祖先下）
  pinned: string[]
  // 清除数据 / 概览清空会从外部改动媒体库；父级自增此值让本卡重拉列表
  mediaRefreshTick: number
}>()

const emit = defineEmits<{
  (e: 'patch', patch: Record<string, unknown>): void
  // 素材相关的宿主操作（父级调 services 落盘后自行刷新）
  (e: 'import-skin'): void
  (e: 'use-skin', id: string): void
  (e: 'pick-skin', id: string): void
  (e: 'use-skin-pick', id: string): void
  (e: 'remove-skin', id: string): void
  (e: 'remove-skins', ids: string[]): void
  (e: 'use-picked'): void
  (e: 'pin-picked'): void
  (e: 'bottom-picked'): void
  (e: 'apply-picked-random', on: boolean): void
  (e: 'remove-picked'): void
  (e: 'batch-random', mode: 'all' | 'none' | 'keepCurrent'): void
  (e: 'move-skins', ids: string[], index: number, label?: string): void
  (e: 'random-skin'): void
  (e: 'thumb-error', key: string): void
  (e: 'preview-sound', role: SoundRole, idx: number): void
  // 试听共享库里的一段（本卡槽位内「选用…」面板用）：file 是落盘文件名，done 让面板复位高亮
  (e: 'preview-shared-sound', file: string, done: () => void): void
  (e: 'import-sound', role: SoundRole): void
  (e: 'remove-sound', role: SoundRole, file?: string): void
  (e: 'import-bubble'): void
  (e: 'remove-bubble', id: string): void
  (e: 'clear-unused'): void
  (e: 'clear-assets'): void
  // 背景/片头媒体导入或删除：父级据此重读当前自定义背景（宿主删除当前媒体时已回退配置）
  (e: 'media-changed'): void
  // 皮肤挑选态 / 操作说明折叠 / 内置音色试听：父级持有共享状态
  (e: 'clear-picked'): void
  (e: 'toggle-skin-hint'): void
  (e: 'stop-preview'): void
  (e: 'refresh-sounds'): void
  (e: 'refresh-skin'): void
  (e: 'refresh-bubbles'): void
  // 共享音效池段勾了哪些实播槽位（闲置判定用）：清单在本卡里，父级只拿去算 unusedSoundRoles
  (e: 'shared-sounds-meta', meta: Record<string, string[]>): void
}>()

// 卡片置顶标记：与父级 cardCls() 同口径（只负责竖条样式，位置由父级的 syncPinned 搬）
function pinCls(key: string) {
  return { 'card-pinned': props.pinned.includes(key) }
}

const services = computed(() => props.services)

// —— 下载会访问的第三方域名（事前告知，安全相关） ——
// 清单由宿主从 constants 的候选链现推（downloadHosts），页面只展示、不手写域名副本 ——
// 改候选链时文案自动跟着变。老宿主没有该 API 时保持空数组，卡片里的提示自然隐藏。
const dlHosts = ref<{ shared: string[]; skinPack: string[]; bgVideo: string[] }>({ shared: [], skinPack: [], bgVideo: [] })
function refreshDlHosts() {
  try {
    const h = services.value.downloadHosts?.()
    if (h) dlHosts.value = { shared: h.shared || [], skinPack: h.skinPack || [], bgVideo: h.bgVideo || [] }
  } catch (err) { /* 预期分支：老宿主无此 API，提示不显示即可，不影响下载 */ }
}
// 形象卡同时覆盖两批（共享角色 + 随包内置），按候选链顺序合并去重
const skinDlHosts = computed(() => {
  const out: string[] = []
  for (const h of [...dlHosts.value.shared, ...dlHosts.value.skinPack]) {
    if (h && out.indexOf(h) < 0) out.push(h)
  }
  return out
})
// 取消当前下载：全局单例操作（同一时刻只有一条下载在跑），进度盒会按宿主快照自行收尾
function cancelDownload() {
  try { services.value.cancelDownload?.() } catch (err) { /* 失败也不影响界面：快照仍是进行中 */ }
}

// —— 下载进度（宿主内存快照，轮询） ——
// 整段已沉到 composables/useDownloadProgress.ts（AssetsView 有行数棘轮）；
// 下载动作侧（useSkinDownloads / SharedSoundsPanel）只负责开始时调 dlTickStart。
const { dlProgress, dlPercent, dlAmountText, dlTickStart } = useDownloadProgress({
  getServices: () => props.services,
})

// 消息槽取值别名：props 是 reactive 对象，取出的引用与父级同一份 —— 本卡写它等于写父级持有的那份，
// 卡片底部的 soundFlash 才能实时显示（同理 skinFlash / bubbleFlash 在模板里直接以 props 名访问）。
// 音效相关的几个操作函数（applySharedRoles / 下载 / 删除 / 试听）都要写它，起个短名省得处处 props.
const soundFlash = props.soundFlash

// —— 通用小工具（fmtBytes 等与父级同源，已收进 utils/format.ts，此处直接引用） ——
// 六槽位常量（SOUND_ROLES / SOUND_ROLE_LABEL / ALERT_SOUND_ROLES / ALERT_SOUND_WHEN）
// 已归口 composables/useSoundRoleConsts.ts：需要它们的组件直接 import 同一份词表，不再双写。

// —— 音效（六槽位） ——
// 试听 / 导入 / 删除三个薄转发与「从共享库添加」面板已随「音效」卡下沉到
// views/AssetsSoundsCard.vue：子组件直接 emit 语义事件，父级不再保留同名中转函数。

// —— 素材总览 / 占用统计 ——
// 整段（段数 / 体积 / 未使用计数 / 时间文案 + 媒体库只读快照）已沉到
// composables/useAssetsStats.ts（AssetsView 有行数棘轮）；它依赖两张共享清单，
// 故构造点在 useSharedSounds 之后（见下），模板里的名字由那里解构接回。

// —— 折叠 / 目录 / 素材包 ——
// 五张卡的折叠态、搜索态覆盖、两张下载段的第二层折叠与「我的素材」分区判定
// 已沉到 composables/useAssetsFolds.ts（AssetsView 有行数棘轮）；
// 模板与 useSkinDownloads 都经下面解构取用。素材目录（dataDirs）仍在本文件。
const {
  assetsFold, galleryFolds, galleryOpen, toggleGallery, dlFolds, openDl, showSection,
} = useAssetsFolds({
  getSearchActive: () => props.searchActive,
  cardOn: (tab, key) => props.cardOn(tab, key),
  getPinned: () => props.pinned,
})
// 媒体卡的补拉职责已随子组件走：它自己 onMounted 拉一次、props.refreshTick 变化时重拉

// —— 素材目录（路径展示 / 打开目录 / 消息槽） ——
// 整段已沉到 composables/useAssetsDataDirs.ts（AssetsView 有行数棘轮）；
// assetsFlash 同时被「素材包」域复用，故一并解构接回。
const { assetsFlash, dataDirs, dataDirsOpen, toggleDataDirs, openDataDir } = useAssetsDataDirs({
  getServices: () => props.services,
})

// —— 背景 / 片头媒体库 ——
// 列表与全部交互（导入 / 删除 / 预览 / 设为背景·片头）已下沉到 views/MediaCard.vue；
// 这里只留一份只读快照的接线 —— 快照本身与「清除未使用」计数在 composables/useAssetsStats.ts，
// 由子组件 emit('items') 回填（构造点见 useSharedSounds 之后）。
// 概览卡的「清除全部素材」也会清媒体；本组件常挂载，清完由父级自增 mediaRefreshTick 触发重拉
function onClearAssetsClick() {
  emit('clear-assets')
}

// —— 素材包（导出 / 读取 / 导入 / 取消） ——
// 整段状态与动作已沉到 composables/useAssetsPack.ts（AssetsView 有行数棘轮）；
// 模板里的名字由下面解构接回，行为不变。
const {
  assetsPack, assetsPicks, assetsConfirm, assetsAnyItem,
  doExportAssets, doPickAssets, doApplyAssets, doCancelAssets,
  assetsSkinNames, assetsBubbleNames, assetsSoundNames, packLine,
} = useAssetsPack({
  getServices: () => props.services,
  flash: assetsFlash,
  isBusy: () => props.assetsBusy,
  onApplied: () => { emit('refresh-skin'); emit('refresh-bubbles'); emit('refresh-sounds') },
})
// 素材包三项勾选：状态在 useAssetsPack 里，勾选后顺手清掉「确认导入」态
// （改过选项还带着上一次的确认，会让用户点一下就直接覆盖音效槽位）
function toggleAssetsPick(key: 'skins' | 'bubbles' | 'sounds') {
  assetsPicks[key] = !assetsPicks[key]
  assetsConfirm.value = false
}

// —— 随机 / 选中 / 整理面板 ——
// 面板开合 / 定位 / 随机池口径 / 文档级关闭监听整段已沉到 composables/useSkinOrganizeMenu.ts
// （AssetsView 有行数棘轮）；模板里的名字由下面解构接回，行为不变。
const {
  rndMenu, rndPanelPos, closeRndMenu, toggleRndMenu,
  randomSkinPool, poolBuiltinNote, pickedVisible, randomChoices,
} = useSkinOrganizeMenu({
  getGallery: () => props.skinGallery,
  getCfg: () => props.cfg,
  getPicked: () => props.pickedSkinned,
})
// —— 随机 / 选中 / 删除动作 ——
// 薄转发与删除确认的悬停说明已沉到 composables/useSkinActions.ts（AssetsView 有行数棘轮）；
// 二次确认与画廊当前项仍由视图持有，经惰性回调注入。
const {
  doRandomSkin, doBatchRandom, doUseSkin, onSkinPicked, doUseSkinPick,
  doUsePicked, doPinPicked, doBottomPicked, applyPickedRandom, doRemovePicked,
  doRemoveSkin, removeSkinTitle,
} = useSkinActions({
  getGallery: () => props.skinGallery,
  emit: (e, ...args) => (emit as (e: string, ...a: any[]) => void)(e, ...args),
  confirmDelete: (key) => needDeleteConfirm(key),
  getConfirmKey: () => removeConfirmId.value,
})
function doImportSkin() {
  emit('import-skin')
}
function onThumbError(key: string) {
  emit('thumb-error', key)
}

// 拖拽排序：三态（draggingId / dragOverId / dragOverAfter）与落点换算
// 整段已沉到 composables/useSkinDragSort.ts（AssetsView 有行数棘轮）；
// 落点算完经 emit('move-skins') 交父级落盘，模板里的名字由下面解构接回。
const {
  draggingId, dragOverId, dragOverAfter,
  onSkinDragStart, onSkinDragOver, onSkinDragEnd, onSkinDrop,
} = useSkinDragSort({
  getGallery: () => props.skinGallery,
  move: (ids, index, label) => emit('move-skins', ids, index, label),
})

// —— 气泡图 ——
function doImportBubble() {
  emit('import-bubble')
}
function doRemoveBubble(id: string) {
  if (needDeleteConfirm('bubble:' + id)) return
  emit('remove-bubble', id)
}

// —— 内置资源 / 形象包（两批可下载形象的状态与动作见 composables/useSkinDownloads.ts） ——
// 下载源输入框的最大长度：与宿主 store.normSkinPackPrefix 的上限同值（超长一律被宿主丢弃）
const SKIN_PACK_PREFIX_MAX = 200
// 自定义下载源的开关态 / 切换已随「形象包提示」域沉到 composables/useSkinPackHints.ts
// （构造点在 useSkinDownloads 之后，见下）。
const {
  skinPackThumb, skinPackFlash, skinPackInstalled, skinPackItems, skinPackInstalledCount,
  skinPackLabel, refreshSkinPacks, doSkinPackCell,
  sharedSkinFlash, sharedSkinInstalled, sharedSkinItems, sharedSkinInstalledCount,
  sharedSkinNames, refreshSharedSkins, doSharedSkinCell,
  remoteSkinCount, remoteSkinInstalledCount, skinRemainCount, skinRemainBytes, skinAnyBusy,
  doDownloadAllSkins,
} = useSkinDownloads({
  cfg: props.cfg,
  services: () => services.value,
  sharedSkinPackSkins: () => props.sharedSkinPackSkins,
  sharedSkinThumbDataUrl: (id: string) => props.sharedSkinThumbDataUrl(id),
  dlTickStart,
  doUseSkin,
  refreshSkin: () => emit('refresh-skin'),
  openDl,
})
// 「正在用的形象缺失 / 自定义图丢了 / 能否补下载」三种提示
// 已沉到 composables/useSkinPackHints.ts（AssetsView 有行数棘轮）；
// 它依赖两批可下载清单，故构造点必须在 useSkinDownloads 之后。
const {
  skinPackSrcOn, toggleSkinPackSrc,
  skinInUseMissing, currentSkinLoadFailed, missingSkinDownloadable, currentSkinName, useDefaultSkin,
} = useSkinPackHints({
  getCfg: () => props.cfg,
  getGallery: () => props.skinGallery,
  getBuiltinSkins: () => props.builtinSkins,
  getSkinPackInstalled: () => skinPackInstalled.value,
  getSharedSkinInstalled: () => sharedSkinInstalled.value,
  onPatch: (patch) => emit('patch', patch),
  onUseSkin: (id) => emit('use-skin', id),
})
// 父级改了素材（如清空某个音效槽位后，池里那些段的勾选态也要跟着变）时由它自增下发，这里重拉一遍
watch(() => props.assetRev, () => { refreshSkinPacks(); refreshSharedSkins(); refreshSharedSounds() })
// sharedSkinThumbDataUrl（读打包缩略图转 data URL）留在父级：LookView 域的 backfillMissingThumbs
// 也要用它补老数据缺的缩略图，父级唯一来源，这里经 composable 转用。
// 新手引导「去挑形象」：父级把 browseSkinsTick +1，这里展开「形象」卡。
// 与 builtinFoldAutoOpened 同理 —— 折叠态是本组件私有，父级只能靠这种一次性指令驱动。
// 「可下载形象」段也一并展开：引导的落点是「挑一张形象」，「我的形象」为空时能挑的恰恰在下载段里。
watch(() => props.browseSkinsTick, () => { galleryFolds.skins = true; openDl('skins') })

// —— 音效卡内「可下载音效」段的状态 ——
// 合并后整张卡只有一个消息槽（卡片底部的 soundFlash，来自 props）。
// 段内状态（已下载 / 未下载分组、关键词筛选、行展开、试听中、忙碌位）已在 SharedSoundsPanel.vue；
// 清单、剩余量与试听通道已沉到 composables/useSharedSounds.ts（AssetsView 有行数棘轮）。
// 清单仍要供占用统计（assetTotalBytes）与槽位挂载反查使用，故由域返回后在此解构接回；
// 段里改了什么一律经 @refresh 回来重拉，本组件只负责「拉」。
const {
  sharedSoundList, sharedSoundItems, sharedSoundInstalledItems,
  sharedSoundRemainBytes, sharedSoundRemainCount,
  refreshSharedSounds, doPreviewSharedSound, stopSharedPreviewAudio,
} = useSharedSounds({
  getServices: () => props.services,
  flash: soundFlash,
  onMeta: (meta) => emit('shared-sounds-meta', meta),
  getVolume: () => Number(props.cfg.vol) || 0,
})

// —— 音效槽位与共享库挂载 ——
// 整段（槽位段 / 名字、候选面板、试听与 roles 落盘）已随「音效」卡下沉到
// views/AssetsSoundsCard.vue：它只服务那一张卡，留在父级只会让父级继续膨胀。
// 共享库清单本体仍在这里（占用统计与闲置判定要用），经 props 下发给子组件。

// —— 素材总览 / 占用统计 + 媒体库只读快照 ——
// 构造点必须晚于 useSkinDownloads（共享角色清单）与 useSharedSounds（共享音效清单）。
const {
  importedSoundCount, soundImportedCount, assetTotalBytes, assetAt, assetAtShort,
  unusedCount, hasAnyAssets, onMediaItems,
} = useAssetsStats({
  getCfg: () => props.cfg,
  getSkinGallery: () => props.skinGallery,
  getBubbleItems: () => props.bubbleItems,
  getSoundsMeta: () => props.soundsMeta,
  getSoundsSharedMeta: () => props.soundsSharedMeta,
  getSharedSoundItems: () => sharedSoundItems.value,
  getSharedSkinItems: () => sharedSkinItems.value,
  getHasAssets: () => props.hasAssets,
})
// 二次确认（删除防误触）已沉到 composables/useDeleteConfirm.ts（AssetsView 有行数棘轮）；
// 全组删除动作共用同一个 key，用前缀区分来源（'skin:<id>' / 'seg:<role>:<file>' 等）。
const { removeConfirmId, needDeleteConfirm } = useDeleteConfirm()

// —— 「形象」卡展示层 ——
// 已随整卡下沉到 views/AssetsSkinsCard.vue，父级不再需要它的展示函数。

// 一键下载 / 清单重拉 / 试听通道（含试听音频实例与卸载停播）
// 整段已沉到 composables/useSharedSounds.ts，模板与父级都经上面的解构取用。

// —— 下载进度（宿主内存快照，轮询） ——
// 整段已沉到 composables/useDownloadProgress.ts（见文件前段构造点）；
// 启动轮询仍由下面 onMounted 调 dlTickStart（保持「先重拉清单、再起轮询」的既有顺序）。

// —— 文档级监听：整理面板点外部关闭 ——
// 已随「整理面板」域搬进 composables/useSkinOrganizeMenu.ts（含 onMounted / onUnmounted 的注册与解绑）

onMounted(() => {
  refreshSkinPacks()
  refreshSharedSkins()
  refreshSharedSounds()
  refreshDlHosts()
  // 用 dlTickStart 而不是单次 dlTick：下载可能在别的页（如新手引导「去挑形象」）就开始了，
  // 只取一次快照的话进度会定格在打开设置页那一刻，看起来像卡住不动
  dlTickStart()
})
// 两张下载大清单（共享形象 / 共享音效）与内置资源卡默认收起，展开才去拉私有数据。
// 为什么不放 onMounted 一次拉完：这些卡是 v-if，本组件挂载时它们并不在 DOM 里，
// onMounted 拉回来的数据会因为没有可见消费方而一直被忽略；等用户点开时又不会再拉，
// 于是「共享形象 / 共享音效」永远显示 0 张（曾踩：展开后一片空，点「下载全部」也没反应）。
// 卡片展开时补拉一次。搜索态也会让 galleryOpen 变 true（见上），故依赖里仍含 searchActive ——
// 搜索命中的下载卡同样会在展开时补拉，不会出现「搜到了却渲染 0 张」。
watch(
  () => [galleryOpen('skins'), galleryOpen('sounds')],
  () => {
    nextTick(() => {
      refreshSkinPacks()
      refreshSharedSkins()
      refreshSharedSounds()
    })
  },
)
// 卸载清理已全部随各自域注册（下载轮询 / 试听停播 / 删除确认定时器），视图侧不再需要 onUnmounted。

defineExpose({ refreshSkinPacks, refreshSharedSkins, refreshSharedSounds })
</script>

<template>
  <div class="assets-scope">
    <!-- [资源] 素材集中管理，按「素材从哪来」分两区：
         · 我的素材 —— 导进来 / 下回来、落在本机、能删能用的那些（概览 · 气泡图）
         · 下载素材 —— 上游有、按需从 GitHub 拉的目录（形象 · 音效）
         「形象」「音效」两张卡都横跨两区（上段是本机的、下段是可下载的），按各自的主增量归到「下载素材」。
         分区标题只在两张以上卡片命中时显示（搜索命中单卡时分隔线纯属噪音）；
         这两张卡被置顶时也不显示（置顶卡紧贴「📌 置顶」那行，标题插在中间会割裂置顶块）。
         与「挂件外观」分工：那边只选「用哪个」，这里管「导了什么、占多大、要不要删、换机器怎么带走」。
         分区标题直接写在模板里：置顶只改 CSS order、不搬节点，普通卡保持模板顺序，
         置顶卡（负 order）自然排到标题之上，标题无需再按 DOM 位置校正。 -->
    <div v-if="showSection()" class="assets-section">我的素材</div>

    <!-- [资源] 资源概览：整卡下沉到 views/AssetsOverviewCard.vue（汇总 / 数据目录 / 素材包）。
         本层只负责显隐、置顶高亮与折叠态；素材包的勾选与确认态仍归父级 useAssetsPack -->
    <AssetsOverviewCard v-if="cardOn('assets', 'assetsOverview')"
                        :class="pinCls('assetsOverview')"
                        :open="galleryOpen('overview')"
                        :skin-count="skinGallery.items.length"
                        :bubble-count="bubbleItems.length"
                        :sound-count="importedSoundCount"
                        :total-bytes="assetTotalBytes"
                        :unused-count="unusedCount"
                        :has-any-assets="hasAnyAssets"
                        :data-dirs="dataDirs"
                        :data-dirs-open="dataDirsOpen"
                        :flash="assetsFlash"
                        :assets-fold-open="assetsFold.open"
                        :assets-busy="assetsBusy"
                        :has-assets="hasAssets"
                        :assets-pack="assetsPack"
                        :assets-picks="assetsPicks"
                        :assets-confirm="assetsConfirm"
                        :assets-any-item="assetsAnyItem"
                        :assets-skin-names="assetsSkinNames"
                        :assets-bubble-names="assetsBubbleNames"
                        :assets-sound-names="assetsSoundNames"
                        :pack-line="packLine"
                        @toggle="toggleGallery('overview')"
                        @clear-unused="emit('clear-unused')"
                        @clear-assets="onClearAssetsClick"
                        @toggle-data-dirs="toggleDataDirs"
                        @open-data-dir="openDataDir"
                        @toggle-assets-fold="assetsFold.open = !assetsFold.open"
                        @export-assets="doExportAssets"
                        @pick-assets="doPickAssets"
                        @apply-assets="doApplyAssets"
                        @cancel-assets="doCancelAssets"
                        @toggle-pick="toggleAssetsPick" />

    <!-- [资源] 背景与片头媒体：整卡下沉到 views/MediaCard.vue（列表 / 导入 / 删除 / 预览 / 设为背景·片头），
         本层只负责显隐、置顶高亮、折叠态与三条回传：patch 落盘、media-changed 刷新背景层、items 回填计数快照 -->
    <MediaCard v-if="cardOn('assets', 'assetsMedia')"
               :class="pinCls('assetsMedia')"
               :services="services"
               :cfg="cfg"
               :open="galleryOpen('media')"
               :refresh-tick="mediaRefreshTick"
               @toggle="toggleGallery('media')"
               @patch="emit('patch', $event)"
               @media-changed="emit('media-changed')"
               @items="onMediaItems" />

    <!-- [资源] 形象：本机所有可用的形象统一在一张卡里管。三个来源（用户导入 / 随包内置 / 上游共享）
         此前是三张彼此割裂的卡（「导入的形象」在「我的素材」、「内置资源与下载源」寄在音色卡里、
         「共享形象」在「下载素材」），但它们的产物其实是**同一处** —— 都落进 skins 画廊（内置 / 共享打
         builtin 标记，故不占「导入」的 20 张配额）。合并后：上段「我的形象」= 已落盘的（导入 + 已下载），
         下段「可下载形象」= 上游有、还没落盘的（随包 1 张 + 共享 36 张）。用户不必再猜「我那张在哪张卡里」 -->
    <!-- [资源] 形象：整卡（卡头整理面板 + 上段画廊 + 下段两批可下载 + 下载源）已下沉到
         views/AssetsSkinsCard.vue，比照 MediaCard 的做法：AssetsView 顶在体积棘轮上，
         而这张卡的模板就三百余行。卡片根节点的显隐 / 置顶 class 仍由这里挂上；
         折叠态仍归 useAssetsFolds（父级持有），收起时顺手清整理面板与选中态。 -->
    <AssetsSkinsCard
               v-if="cardOn('assets', 'assetsSkins')"
               :class="pinCls('assetsSkins')"
               :cfg="cfg"
               :open="galleryOpen('skins')"
               :skin-gallery="skinGallery"
               :skin-meta="skinMeta"
               :skin-flash="skinFlash"
               :thumb-broken="thumbBroken"
               :skin-picked="skinPicked"
               :skin-hint-open="skinHintOpen"
               :skin-unused="skinUnused"
               :skin-import-busy="skinImportBusy"
               :rnd-menu="rndMenu"
               :rnd-panel-pos="rndPanelPos"
               :picked-visible="pickedVisible"
               :random-choices="randomChoices"
               :random-skin-pool="randomSkinPool"
               :pool-builtin-note="poolBuiltinNote"
               :dragging-id="draggingId"
               :drag-over-id="dragOverId"
               :drag-over-after="dragOverAfter"
               :skin-pack-items="skinPackItems"
               :skin-pack-installed="skinPackInstalled"
               :shared-skin-items="sharedSkinItems"
               :shared-skin-installed="sharedSkinInstalled"
               :shared-skin-names="sharedSkinNames"
               :skin-pack-installed-count="skinPackInstalledCount"
               :shared-skin-installed-count="sharedSkinInstalledCount"
               :remote-skin-installed-count="remoteSkinInstalledCount"
               :remote-skin-count="remoteSkinCount"
               :skin-remain-count="skinRemainCount"
               :skin-remain-bytes="skinRemainBytes"
               :skin-any-busy="skinAnyBusy"
               :skin-pack-flash="skinPackFlash"
               :shared-skin-flash="sharedSkinFlash"
               :skin-in-use-missing="skinInUseMissing"
               :current-skin-load-failed="currentSkinLoadFailed"
               :missing-skin-downloadable="missingSkinDownloadable"
               :current-skin-name="currentSkinName"
               :skin-pack-src-on="skinPackSrcOn"
               :dl-hosts="skinDlHosts"
               :dl-open="dlFolds.skins"
               :dl-progress="dlProgress"
               :dl-percent="dlPercent ?? 0"
               :dl-amount-text="dlAmountText ?? ''"
               :asset-at="assetAt"
               :skin-pack-thumb="skinPackThumb"
               :shared-skin-thumb="sharedSkinThumb"
               :skin-pack-label="skinPackLabel"
               :remove-confirm-id="removeConfirmId ?? ''"
               :remove-skin-title="removeSkinTitle"
               :skin-pack-prefix-max="SKIN_PACK_PREFIX_MAX"
               @toggle="toggleGallery('skins'); rndMenu = ''; emit('clear-picked')"
               @patch="emit('patch', $event)"
               @random-skin="doRandomSkin()"
               @import-skin="doImportSkin()"
               @toggle-skin-hint="emit('toggle-skin-hint')"
               @thumb-error="onThumbError"
               @remove-skin="doRemoveSkin"
               @pick-skin="onSkinPicked"
               @use-skin="doUseSkinPick"
               @drag-start="onSkinDragStart"
               @drag-over="onSkinDragOver"
               @drop="onSkinDrop"
               @drag-end="onSkinDragEnd"
               @toggle-rnd="toggleRndMenu"
               @close-rnd="closeRndMenu"
               @use-picked="doUsePicked(); closeRndMenu()"
               @pin-picked="doPinPicked(); closeRndMenu()"
               @bottom-picked="doBottomPicked(); closeRndMenu()"
               @apply-picked-random="applyPickedRandom($event); closeRndMenu()"
               @remove-picked="doRemovePicked(); closeRndMenu()"
               @batch-random="doBatchRandom($event); closeRndMenu()"
               @download-all="doDownloadAllSkins()"
               @skin-pack-cell="doSkinPackCell"
               @shared-skin-cell="doSharedSkinCell"
               @toggle-skin-pack-src="toggleSkinPackSrc"
               @cancel-download="cancelDownload"
               @toggle-dl="dlFolds.skins = !dlFolds.skins"
               @use-default-skin="useDefaultSkin" />
    <!-- [资源] 导入的气泡图：整卡下沉到 views/AssetsBubblesCard.vue（画廊 / 导入格 / 删除）。
         本层只负责显隐、置顶高亮与折叠态；缩略图失败标记与删除二次确认仍归父级 -->
    <AssetsBubblesCard v-if="cardOn('assets', 'assetsBubbles')"
                       :class="pinCls('assetsBubbles')"
                       :open="galleryOpen('bubbles')"
                       :items="bubbleItems"
                       :thumb-broken="thumbBroken"
                       :remove-confirm-id="removeConfirmId ?? ''"
                       :flash="bubbleFlash"
                       :asset-size="assetSize"
                       :asset-at="assetAt"
                       @toggle="toggleGallery('bubbles')"
                       @import="doImportBubble()"
                       @remove="doRemoveBubble"
                       @thumb-error="onThumbError" />

    <!-- [资源] 音效：整卡下沉到 views/AssetsSoundsCard.vue（六槽位 + 可下载音效段）。
         本层只负责显隐、置顶高亮与两级折叠态；共享库清单仍在这里（占用统计与闲置判定要用），
         槽位与池段的挂载关系由子组件自己持有 -->
    <AssetsSoundsCard v-if="cardOn('assets', 'assetsSounds')"
                      :class="pinCls('assetsSounds')"
                      :cfg="cfg"
                      :open="galleryOpen('sounds')"
                      :sounds-meta="soundsMeta"
                      :flash="soundFlash"
                      :sound-unused="soundUnused"
                      :sound-imported-count="soundImportedCount"
                      :shared-sound-list="sharedSoundList"
                      :shared-sound-installed-items="sharedSoundInstalledItems"
                      :shared-sound-remain-count="sharedSoundRemainCount"
                      :shared-sound-remain-bytes="sharedSoundRemainBytes"
                      :services="services"
                      :need-delete-confirm="needDeleteConfirm"
                      :remove-confirm-id="removeConfirmId ?? ''"
                      :asset-size="assetSize"
                      :asset-at="assetAt"
                      :asset-at-short="assetAtShort"
                      :dl-open="dlFolds.sounds"
                      :dl-progress="dlProgress"
                      :dl-percent="dlPercent ?? 0"
                      :dl-amount-text="dlAmountText ?? ''"
                      :skin-pack-src="cfg.skinPackSrc || ''"
                      :skin-pack-prefix-max="SKIN_PACK_PREFIX_MAX"
                      :dl-hosts="dlHosts.shared"
                      :expand-downloads="() => openDl('sounds')"
                      :refresh-shared-sounds="refreshSharedSounds"
                      :do-preview-shared-sound="doPreviewSharedSound"
                      :stop-shared-preview-audio="stopSharedPreviewAudio"
                      :dl-tick-start="dlTickStart"
                      @toggle="toggleGallery('sounds')"
                      @patch="emit('patch', $event)"
                      @import-sound="(r) => emit('import-sound', r)"
                      @preview-sound="(r, i) => emit('preview-sound', r, i)"
                      @remove-sound="(r, f) => emit('remove-sound', r, f)"
                      @preview-shared-sound="(f, done) => emit('preview-shared-sound', f, done)"
                      @refresh-sounds="emit('refresh-sounds')"
                      @shared-sounds-meta="(m) => emit('shared-sounds-meta', m)"
                      @toggle-dl="dlFolds.sounds = !dlFolds.sounds"
                      @cancel-download="cancelDownload" />
  </div>
</template>

<style scoped>
/* 本组件现在只剩外层容器与分区标题：五张卡（概览 / 背景片头 / 形象 / 气泡图 / 音效）都已整卡下沉，
   各自的样式跟着组件走。卡头（.fold-title / .head-actions）、分段标题（.group-title / .dl-*）
   与格子（.skin-*）分别归 src/styles/main/09-card-base.css 与 src/styles/app/12-assets-skins.css。 */
/* 置顶作用域：本组 5 张卡都在这个外包容器里，父级 App 只给**容器**写 order，
   容器内部同样用 flex 列 + 卡根 order 排置顶卡（卡片节点不搬 —— 真机事故见 App.vue
   syncPinned 注释：搬 v-if 节点会让 Vue 丢锚点，切 Tab 后旧卡残留 / 重复）。 */
.assets-scope {
  display: flex;
  flex-direction: column;
}
/* 分区小标题（「我的素材」）：横线 + 小字，把卡分成「本机已有 / 上游待下载」两组。
   只在同组命中 2 张以上时渲染（见 showSection），搜索只命中单卡时不会突兀地出现一条分割线。
   位置就写在模板里（在卡之前）：置顶只改 order、不搬节点，普通卡保持模板顺序，
   置顶卡用负 order 排到标题之上即可，标题不需要再按 DOM 位置校正。 */
.assets-section {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 4px 0 12px;
  font-size: 12px;
  font-weight: 600;
  color: var(--fg-dim);
}
.assets-section::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--line);
}
</style>
