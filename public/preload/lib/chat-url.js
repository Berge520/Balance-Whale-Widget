/**
 * DeepSeek 对话页 URL 拼装（纯函数，零依赖，单一源）。
 *
 * 两处要同一套规则 ——
 *   ① 挂件菜单「对话页」按钮（页面侧 public/floating-ds-menu.js，IIFE 不能 require）；
 *   ② 「选中文字快速搜索」（宿主侧 lib/quick-search.js，把用户文本拼成 q）。
 * 本文件是唯一实现：宿主 require 它；挂件页经构建期 esbuild 打成 dist/chat-url-core.js
 * （全局 window.ChatUrlCore，与 offwork-core.js 同构）复用同一份源码 —— 不再各写一份靠测试比对。
 * 本文件不设额外截断/规整（长度上限放在调用方 quick-search.js 的 MAX_QUERY_LEN）。
 *
 * ⚠️ 这些参数（q / search / thinking / m / autosend）来自社区逆向与实测总结，**不是官方公开 API**，
 * 网页版改版就可能失效 —— 所以本文件不硬编码任何参数名，只做「把用户给的值塞进 URL」这一件事。
 *
 * 依赖方向：零依赖（连 log 都不引），可无桩单测。
 */

// 内置默认地址：与「问答页」能力之前完全一致
const DEFAULT_CHAT_URL = 'https://chat.deepseek.com/'

/**
 * 把「用户设的地址 + 要搜的文本」拼成最终要打开的网址。
 *
 * 规则（按顺序，与页面侧逐字一致）：
 *   1. 地址留空 → 内置默认地址；填了但**不是 http(s)** → 同样回落默认
 *      （宿主 open-web 那侧还会再校验一次 http(s)，这里先挡是为了不让「填错」变成「点了没反应」）
 *   2. 文本非空 → 覆盖 q 参数（不追加第二个 q：同名参数的服务端取哪个不可控）
 *   3. 其余参数原样保留、顺序不动 —— 用户怎么填就怎么发，插件不猜他的意图
 * @param {string} url 用户设的地址（可能为空 / 含参数）
 * @param {string} prompt 要搜的文本（可能为空）
 * @returns {string} 可交给内置浏览器打开的 http(s) 地址
 */
function buildChatUrl(url, prompt) {
  let base = String(url || '').trim()
  if (!/^https?:\/\//i.test(base)) base = DEFAULT_CHAT_URL
  const q = String(prompt || '').trim()
  if (!q) return base
  let u
  try {
    u = new URL(base)
  } catch (err) {
    // 连 URL 都构造不出来（地址里混了非法字符）：退成最朴素的拼接，至少别把文本丢掉。
    // 分隔符按「已有 query 就补 &」判，避免出现两个 ?
    return base + (base.indexOf('?') >= 0 ? '&' : '?') + 'q=' + encodeURIComponent(q)
  }
  u.searchParams.set('q', q)
  return u.toString()
}

module.exports = { buildChatUrl, DEFAULT_CHAT_URL }
