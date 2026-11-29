/**
 * 「选中的文字 → 内置浏览器快速搜索」（宿主侧执行者）。
 *
 * 触发方式（都对应 plugin.json 的 whale-search 功能，均 mainHide，不弹主窗）：
 *   ① **`over` 匹配指令**（主路径）：在任意应用选中文字 → 超级面板里出现「用 DeepSeek 搜索」；
 *      或直接在 uTools 搜索框**粘贴文本** → 候选里出现同一条。点它即进插件，payload 就是那段文本。
 *   ② 纯指令 / 全局快捷键：先 Ctrl+C 复制选中文字，再按快捷键 → 读系统剪贴板当文本。
 *      （uTools 没有「读当前选中文字」的 API，只有写剪贴板，所以这条路必须复制。）
 * 出口只有一个：按 dsChatUrl 的参数把文本拼成 q，交给内置浏览器（失败回落系统浏览器，
 * 窗口复用与连点保护都在 lib/open-web.js）。
 *
 * 依赖方向：log / store / chat-url / open-web（+ Electron clipboard）。不 require 回 services / ipc。
 */
const { log, logErr } = require('./log')
const { readConfig } = require('./store')
const { buildChatUrl } = require('./chat-url')
const { openUrlInBuiltin } = require('./open-web')

/**
 * 待搜文本上限（字符，非字节）。
 *
 * 为什么是 800 而不是更小：这个数直接决定「选一段话去问」好不好用 —— 300 时选一篇稍长的
 * 回复就被切成半截，用户看到的是「问题没问完」，比功能失效更难排查（真机反馈过）。
 * 为什么不无限大：中文经 URL 编码后每个字约 3 字节、约 9 个字符（`%E4%B8%A4`），
 * 800 字 ≈ 2400+ 字符的 URL；再加上地址本身，仍远在常见上限（服务端 8KB / 浏览器更长）之内。
 * ⚠️ 这个数必须与 public/plugin.json 里 over 指令的 `maxLength` 一致 —— 那边更小的话，
 *    超出部分的文本根本不会匹配出这个功能（超级面板里看不到它），本文件就无从兜底。
 */
const MAX_QUERY_LEN = 800

// 读系统剪贴板。preload 里能 require Electron 的 clipboard（见 utools-plugin-dev 的 preload.md）；
// 万一某版环境里拿不到，按「空文本」处理 —— 宁可不搜，也不要抛异常把整个进入流程打断
function readClipboardText() {
  try {
    const { clipboard } = require('electron')
    if (!clipboard || typeof clipboard.readText !== 'function') return ''
    return String(clipboard.readText() || '')
  } catch (err) {
    logErr('[whale][search] 读剪贴板失败', err && err.message)
    return ''
  }
}

// 写系统剪贴板：文本超上限时把**完整原文**留在这里，用户可直接粘进输入框接着用。
// 失败只留痕不抛 —— 剪贴板写不进去不该让「打开搜索」这一步跟着失败
function copyToClipboard(text) {
  try {
    if (typeof utools !== 'undefined' && utools && typeof utools.copyText === 'function') {
      utools.copyText(String(text || ''))
      return true
    }
    return false
  } catch (err) {
    logErr('[whale][search] 写剪贴板失败', err && err.message)
    return false
  }
}

// 从 regex 指令的 payload 里剥掉指令前缀。
// ⚠️ **只给 regex 用，不要用在 over 上**：over 的 payload 是用户原文，剥前缀会把
// 「搜索引擎的原理」这种正常内容吃掉一个「搜索」前缀，搜出来的东西完全不对。
// payload 口径在官方文档里是「匹配到的文本」，但项目实测（whale-todo）拿到的是完整输入行，
// 两种都可能 —— 故这里先按「剥前缀」试，剥不出东西就整段当文本用。
function stripCmdPrefix(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  const m = s.match(/^\s*(?:搜索|搜一下|搜|ask)\s+([\s\S]+)$/i)
  return m ? m[1].trim() : s
}

// 只做「压空白」：长文本里的换行 / 连续空格压成一个空格（搜索词不该带换行）
function collapse(text) {
  return String(text || '').replace(/\s+/g, ' ').trim()
}

