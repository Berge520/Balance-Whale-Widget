/*
 * 卡片搜索索引生成器（构建期）
 *
 * 痛点：设置页搜索原本只搜人工维护的 SEARCH_INDEX（标题 + 手工同义词），卡内功能词
 * 靠人肉枚举，漏登记就静默零命中（如搜「悬浮窗」找不到「挂件窗口」卡）。
 * 这里在构建期把每张卡的**可见文本**从模板源码里抽出来，生成 src/search-index.gen.ts，
 * 供运行时做「卡片全文」第三档匹配 —— 新加字段不用配词，索引自动跟上。
 *
 * 提取口径（为什么不是全量文本）：
 *   - 只抽 `<span class="label...">` 字段名、`<h2>` 卡头、`<button class="fold-title">` 画廊卡头、
 *     `<h3 class="card-sub">` 分区标题：它们是用户会照着敲的措辞；
 *     guide/说明句、按钮文案（「清除」「导入」）噪声大、检索价值低，不进索引。
 *   - `{{ }}` 插值是运行时数据（动态清单等），静态源码里拿不到，剥掉。
 *   - HTML 注释剥掉。
 *   - 只看 SFC 的 `<template>` 段：`<script>` 注释里的中文剥完标签会变成「字段名」。
 *
 * 卡片边界：每张卡的正文 = 它的 `<section>` 从开标签到配对 `</section>` 的全部内容
 * （按元素配对取，见 cardRange）。逐文件独立处理、不拼成一根大串 —— 拼起来后最后一个文件
 * 会被前一个文件续上，跨文件的切片会把邻视图的字段名卷进来。
 *
 * 一致性闸门（--check 模式）：索引生成物入库，但 prebuild 时用 --check 重算比对，
 * 模板改了没重新生成 → 构建失败，保证 gen 文件永不陈旧。
 *
 * 运行：node scripts/gen-search-index.mjs [--check]
 *
 * 自检：test/search-index.test.mjs 用临时样本模板验证「能提取 / 漏登记红 / 过期红」，
 * 经 GSI_APP（样本 App.vue 路径）/ GSI_OUT（产物路径）/ GSI_CHECK=1（注入 --check）三个
 * 环境变量注入。真实构建不设这些变量，走默认路径，行为不变。
 *   - GSI_APP 同时承担「样本模板 + 样本 SEARCH_INDEX 来源」，注入后不再读 views/。
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// 自检注入口：整体覆盖默认值（与 check-dead-settings 的 CDS_* 同思路）
const APP = process.env.GSI_APP || path.join(root, 'src/App.vue')
const DISPLAY_CONST = process.env.GSI_DISPLAY_CONST || path.join(root, 'src/constants/display.ts')
const OUT = process.env.GSI_OUT || path.join(root, 'src/search-index.gen.ts')
const argCheck = process.env.GSI_CHECK === '1' || process.argv.includes('--check')

const read = (p) => readFileSync(p, 'utf8')

// 与运行时 normSearch 同口径：小写 + 删所有空白
const norm = (s) => s.toLowerCase().replace(/\s+/g, '')

// 卡片文本噪声大，若整卡原文进索引，命中排序会很糊（搜「音效」几十张卡全中）。

// 真实仓库：src/views/ 下所有 .vue 也是锚点来源（锚点常落在按需加载的子视图里）。
// 返回**一个文件一段**的列表，而不是拼成一根大串：卡片切片必须按文件对齐 ——
// 拼起来后最后一个文件会被前一个文件「续上」，错位切片（从锚点之后的 <section> 起）
// 能一路接到别的视图（历史上 window 卡就因此吃到了 NotifyView 的 SMTP / 外观卡的背景氛围）。
// 只取 <template> 那段：<script> 里的中文是注释 / 提示文案，剥标签后会被当成字段名
function fsReadViews() {
  const viewsDir = path.join(root, 'src/views')
  return readdirSync(viewsDir)
    .filter((f) => f.endsWith('.vue'))
    .sort() // 固定顺序，减少产物无谓的 diff
    .map((f) => ({ label: `src/views/${f}`, src: templateOf(readFileSync(path.join(viewsDir, f), 'utf8')) }))
}

// 只留 <template> 段（SFC 顶层那个）：<script> / <style> 里没有可检索的字段名
function templateOf(src) {
  const i = src.search(/(^|\n)\s*<template[\s>]/)
  if (i < 0) return src
  const j = src.lastIndexOf('</template>')
  return j < i ? src : src.slice(i, j + '</template>'.length)
}

function fsReadComponents() {
  const dir = path.join(root, 'src/components')
  return readdirSync(dir).filter((n) => n.endsWith('.vue')).sort().map((f) => {
    const src = templateOf(readFileSync(path.join(dir, f), 'utf8'))
    compSrc[f.replace(/\.vue$/, '')] = src
    return { label: `src/components/${f}`, src }
  })
}

// 切片里直接引用的卡片正文组件（只认 self-closing 的 PascalCase 标签，避免把 <video> 之类
// 原生标签当成组件）。卡外壳留在视图、正文搬进组件后，卡内字段名就不在切片里了；
// 不按标签名取回组件源码，会静默丢词（搜「背景氛围」命中不了「设置页视觉」卡）。
//
// 组件里的卡片区间：按标签配对把每个 HTML 元素配对摘出来（只认原生标签；`<template>`
// 也参与配对，这样 Vue 里那层条件包裹能正确吞掉）。正则做不到配对，而 Vue 模板的元素嵌套
// 是严格配对的，所以按出现顺序压栈即可。
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse', 'stop', 'use'])
const isForeign = (s, i) => {
  const a = s.lastIndexOf('<script', i)
  const b = s.lastIndexOf('</script>', i)
  return a > b
}
function elementRanges(src) {
  const ranges = []
  const stack = []
  for (const m of src.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g)) {
    const [full, close, name, attrs] = m
    if (isForeign(src, m.index)) continue
    const lname = name.toLowerCase()
    if (close) {
      let k = stack.length - 1
      while (k >= 0 && stack[k].name !== lname) k--
      if (k < 0) continue
      while (stack.length > k + 1) stack.pop() // 未闭合的中间元素，直接丢弃
      const open = stack.pop()
      ranges.push({ name: lname, start: open.start, end: m.index + full.length, openEnd: open.openEnd, depth: stack.length })
      continue
    }
    if (attrs.trimEnd().endsWith('/') || VOID_TAGS.has(lname)) {
      ranges.push({ name: lname, start: m.index, end: m.index + full.length, openEnd: m.index + full.length, depth: stack.length })
      continue
    }
    stack.push({ name: lname, start: m.index, openEnd: m.index + full.length })
  }
  return ranges.sort((a, b) => a.start - b.start)
}

// 一组「最外层」区间：不被别的区间包含的那些
function outermost(ranges) {
  const out = []
  let end = -1
  for (const r of ranges) {
    if (r.start >= end) { out.push(r); end = r.end } else if (r.end > end) end = r.end
  }
  return out
}

// 卡片的正文范围：从锚点所在的 <section> 起，取它自己的开头与最外层结尾。
// 只取**模板部分**：<style> 里没有字段名，脚本里的中文也不是给用户看的。
//
// 为什么按收尾标签对齐而不是固定长度切片：卡片正文里经常嵌着 <template v-if> / <div v-if>
// 面板（如 NotifyView 的 <MailSettings> 只在 cfg.notifyMailOn 为真时挂载），固定长度切片会把
// 后面别的卡的内容一起卷进来（历史上 window 卡就吞过 SMTP / 背景氛围），而按元素配对取到
// </section> 为止，卡边界就是元素边界，与模板结构天然一致。
function cardRange(src, anchorAt) {
  const ranges = elementRanges(src)
  // 锚点所在的 <section>：起点 ≤ 锚点、终点 > 锚点的最内层 section
  const sec = ranges.filter((r) => r.name === 'section' && r.start <= anchorAt && r.end > anchorAt).pop()
  if (!sec) return null
  const tops = outermost(ranges.filter((r) => r.start > sec.openEnd && r.end <= sec.end))
  return { from: sec.openEnd, to: tops.length ? tops[tops.length - 1].end : sec.end }
}

// 切片里引用的卡片正文组件（<PageVisualCard … />，只认 PascalCase 自闭合标签，避免把
// <video> 之类原生标签当成组件）：卡外壳留在视图、正文搬进组件后，卡内字段名就不在切片里了；
// 不按标签名取回组件源码，会静默丢词（搜「背景氛围」命中不了「设置页视觉」卡）。
// 组件里再嵌的组件（如 <MailSettings />、<DownloadBox />）属于另一张卡，整段丢弃（嵌套清空）。
const compSrc = {}
function compTexts(segment) {
  const out = []
  for (const m of segment.matchAll(/<([A-Z][A-Za-z0-9]*)\s[^>]*?\/>/g)) {
    const src = compSrc[m[1]]
    if (!src) continue
    let s = src
    for (const r of elementRanges(src)) {
      if (!/^[A-Z]/.test(r.name)) continue
      s = s.replace(src.slice(r.start, r.end), '')
    }
    out.push(s)
  }
  return out
}

// 原文 -> sanitizeCardText
function extractCardText(segment) {
  const raws = []
  const h = segment.match(/<h2[^>]*>([\s\S]*?)<\/h2>/)
  if (h) raws.push(h[1])
  const segs = [segment, ...compTexts(segment)]
  // 画廊类卡片（assetsSkins / assetsSounds 等）不用 h2，卡头是 <button class="fold-title">，
  // 内部还嵌着折叠箭头 span，一并剥掉
  for (const seg of segs)
    for (const m of seg.matchAll(/<button class="fold-title[^"]*"[^>]*>([\s\S]*?)<\/button>/g)) raws.push(m[1])
  // 卡内分区标题（h3.card-sub）：合并卡只剩一个卡头 h2，子块靠这些标题词保住检索命中
  for (const seg of segs)
    for (const m of seg.matchAll(/<h3[^>]*class="card-sub"[^>]*>([\s\S]*?)<\/h3>/g)) raws.push(m[1])
  for (const seg of segs)
    for (const m of seg.matchAll(/<span class="label[^"]*">([\s\S]*?)<\/span>/g)) raws.push(m[1])
  // 折中：抽「有检索价值的文本」—— h2 卡头 + label 字段名（会照着敲的措辞），且剥掉
  // 括号补充说明与引号（「音量（0–100%）」只需「音量」）。
  return raws
    .map((s) => s
      .replace(/<span[^>]*class="fold-caret[^"]*"[^>]*>[\s\S]*?<\/span>/g, '') // 折叠箭头（▾/▸）纯装饰
      .replace(/<span[^>]*class="caret[^"]*"[^>]*>[\s\S]*?<\/span>/g, '') // 整卡折叠（.card-toggle）的箭头，同上
      // 收起态摘要（.card-sum）：纯插值的单行摘要（如「已导入 {{n}} / {{m}} 个槽位」）剥掉 ——
      // 去掉 {{}} 后只剩「已导入 / 个槽位」这种残句，纯噪声。
      // 内嵌 <template> 的条件兜底文案（「点击展开诊断」）含标签，不匹配，保留下来可搜
      .replace(/<span[^>]*class="card-sum[^"]*"[^>]*>[^<]*<\/span>/g, '')
      .replace(/<[^>]+>/g, '')
      .replace(/\{\{[^}]*\}\}/g, '')
      .replace(/（[^（）]*）/g, '')
      .replace(/\([^()]*\)/g, '')
      .replace(/[「」『』""'']/g, '')
      .replace(/\s+/g, ' ')
      .trim())
    .filter((s) => s.length >= 2)
}

// 逐文件、逐卡提取（files: [{ label, src }]）。
// 切片按「锚点所在 <section> 的首尾标签」对齐（见 cardRange）：一张卡的正文就是它 section
// 的完整内容，不会卷进相邻的卡。每个文件单独跑，不拼成一根大串 —— 拼起来后错位切片会
// 一路接到别的视图。
function extractAll(files, fileLabel) {
  let hit = 0
  const out = {}
  for (const f of files) {
    const noComment = f.src.replace(/<!--[\s\S]*?-->/g, '')
    for (const m of noComment.matchAll(/<section\b[^>]*>/g)) {
      const km = m[0].match(/data-search="([A-Za-z0-9_]+)"/)
      if (!km) continue // 合并卡这类「有卡头但不带 data-search」的容器只为分隔卡片，不当卡
      hit++
      const key = km[1]
      if (out[key]) continue
      const r = cardRange(noComment, m.index)
      if (!r) throw new Error(`${f.label}: 卡「${key}」找不到配对的 </section>，模板可能不完整`)
      const texts = extractCardText(noComment.slice(r.from, r.to))
      if (!texts.length) throw new Error(`${f.label}: 卡「${key}」没提取到任何文本，解析规则可疑`)
      out[key] = [...new Set(texts)]
    }
  }
  if (!hit) throw new Error(`${fileLabel}: 没匹配到任何 data-search 卡片锚点，解析规则可能已失效`)
  return out
}

// 生成 TS 产物（Record<key, 文本串>），与 SEARCH_INDEX 的 key 集合做一致性校验
function buildIndex() {
  // App.vue 也只取 <template>：<script> 里的中文是 import 注释，剥标签后会变成「字段名」
  // 串进第一张切片（历史上 window 卡就因此吃到了「SMTP 服务器端口」）
  const appSrc = templateOf(read(APP))
  // 每个文件一段（不拼串）：卡片切片按文件对齐，见 extractAll / fsReadViews 的注释。
  // views/ 与 components/ 只在真实仓库追加（异步组件 AccelView、DshCard 里的 dshMarket 卡
  // 各自带着锚点）；样本注入时单一文件即完整样本
  const files = [{ label: path.relative(root, APP), src: appSrc }]
  if (!process.env.GSI_APP) {
    try {
      files.push(...fsReadViews())
    } catch {} // views 目录不存在时跳过
    try {
      files.push(...fsReadComponents())
    } catch {} // components 目录不存在时跳过
  }
  const cards = extractAll(files, path.relative(root, APP))

  // 与 SEARCH_INDEX 对齐：从 constants/display.ts 抠出 `export const SEARCH_INDEX = {...}` 的键集合
  // （SEARCH_INDEX 已从 App.vue 移至 constants/display.ts，供 DisplayManager.vue 等组件共享）
  const displaySrc = read(DISPLAY_CONST)
  const block = displaySrc.match(/export const SEARCH_INDEX[^=]*=\s*\{([\s\S]*?)\n\}/)
  if (!block) throw new Error('constants/display.ts 里找不到 SEARCH_INDEX 定义')
  const indexKeys = new Set()
  for (const m of block[1].matchAll(/^\s{2}([A-Za-z0-9_]+):\s*\{/gm)) indexKeys.add(m[1])
  // GSI_MIN_KEYS：样本仓库只造几个键，放宽「解析出过少键 = 解析规则失效」的护栏阈值
  // （与 check-dead-settings 的 CDS_MIN_KEYS 同思路）
  const MIN_KEYS = Number(process.env.GSI_MIN_KEYS) || 10
  if (indexKeys.size < MIN_KEYS) throw new Error(`SEARCH_INDEX 只解析出 ${indexKeys.size} 个键，解析规则可疑`)

  const cardKeys = new Set(Object.keys(cards))
  const missingInIndex = [...cardKeys].filter((k) => !indexKeys.has(k))
  const missingInCards = [...indexKeys].filter((k) => !cardKeys.has(k))
  const problems = []
  if (missingInIndex.length) problems.push(`模板有 data-search 但 SEARCH_INDEX 未登记：${missingInIndex.join(', ')}`)
  if (missingInCards.length) problems.push(`SEARCH_INDEX 登记了但模板没有对应卡片：${missingInCards.join(', ')}`)
  if (problems.length) throw new Error(problems.join('\n'))

  // 输出 Record<key, 归一化文本串>；固定 key 顺序（按 SEARCH_INDEX 声明序）减少 git 噪声
  const lines = [...indexKeys].map((k) => `  ${k}: ${JSON.stringify(norm(cards[k].join(' ')))},`)
  const banner = '// 由 scripts/gen-search-index.mjs 自动生成 —— DO NOT EDIT。\n' +
    '// 来源：App.vue + views/*.vue 模板里每张卡片（data-search 锚点）的可见文本（h2 卡头 + label 字段名），\n' +
    '// 已做归一化（小写 + 删空白）。模板改动后由 prebuild 重新生成；手改会被 --check 拦下。\n'
  return banner + 'export const CARD_TEXT: Record<string, string> = {\n' + lines.join('\n') + '\n}\n'
}

const generated = buildIndex()

if (argCheck) {
  let existing = ''
  try {
    existing = read(OUT)
  } catch {} // 首次运行还没有产物，视为不一致
  if (existing !== generated) {
    console.error('[gen-search-index] src/search-index.gen.ts 已过期（模板改了但没重新生成索引）。请运行：node scripts/gen-search-index.mjs')
    process.exit(1)
  }
  console.log('[gen-search-index] 索引与模板一致')
} else {
  writeFileSync(OUT, generated, 'utf8')
  console.log(`[gen-search-index] 已写入 ${path.relative(root, OUT)}`)
}
