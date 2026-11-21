/*
 * 「资源 → 形象」卡头「整理」面板：开合、定位、随机池口径与文档级关闭监听。
 *
 * 为什么单独成文件：AssetsView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只服务模板里那一个下拉面板（含它挂在 body 上的 Teleport 面板），
 * 与画廊数据、下载进度无关，故按 getter 注入三份只读来源即可。
 *
 * 外部触点全部注入：域内不反向引用 AssetsView。
 */
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import type { SkinGallery, SkinMeta } from '../types/services'

export function useSkinOrganizeMenu(opts: {
  getGallery: () => SkinGallery
  getCfg: () => { randomIncludeBuiltin?: boolean }
  getPicked: () => SkinMeta[]
}) {
  const rndMenu = ref('')
  const rndPanelPos = reactive({ left: 0, top: 0, minWidth: 0 })
  function closeRndMenu() {
    rndMenu.value = ''
  }
  function toggleRndMenu(e: MouseEvent) {
    if (rndMenu.value) { closeRndMenu(); return }
    const btn = e.currentTarget as HTMLElement
    const r = btn.getBoundingClientRect()
    // 按视口坐标钳制而不是靠 right 对齐：按钮文案会在「整理」与「已选 N 张」之间变长，
    // right 对齐会把面板左边缘一路往左推，位置随选中数漂。这里先按按钮左边缘定位，
    // 再减到不出右边界（留 8px），宽度因此只跟内容走，跟按钮文案无关
    const w = Math.max(r.width, 180)
    rndPanelPos.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8))
    rndPanelPos.top = r.bottom + 6
    rndPanelPos.minWidth = w
    rndMenu.value = 'organize'
  }

  // 口径统一为 `random !== false`（缺省参与）——宿主 listSkins 已把该字段归一化成真布尔，
  // 但设置页各处读法此前不一（此处真值、别处 `!== false`、角标处 `=== false`），
  // 一旦数据源变化就会出现「计数与角标对不上」。全项目一律按「缺省 = 参与」判定。
  const randomSkinPool = computed(() => opts.getGallery().items.filter((it) => it.random !== false).map((it) => it.id))
  // 随机池的括号口径：随包内置那张是池里常驻的一员，池子规模的对外说法要带上它，
  // 否则用户按「参与随机 N 张」去数格子会对不上（格子只覆盖画廊里的项）。
  // 父级「内置形象也参与随机」开关关掉时它不在池里，这时不提
  const poolBuiltinNote = computed(() => (opts.getCfg().randomIncludeBuiltin === false ? '' : '（另含随包内置那张）'))
  // 选中 id 是父级持有的；「整理」面板的按钮文案 / 禁用态却按**当前可见清单**算数量。
  // 普通来源下二者恒等，但「共享形象」来源是个独立画廊：切过去时父级仍留着导入形象的选中 id，
  // pickedSkinned.length 会显示一个当前页面上根本点不出来的数，直接从注入的清单里滤掉这一批
  const pickedVisible = computed(() => {
    const ids = new Set(opts.getGallery().items.map((it) => it.id))
    return opts.getPicked().filter((it) => ids.has(it.id))
  })
  // 「随机时抽哪些」本质是一组互斥模式，而不是三个各自独立的批量动作 —— 三个按钮平铺时，
  // 用户得自己比对各池大小才知道当前处于哪种状态，而且很容易把「抽」与「不抽」按反。
  // 这里把现状算成 mode，模板据此标出命中项（✓）并把「点了也不改变现状」的那项置灰。
  // 注意 n 为 0 时一律视为 none：空画廊没有当前张，「只留当前」也无从谈起。
  // 返回 '' 表示「三种都不命中」（部分参与随机的混杂状态），此时三项全可点，没有勾
  const randomMode = computed<'all' | 'none' | 'keepCurrent' | ''>(() => {
    const gallery = opts.getGallery()
    const n = gallery.items.length
    if (!n) return 'none'
    const pool = randomSkinPool.value.length
    if (pool === 0) return 'none'
    if (pool >= n) return 'all'
    if (pool === 1 && randomSkinPool.value[0] === gallery.current) return 'keepCurrent'
    return ''
  })
  // 这一组里哪些项点了会改变现状（= 可点）。三项共用一套判定，避免像原来那样各写各的
  // 禁用条件、各错各的（原「全部不参与随机」写的是 pool === 0 才禁用，语义正好反了）
  const randomChoices = computed(() => {
    const gallery = opts.getGallery()
    const n = gallery.items.length
    const hasCurrent = !!gallery.current && gallery.items.some((it) => it.id === gallery.current)
    return [
      { mode: 'all' as const, label: `此页 ${n} 张全都参与随机`, on: randomMode.value === 'all' },
      { mode: 'none' as const, label: '此页都不参与随机', on: randomMode.value === 'none' },
      { mode: 'keepCurrent' as const, label: '只让「使用中」那张参与随机', on: randomMode.value === 'keepCurrent' },
    ].map((c) => ({ ...c, usable: n > 0 && (c.mode !== 'keepCurrent' || hasCurrent) && randomMode.value !== c.mode }))
  })

  // —— 文档级监听：整理面板点外部关闭 ——
  // 面板用 Teleport 挂到了 body（见模板注释），不再是 .rnd-menu 的后代，
  // 所以「点击是否在面板内」必须额外认 .rnd-menu-panel 这个类
  function onDocClickForRndMenu(e: MouseEvent) {
    if (!rndMenu.value) return
    const t = e.target as HTMLElement
    if (t && t.closest && (t.closest('.rnd-menu') || t.closest('.rnd-menu-panel'))) return
    closeRndMenu()
  }
  // 面板按打开时的视口坐标固定，页面一滚就与按钮脱节（fixed 不会跟着走），索性关掉 —— 下拉的常规行为
  function onScrollCloseRndMenu() {
    if (rndMenu.value) closeRndMenu()
  }
  // 下拉的常规键盘行为：Esc 收起。不做焦点回移，避免在 Teleport 面板里凭空抢焦点
  function onKeydownCloseRndMenu(e: KeyboardEvent) {
    if (e.key === 'Escape' && rndMenu.value) closeRndMenu()
  }
  onMounted(() => {
    document.addEventListener('click', onDocClickForRndMenu)
    document.addEventListener('keydown', onKeydownCloseRndMenu)
    window.addEventListener('scroll', onScrollCloseRndMenu, true)
  })
  onUnmounted(() => {
    document.removeEventListener('click', onDocClickForRndMenu)
    document.removeEventListener('keydown', onKeydownCloseRndMenu)
    window.removeEventListener('scroll', onScrollCloseRndMenu, true)
  })

  return {
    rndMenu, rndPanelPos, closeRndMenu, toggleRndMenu,
    randomSkinPool, poolBuiltinNote, pickedVisible, randomMode, randomChoices,
  }
}