// 收尾一步：压空白 + 截断。截断有没有发生，由调用方拿 pickRaw 前后的长度自己判
function cleanQuery(text) {
  return collapse(text).slice(0, MAX_QUERY_LEN)
}

/**
 * 取「未截断」的原始搜索文本（已压空白）。纯函数（剪贴板文本由调用方传入），便于单测。
 * @param {{type?: string, payload?: any}} action onPluginEnter 的 action
 * @param {string} clipText 调用方读到的剪贴板文本（只在②路径用到）
 * @returns {string} 压过空白的原始文本（可能超长，由 cleanQuery 截）
 */
function pickRaw(action, clipText) {
  const a = action || {}
  // ① over：任意文本，原文就是搜索词，**不许剥前缀**
  if (a.type === 'over') return collapse(a.payload)
  // 兼容线上可能残留的 regex 指令（旧版 plugin.json）：那时文本前面带指令前缀
  if (a.type === 'regex') return collapse(stripCmdPrefix(a.payload))
  // ② 纯指令 / 全局快捷键：只能取剪贴板
  return collapse(clipText)
}

/**
 * 从进入参数里取出「要搜的文本」（已按上限截断）。纯函数，便于单测。
 * @param {{type?: string, payload?: any}} action onPluginEnter 的 action
 * @param {string} clipText 调用方读到的剪贴板文本（只在②路径用到）
 * @returns {string} 清洗后的搜索词；空串表示没有可搜的内容
 */
function pickQuery(action, clipText) {
  return pickRaw(action, clipText).slice(0, MAX_QUERY_LEN)
}

/**
 * 执行一次「快速搜索」。
 * @param {{type?: string, payload?: any}} action onPluginEnter 的 action（只用到 type / payload）
 * @param {{cfg?: object, open?: Function, copy?: Function, readClip?: Function}} [deps]
 *   依赖注入口（生产不传，测试用来隔离存储 / 浏览器 / 剪贴板）
 * @returns {{ok: boolean, url?: string, query?: string, truncated?: boolean, copied?: boolean, reason?: string}}
 *   同步返回结论，便于日志与单测；打开浏览器本身是异步的（失败会回落系统浏览器并留痕）。
 *   `truncated` = 原文超过 MAX_QUERY_LEN、只发了前一段 —— 调用方**必须**提示用户，
 *   否则他看到的回答基于半截问题，会以为「AI 没看懂」而不是「我的话被切了」；
 *   同时完整原文会被塞进剪贴板（`copied` 为真），用户可直接粘进输入框接着用。
 */
function runQuickSearch(action, deps) {
  const d = deps || {}
  const readClip = typeof d.readClip === 'function' ? d.readClip : readClipboardText
  const copy = typeof d.copy === 'function' ? d.copy : copyToClipboard
  const open = typeof d.open === 'function' ? d.open : openUrlInBuiltin
  const cfg = d.cfg || readConfig()

  const raw = pickRaw(action, readClip())
  const query = raw.slice(0, MAX_QUERY_LEN)
  if (!query) {
    log('[whale][search] 没有可搜的文本，放弃')
    return { ok: false, reason: 'empty' }
  }
  const truncated = raw.length > MAX_QUERY_LEN
  // 截断时把完整原文放进剪贴板：只说「只发了前 800 字」是死路 —— 用户还得回去重新选中一次；
  // 留在剪贴板里他就能直接在对话页粘上剩下的大半段。先复制再开窗，开窗失败也不丢内容。
  const copied = truncated ? copy(raw) : false
  const url = buildChatUrl(cfg.dsChatUrl, query)
  log('[whale][search] 快速搜索', url, truncated ? '（原文 ' + raw.length + ' 字，已截断' + (copied ? '并复制全文' : '') + '）' : '')
  // 失败回落系统浏览器由 open-web 负责（并留痕）；这里只要「已发起」
  open(url)
  return { ok: true, url: url, query: query, truncated: truncated, copied: copied }
}

module.exports = { runQuickSearch, pickRaw, pickQuery, MAX_QUERY_LEN, cleanQuery, collapse, stripCmdPrefix }
