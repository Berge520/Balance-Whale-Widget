/*
 * 「资源」页的卡片折叠与下载区开合：五张卡的折叠态、搜索态覆盖、两张下载段的第二层折叠，
 * 以及「我的素材」分区标题的显隐判定。
 *
 * 为什么单独成文件：AssetsView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只依赖搜索态 / 卡片显隐 / 置顶列表三个只读来源，不碰任何素材数据；
 * 折叠实例本身走 useFold，接入「管理显示内容」的默认值 / 记忆开关。
 *
 * 外部触点全部注入：域内不反向引用 AssetsView。
 */
import { reactive, watch } from 'vue'
import { useFold } from './useFold'

export type GalleryKey = 'overview' | 'media' | 'skins' | 'sounds' | 'bubbles'

export function useAssetsFolds(opts: {
  getSearchActive: () => boolean
  cardOn: (tab: string, key: string) => boolean
  getPinned: () => string[]
}) {
  // 素材包整块（概览卡里的「换机器一次带走」）自己的折叠态
  const assetsFold = useFold('assets', false)
  // 「资源概览 / 形象 / 音效 / 气泡图」四张卡都默认收起：一展开就是一行汇总的详解 + 三块网格 /
  // 六个槽位加 45 段清单 / 一屏气泡图，一次铺满整屏。默认收起时各自只留一行概览
  // （「共 N 张 · 另有 M 张可下载」/「已导入 n / 6 个槽位」/「已有 N 张」/「形象 N 张 · 合计 X」），
  // 用户扫一眼就知道有多少、有没有待下载的，需要挑 / 下载 / 打包再点开（一个折叠换整页清爽）。
  // 合并前「音效」的折叠态在父级（assetFolds.sounds），合并后与其余统一收进这里 ——
  // 四张卡都是「私有折叠 + 搜索命中强制展开」的同一套，父级不必再持一份副本。
  // 五张资源卡的折叠态统一走 useFold：只有接进来，「管理显示内容」里的
  // 「默认展开/收起」与「记住上次状态」开关对它们才生效（否则一直是私有内存态）
  const galleryFoldStates: Record<GalleryKey, ReturnType<typeof useFold>> = {
    overview: useFold('assetsOverview', false),
    media: useFold('assetsMedia', false),
    skins: useFold('assetsSkins', false),
    sounds: useFold('assetsSounds', false),
    bubbles: useFold('assetsBubbles', false),
  }
  // 保留 galleryFolds[key] 的读写写法（本文件有多处动态键访问），
  // 用 getter/setter 转给各自的 useFold 实例
  const galleryFolds = reactive<Record<GalleryKey, boolean>>({
    get overview() { return galleryFoldStates.overview.open },
    set overview(v: boolean) { galleryFoldStates.overview.open = v },
    get media() { return galleryFoldStates.media.open },
    set media(v: boolean) { galleryFoldStates.media.open = v },
    get skins() { return galleryFoldStates.skins.open },
    set skins(v: boolean) { galleryFoldStates.skins.open = v },
    get sounds() { return galleryFoldStates.sounds.open },
    set sounds(v: boolean) { galleryFoldStates.sounds.open = v },
    get bubbles() { return galleryFoldStates.bubbles.open },
    set bubbles(v: boolean) { galleryFoldStates.bubbles.open = v },
  })
  // 搜索期间用户手动收起的卡（覆盖「搜索一律展开」的默认）。
  // 为什么单记一份：原先标题点击只翻转 galleryFolds，而 galleryOpen 在搜索态恒返回 true，
  // 于是点了既没有收起效果（无反馈），又悄悄改掉了折叠态，清空搜索后卡片会莫名收起/展开。
  // 搜索一结束就清空这份覆盖值，回到用户自己那套折叠态
  const searchFoldClosed = reactive<Partial<Record<GalleryKey, boolean>>>({})
  function galleryOpen(key: GalleryKey) {
    // 搜索态默认强制展开：命中的卡如果还收着，用户搜到了却看不到内容（还以为没搜到）；
    // 用户点过标题的才按覆盖值收起
    return opts.getSearchActive() ? !searchFoldClosed[key] : galleryFolds[key]
  }
  function toggleGallery(key: GalleryKey) {
    if (opts.getSearchActive()) { searchFoldClosed[key] = !searchFoldClosed[key]; return }
    galleryFolds[key] = !galleryFolds[key]
  }
  watch(() => opts.getSearchActive(), (on) => {
    if (on) return
    for (const k of Object.keys(searchFoldClosed)) delete searchFoldClosed[k as GalleryKey]
  })
  // 「可下载形象 / 可下载音效」两段各自的折叠态（卡级折叠之下的第二层）。
  // 默认收起：这两段是「上游有、按需下载」的长列表（36 张缩略图 / 45 段清单），
  // 日常挑图 / 配槽位用的是上段（我的形象 / 我的音效），下段只在真要补下载时才展开。
  // **不参与搜索强制展开** —— 全站搜索锚点挂在卡上（data-search），段内没有独立锚点，
  // 若这里也跟 galleryOpen 一样被搜索顶开，「默认收起」就等于白设，且搜索任意形象关键词都会铺开 36 张。
  const dlFolds = reactive({ skins: false, sounds: false })
  // 下载类动作（卡头「下载剩余 N 张 / 段」、单张点缩略图、新手引导「去挑形象」）会往这两段里
  // 写进度 / 亮 flash，所以触发前先把对应段展开 —— 否则用户点了下载却看不见任何反馈（进度藏在收起段里）。
  function openDl(key: 'skins' | 'sounds') { dlFolds[key] = true }
  // 分区小标题「我的素材」：本组命中 2 张以上才显示，搜索只命中单卡时不出现分隔线（纯噪音）。
  // 合并后「形象」「音效」两张卡都横跨「我的素材」与「下载素材」两区（上段是本机的、下段是可下载的），
  // 按各自的主增量统一归到「下载素材」，所以「我的素材」只剩前两张。
  const MINE_CARDS = ['assetsOverview', 'assetsMedia', 'assetsBubbles']
  function showSection() {
    const mine = MINE_CARDS.filter((k) => opts.cardOn('assets', k))
    if (mine.length < 2) return false
    // 搜索态下置顶不参与排序（App.vue#syncPinned 在搜索态直接 return），标题照常显示
    if (opts.getSearchActive()) return true
    // 「我的素材」卡被置顶时不出标题：置顶卡用负 order 排在本组最前、紧跟在「📌 置顶」那行下面，
    // 标题只能插在两者之间，把置顶块割裂成两段（置顶卡被一条分隔线隔开、看着像别人的卡）
    return !mine.some((k) => opts.getPinned().includes(k))
  }

  return { assetsFold, galleryFolds, galleryOpen, toggleGallery, dlFolds, openDl, showSection }
}
