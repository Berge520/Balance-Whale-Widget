/*
 * 气泡模块面板的字段编辑：样式 / 数值 / 文本 / 勾选 / 内容字段 / 句池 / 取图。
 *
 * 为什么单独成文件：BubbleModPanel.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只把输入事件换算成模块字段 patch，行草稿的写入仍走父级的 push；
 * 内容字段的空值防抖（空态不落库）与取图下标语义都在这里收口。
 *
 * 外部触点全部注入：域内不反向引用 BubbleModPanel。
 */
import { onBeforeUnmount } from 'vue'
import { BUBBLE_LINES_MAX, imgIdOf, imgIdRandom, setModule } from './useBubble'

export function useBubbleModuleFields(opts: {
  getRows: () => any[][]
  getBubbles: () => any[]
  push: (next: any[][]) => void
  say: (msg?: string, err?: boolean) => void
  clearMsg: () => void
}) {
  // patch 一组字段，走 setModule（undefined 摘键，空串由调用方决定是否传 undefined）
  function patchMod(ri: number, mi: number, patch: Record<string, any>) {
    opts.push(setModule(opts.getRows(), ri, mi, patch))
  }
  // 数值输入：越界夹回，空值不写（避免输入中途把字段打没）
  function numPatch(ri: number, mi: number, key: string, e: Event, min: number, max: number, dft?: number) {
    const raw = (e.target as HTMLInputElement).value
    if (raw === '') { if (dft !== undefined) patchMod(ri, mi, { [key]: dft }); return }
    const n = Number(raw)
    if (!Number.isFinite(n)) return
    const v = Math.min(max, Math.max(min, Math.round(n)))
    patchMod(ri, mi, { [key]: v })
    // 夹回后的值要回写到输入框（用户输了 999 应看到 50）
    ;(e.target as HTMLInputElement).value = String(v)
  }
  // 文本输入：空 → 摘键（颜色 / 字体等空串就等于「用默认」）
  function textPatch(ri: number, mi: number, key: string, e: Event, keepEmpty = false) {
    const s = String((e.target as HTMLInputElement).value)
    if (!s && !keepEmpty) patchMod(ri, mi, { [key]: undefined })
    else patchMod(ri, mi, { [key]: s })
  }
  // 勾选：只认 true（与宿主 === true 口径一致），取消时摘键
  function boolPatch(ri: number, mi: number, key: string, e: Event) {
    const on = (e.target as HTMLInputElement).checked
    patchMod(ri, mi, { [key]: on ? true : undefined })
  }

  // —— 内容字段（文本 / 链接地址 / 显示文字）——
  // 这三处与样式字段不同：宿主 normBubbleMod 对空 text / 空 url 是**整条模块丢弃**（空模块渲染
  // 出来就是个空泡）。若清空就写进 rows 再回抛，回填后模块从 rows 里消失、输入框跟着被销毁 ——
  // 用户只是想把旧内容删掉重打，却在敲第一个字符前就丢了输入框。
  // 故空值**不写进 rows、也不回抛**：只让输入框自己空着，停手 250ms 仍为空才把输入框还原成上一次
  // 的内容并提示。这样中间的空态既不进本地草稿也不进宿主，不会触发模块被丢。
  // 「显示文字」允许为空（渲染侧回落成链接本身），走 allowEmpty 分支照常回抛。
  const EMPTY_MS = 250
  const lastGood = new Map<string, string>()
  let emptyTimer: number | undefined
  let emptyPending: { el: HTMLInputElement; id: string } | null = null

  function restoreEmpty() {
    if (emptyTimer !== undefined) { window.clearTimeout(emptyTimer); emptyTimer = undefined }
    const p = emptyPending
    emptyPending = null
    if (!p) return
    // 停手期间输入框已经被别处回填（或已随面板卸载）就不再插手
    if (!p.el.isConnected || p.el.value.trim()) return
    const good = lastGood.get(p.id)
    if (!good) return
    p.el.value = good
    opts.say('内容不能为空，已恢复上一次的内容', true)
  }

  function contentPatch(ri: number, mi: number, key: string, e: Event, allowEmpty = false) {
    const el = e.target as HTMLInputElement
    const v = String(el.value)
    const id = ri + ':' + mi + ':' + key
    // 基线：第一次动这个字段时 rows 里还是上一次的好值（emptyMod 保证新建模块自带非空默认）
    if (!lastGood.has(id)) {
      const cur = String(opts.getRows()[ri]?.[mi]?.[key] ?? '')
      if (cur.trim()) lastGood.set(id, cur)
    }
    if (v.trim()) lastGood.set(id, v)
    if (!v.trim() && !allowEmpty) {
      // 空态只停在输入框里：rows 保持上一次的内容，宿主那边模块不会消失
      emptyPending = { el, id }
      if (emptyTimer !== undefined) window.clearTimeout(emptyTimer)
      emptyTimer = window.setTimeout(() => { restoreEmpty() }, EMPTY_MS)
      return
    }
    if (emptyTimer !== undefined) { window.clearTimeout(emptyTimer); emptyTimer = undefined }
    emptyPending = null
    if (v.trim()) opts.clearMsg()
    opts.push(setModule(opts.getRows(), ri, mi, { [key]: v }))
  }

  onBeforeUnmount(() => {
    if (emptyTimer !== undefined) { window.clearTimeout(emptyTimer); emptyTimer = undefined }
    emptyPending = null
  })

  // —— random 模块的句池（lines）编辑 ——
  // 用换行分隔的多行文本最省事：每行一句，空行丢弃，超上限截断
  function linesText(m: any): string {
    const arr = Array.isArray(m.lines) ? m.lines : []
    return arr.map((it: any) => (typeof it === 'string' ? it : String(it?.t || ''))).filter(Boolean).join('\n')
  }
  function onLinesInput(ri: number, mi: number, e: Event) {
    const txt = String((e.target as HTMLTextAreaElement).value)
    const lines = txt.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, BUBBLE_LINES_MAX)
    // 全空不能落（宿主 normBubbleMod 会整条丢掉 random），保留原值并提示
    if (!lines.length) { opts.say('随机语句至少留一句，否则这个模块会被丢掉', true); return }
    opts.clearMsg()
    patchMod(ri, mi, { lines: lines.map((t) => ({ t })) })
  }

  // —— image / randimg 的取图设置 ——
  // image 的 imgId 是**已导入气泡图的下标**（1 起算，'0'/空 = 每次随机抽一张）——与浮动页
  // bubbleImgSrc 同语义。故这里给下拉而非文本框：让用户手填下标基本等于让他猜，无从下手。
  // randimg 的 imgs 是共享角色池下标集：留空 = 整池随机（默认），填了下标就只在这几张里抽。
  // 池子来自「资源」页下载的共享角色（挂件侧 sharedSkins），一张没装时整段取不到图、不显示
  function imgIdOptions() {
    const n = Math.max(1, opts.getBubbles().length)
    const out: { v: string; label: string }[] = [{ v: imgIdRandom(), label: '每次随机一张' }]
    for (let i = 1; i <= n; i++) out.push({ v: String(i), label: `第 ${i} 张` })
    return out
  }
  function onImgId(ri: number, mi: number, e: Event) {
    patchMod(ri, mi, { imgId: (e.target as HTMLSelectElement).value })
  }
  // 当前 imgId 若超出已导入张数（删过图），下拉里没有对应项会显示空白，这里夹回「随机」
  function imgIdCurrent(m: any) {
    const s = imgIdOf(m?.imgId)
    if (s === imgIdRandom()) return s
    return Number(s) <= opts.getBubbles().length ? s : imgIdRandom()
  }
  function imgsText(m: any): string {
    return Array.isArray(m.imgs) ? m.imgs.join('\n') : ''
  }
  function onImgsInput(ri: number, mi: number, e: Event) {
    const txt = String((e.target as HTMLTextAreaElement).value)
    const imgs = txt.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 60)
    patchMod(ri, mi, { imgs })
  }

  return {
    patchMod, numPatch, textPatch, boolPatch, contentPatch,
    linesText, onLinesInput,
    imgIdOptions, onImgId, imgIdCurrent, imgsText, onImgsInput,
  }
}
