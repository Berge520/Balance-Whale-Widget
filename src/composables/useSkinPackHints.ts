/*
 * 「资源 → 形象」内置资源卡的自定义下载源与「正在用的形象缺失」提示。
 *
 * 为什么单独成文件：AssetsView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只做配置开关态与三种缺失判定，下载动作在 useSkinDownloads、配置落盘走父级 patch。
 *
 * 外部触点全部注入：域内不反向引用 AssetsView。
 */
import { computed } from 'vue'
import type { SkinGallery } from '../types/services'

export function useSkinPackHints(opts: {
  getCfg: () => any
  getGallery: () => SkinGallery
  getBuiltinSkins: () => string[]
  getSkinPackInstalled: () => Record<string, boolean>
  getSharedSkinInstalled: () => Record<string, boolean>
  onPatch: (patch: Record<string, unknown>) => void
  onUseSkin: (id: string) => void
}) {
  // 自定义下载源的开关态由配置本身表达：宿主侧空串 = 只用内置候选链，所以「有值 = 开启」。
  // 不另立布尔字段 —— 两者能表达出「开着但没填」的中间态，那种状态下载链其实没变，只会误导用户。
  const skinPackSrcOn = computed(() => String(opts.getCfg().skinPackSrc || '').trim() !== '')
  // 打开时先填内置加速前缀当起点（与输入框 placeholder 同值），用户改成自己的地址即可；
  // 关闭即清空 —— 关了还留着地址，会让用户以为自定义仍然生效。
  const SKIN_PACK_SRC_SEED = 'https://ghfast.top/'
  function toggleSkinPackSrc(on: boolean) {
    opts.onPatch({ skinPackSrc: on ? SKIN_PACK_SRC_SEED : '' })
  }
  // 「正在使用的形象这台电脑上没有」：换电脑后 dbStorage 同步了配置、userData/whale-skins 没同步
  // （共享角色 id 也一样）。此时挂件静默回退默认形象，必须提示「补下载」或「换回默认」。
  // 能否补下载看两批可下载清单（skinPack 随包 / shared 共享角色）
  const skinInUseMissing = computed(() => {
    const s = opts.getCfg().skin
    return !!s && s !== 'custom' && !opts.getBuiltinSkins().includes(s) && !opts.getGallery().items.some((it) => it.id === s)
  })
  // custom 那张的**图片文件**丢了（用户在文件管理器里清了 userData/whale-skins，或同步只带过来了配置）：
  // 清单里还留着这条记录，但 readFileUrl 读不出内容 → thumb 为空、size 为 0。
  // 与上面「id 根本不在画廊」是两回事，宿主 getSkinData 同样会返回空串、挂件静默回退默认形象，
  // 所以必须单独提示 —— 否则用户只会看到「挂件变成默认形象了」而反复点「使用」。
  // 判定用 size === 0 而不是 !thumb：缩略图欠补的老记录 thumb 也可能为空，但它有实体文件，不算缺失
  const currentSkinLoadFailed = computed(() => {
    if (opts.getCfg().skin !== 'custom') return false
    const gallery = opts.getGallery()
    const it = gallery.items.filter((x) => x.id === gallery.current)[0]
    // 画廊里连记录都没了时走不到这里（那种情况是配置整体被清），有记录才谈得上「文件丢了」
    return !!it && it.size === 0
  })
  const missingSkinDownloadable = computed(() => skinInUseMissing.value
    && (opts.getSkinPackInstalled()[opts.getCfg().skin] !== undefined
      || opts.getSharedSkinInstalled()[opts.getCfg().skin] !== undefined))
  // custom 那张的图丢了：给「换回默认」一个明确落点（宿主 setCurrent 不认识已失效的 id，
  // 改用默认形象走的是 cfg.skin = 内置 id 这条既有路径，与 useDefaultSkin 同一条，
  // 所以下面直接用 useDefaultSkin，不另起一条配置写法）
  const currentSkinName = computed(() => {
    const gallery = opts.getGallery()
    const it = gallery.items.filter((x) => x.id === gallery.current)[0]
    return (it && String(it.name || '')) || '自定义形象'
  })
  // 只在「不能补下载」时才给「改用默认」入口 —— 可下载时把选择改掉属于误导
  function useDefaultSkin() {
    opts.onUseSkin('DSniang1')
  }

  return {
    skinPackSrcOn, toggleSkinPackSrc,
    skinInUseMissing, currentSkinLoadFailed, missingSkinDownloadable, currentSkinName, useDefaultSkin,
  }
}
