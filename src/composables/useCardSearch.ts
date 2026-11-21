// 卡片搜索（跨 Tab 找卡片）——P2 设置页去枢纽化，第十九批领域。
// 从 App.vue 整段搬出：查询状态（searchQuery / searchInputEl / searchActive）、
// 归一化（normSearch）、命中计算（searchHits）、结果标签（cardTabLabel）与清零（clearSearch）。
//
// 只做「卡片级」检索：命中哪张卡就跨 Tab 把这张卡单独渲染出来，不定位卡内控件（控件太多无稳定文本）。
// 索引来源是**卡片可见文本**：每张卡在模板上挂 data-search（标题 + 同义词 + 栏目名），
// 搜的是这份索引而不是实时 DOM —— 因为卡片是 v-if 渲染的，未激活的 Tab 根本没进 DOM，抓不到文本；
// 且折叠区默认收起、DOM 里也读不到里面的字。索引与模板同处一文件，改卡片时顺手改这行，不会漂移。
//
// 与 cardOn 的分界：cardOn 还要读 cfg（隐藏卡 / 极简白名单 / Tab 隐藏），那是「显隐域」的事，
// 仍留在 App.vue；本域只回答「搜了什么、命中了谁」。
import { computed, ref } from 'vue'
import { SEARCH_INDEX, TABS } from '../constants/display'
import { CARD_TEXT } from '../search-index.gen'

export function useCardSearch() {
  const searchQuery = ref('')
  // Ctrl+K 聚焦搜索用；没有它只能在页面里先找到输入框再点
  const searchInputEl = ref<HTMLInputElement | null>(null)
  const searchActive = computed(() => searchQuery.value.trim().length > 0)
  // 归一化：去空白、英文小写，让「API Key」「api key」「apikey」等价
  function normSearch(s: string) {
    return s.toLowerCase().replace(/\s+/g, '')
  }
  // 卡片索引：key 与模板上的 data-search 一一对应。额外收一批「同义词 / 别称 / 英文名」——
  // 用户不一定记得界面上的措辞（如搜「穿透」得能命中「挂件窗口」，搜「token」得能命中「DeepSeek 凭据」）。
  // 命中卡片的 key 列表（按 SEARCH_INDEX 声明顺序，与模板中的卡片顺序不同也没关系，
  // 因为搜索结果里每张卡自带栏目名，用户看得到它属于哪一组）
  // 匹配口径：查询按空格拆成多词，**每个词都命中**（AND）才算命中 —— 整句 includes 会把
  // 「界面 深色」拼成「界面深色」而关键词串里是「界面深浅色…深色」，子串断开、零命中，
  // 用户输入两个词搜不到东西（2026-10-03 真实踩过）。单词行为不变。
  //
  // 排序三档（档内保持索引声明序，Array.prototype.sort 在现代 V8 是稳定排序）：
  //   1. 标题命中 —— 所有词都出现在卡片标题里（搜「备份」时「备份与恢复」排最前）
  //   2. 同义词命中 —— 所有词都出现在手工 keys 里（搜「悬浮窗」命中「挂件窗口」这类叫法映射）
  //   3. 全文命中 —— 所有词都出现在卡内可见文本里（构建期从模板提取，见 search-index.gen.ts；
  //      覆盖「SMTP」「透明度」这类没配同义词的卡内功能词，新卡自动跟上、不会漂移）
  // 三档 AND 全灭时降级为 OR：任一词命中即收录，按命中词数排序 —— 用户多打了一个没收录的词
  // （如「深色模式」的「模式」）不该得到空结果页。
  // 反向子串：除「词出现在文本里」外，也认「文本里的词出现在长词里」（如输入「检查更新」
  // 能靠「更新」命中）—— 只对 ≥3 字的词放宽，中文没有词边界只能这么放宽。
  const searchHits = computed(() => {
    // 先拆词再归一：normSearch 会删掉所有空白，归一后再拆就永远拆不开了
    const words = searchQuery.value.toLowerCase().split(/\s+/).filter(Boolean).map(normSearch).filter(Boolean)
    if (!words.length) return []
    // 单词与目标串的命中：正向子串；词 ≥3 字时再放宽反向 —— 目标串里的词出现在长词里
    // （输入「检查更新」靠「更新」命中）。反向只对 ≥3 字的词做：2 字词反向会把「界面」
    // 这类短词放大成到处命中（任何含「面」的 2 字词都会中），噪声盖过精度。
    const hits = (w: string, hay: string) => {
      if (!w || !hay) return false
      if (hay.includes(w)) return true
      if (w.length >= 3) {
        for (let i = 0; i + 2 <= hay.length; i++) {
          const t = hay.slice(i, i + 2)
          if (t && w.includes(t)) return true
        }
      }
      return false
    }
    const titleHit: string[] = []
    const synHit: string[] = []
    const textHit: string[] = []
    // OR 兜底：key → 命中词数（AND 全灭时按此排序输出）
    const orScore = new Map<string, number>()
    for (const k of Object.keys(SEARCH_INDEX)) {
      const it = SEARCH_INDEX[k]
      const label = normSearch(it.label)
      const keys = normSearch(it.keys)
      const text = CARD_TEXT[k] || ''
      let andTitle = true
      let andSyn = true
      let andText = true
      let orN = 0
      for (const w of words) {
        const t = hits(w, label)
        const s = hits(w, keys)
        const x = t || s || hits(w, text)
        if (!t) andTitle = false
        if (!s) andSyn = false
        if (!x) andText = false
        if (x) orN++
      }
      if (andTitle) titleHit.push(k)
      else if (andSyn) synHit.push(k)
      else if (andText) textHit.push(k)
      else if (orN > 0) orScore.set(k, orN)
    }
    if (titleHit.length || synHit.length || textHit.length) return [...titleHit, ...synHit, ...textHit]
    // AND 全灭 → OR 降级：命中词数多的卡在前，同分保持声明序
    return [...orScore.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k)
  })
  // 卡片在搜索结果里的来源标签（如「用量」），用于告诉用户这张卡本来在哪一组
  function cardTabLabel(key: string) {
    const t = SEARCH_INDEX[key]?.tab
    return TABS.find((x) => x.key === t)?.label || ''
  }
  // 清空搜索：回到正常 Tab 视图。点 Tab 标签时也走它 —— 搜索态下点某个分组 = 「我不搜了，去看这一组」
  function clearSearch() {
    searchQuery.value = ''
  }

  return { searchQuery, searchInputEl, searchActive, searchHits, cardTabLabel, clearSearch }
}
