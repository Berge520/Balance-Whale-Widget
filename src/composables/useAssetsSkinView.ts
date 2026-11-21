// 「资源 → 形象」卡（views/AssetsSkinsCard.vue）的展示层：画廊格子的类名与悬停文案、
// 上段「我的形象」的提示行（当前使用 / 操作说明 / 随机池规模）、卡头「下载剩余」与
// 下段两批可下载格子的悬停文案。
// 单独成文件的原因：AssetsSkinsCard 的模板已经很长，这些「把状态翻成字符串 / 类名」的
// 纯函数放进脚本会把它顶到体积棘轮上；本模块不碰 cfg 写操作、不调 services、不做 IO。
import type { ComputedRef } from 'vue'
import { assetSize, fmtBytes } from '../utils/format'
import type { SkinGallery, SkinGalleryItem, SkinMeta } from '../types/services'

export type { SkinGalleryItem }

export interface SkinCellCls {
  active: boolean
  picked: boolean
  broken: boolean
  noprev: boolean
  dragging: boolean
  'drop-before': boolean
  'drop-after': boolean
}

export function useAssetsSkinView(opts: {
  getGallery: () => SkinGallery
  getSkinMeta: () => SkinMeta | null
  getSkinPicked: () => string[]
  getThumbBroken: () => Record<string, boolean>
  getSkinHintOpen: () => boolean
  getSkinImportBusy: () => boolean
  getDraggingId: () => string
  getDragOverId: () => string
  getDragOverAfter: () => boolean
  getRandomSkinPool: () => ComputedRef<string[]>
  getPoolBuiltinNote: () => ComputedRef<string>
  assetAt: (m: { at?: number } | null | undefined) => string
  getSkinRemainCount: () => number
  getSkinRemainBytes: () => number
  getSkinPackInstalled: () => Record<string, boolean>
  getSkinPackLabel: () => (id: string) => string
  getSharedSkinInstalled: () => Record<string, boolean>
  getSharedSkinNames: () => Record<string, string>
}) {
  // —— 上段「我的形象」 ——

  // 画廊格子的类名：使用中 / 选中 / 缩略图坏了或文件丢了 / 无预览 / 拖拽中 / 落点在前后
  function skinCellCls(it: SkinGalleryItem): SkinCellCls {
    const broken = !!opts.getThumbBroken()[it.id]
    const overId = opts.getDragOverId()
    return {
      active: it.id === opts.getGallery().current,
      picked: opts.getSkinPicked().indexOf(it.id) >= 0,
      broken: broken || it.size === 0,
      noprev: !it.thumb && !broken && it.size !== 0,
      dragging: opts.getDraggingId() === it.id,
      'drop-before': overId === it.id && !opts.getDragOverAfter(),
      'drop-after': overId === it.id && opts.getDragOverAfter(),
    }
  }

  // 格子悬停：带上体积与导入时间，省得再展开别的卡看；并说明单击 / 双击的分工
  function skinCellTitle(it: SkinGalleryItem): string {
    return `${it.name}（${assetSize(it)} · ${opts.assetAt(it)}）· 单击选中（可多选），双击切换使用`
  }

  // 卡头「导入图片…」与格子里的「导入」共用同一个忙碌位，文案口径必须一致
  const skinImportBtnText = (): string => (opts.getSkinImportBusy() ? '导入中…' : '导入图片…')
  const skinImportTitle = (): string => (opts.getSkinImportBusy() ? '正在导入…' : '导入图片')

  // 随机态圆点的悬停说明：绿点 / 灰点用同一句式样（描述状态，不是描述动作）
  function skinPoolDotTitle(it: SkinGalleryItem): string {
    return it.random !== false ? '参与随机：会被「随机一张」抽到' : '不参与随机：不会被抽到'
  }

  // 上段展开后的「当前使用」：名字 + 体积 + 导入时间
  function skinMetaText(): string {
    const meta = opts.getSkinMeta()
    return meta ? `${meta.name}（${assetSize(meta)} · ${opts.assetAt(meta)}）` : ''
  }
  const skinHintBtnText = (): string => (opts.getSkinHintOpen() ? '收起说明' : '操作说明')

  // 随机池规模那句：池子口径来自整理面板域（「含内置」的附加说明由那边给）
  function skinPoolText(): string {
    const total = opts.getGallery().items.length
    return `参与随机 ${opts.getRandomSkinPool().value.length} / ${total} 张${opts.getPoolBuiltinNote().value}，「随机一张」从它们里挑。`
  }

  // 卡头「下载剩余 N 张」：两个下载入口收进这一个，点它补齐没下来的整批
  const skinRemainLabel = (): string =>
    `下载剩余 ${opts.getSkinRemainCount()} 张（约 ${fmtBytes(opts.getSkinRemainBytes())}）`
  const skinRemainTitle = (): string =>
    `把还没下载的 ${opts.getSkinRemainCount()} 张一起下回来（已下载的自动跳过）`

  // —— 下段「可下载形象」 ——
  // 两批（随包内置 / 共享角色）同一套格子形态：使用中高亮、未下载灰度。
  // 格的类名构成在 views/RemoteSkinGroup.vue 里自算（那边拿到了 inUseId 与 installed，不必绕回来）；
  // 这里只留两批的悬停文案。
  // 下段格子的悬停说明：下载状态 + 点一下会发生什么（已下载的不重下，直接选用）
  function skinPackTitle(id: string): string {
    const label = opts.getSkinPackLabel()(id)
    return opts.getSkinPackInstalled()[id]
      ? `${label}（已下载，点选用）`
      : `${label}（未下载，点一下下载，下完自动切到这张）`
  }
  function sharedSkinTitle(id: string): string {
    const name = sharedSkinName(id)
    return opts.getSharedSkinInstalled()[id]
      ? `${name}（已下载，点选用）`
      : `${name}（未下载，点一下下载这张，下完自动切到这张）`
  }
  // 共享角色清单里没带 name，靠父级下发的 id → 中文名映射翻；映射缺失时退回 id
  const sharedSkinName = (id: string): string => opts.getSharedSkinNames()[id] || id

  return {
    skinCellCls, skinCellTitle, skinImportBtnText, skinImportTitle, skinPoolDotTitle,
    skinMetaText, skinHintBtnText, skinPoolText,
    skinRemainLabel, skinRemainTitle,
    skinPackTitle, sharedSkinTitle, sharedSkinName,
  }
}
