// public/preload/lib/path-ticket.js
/*
 * 一次性路径票（CommonJS，纯函数叶，零依赖、可无桩单测）。
 *
 * 解决的是 uTools 审核「渲染层传入文件路径 → 宿主直接 copyFile 落盘」这条：
 * 素材导入是**两段式**（先 pick 拿预览 → 用户确认规格后再 import），第二段必须再告诉宿主
 * 「要用哪个文件」。让页面把路径原样回传，等于把「读任意文件」的能力交给了渲染层。
 *
 * 做法：pick 时由**宿主自己**拿到路径，登记成一张票（不落盘、只在本进程内），把票号交给页面；
 * import 时页面只回传票号，宿主按票取回路径并**立即作废**。页面依旧能完成两段式交互，
 * 但再也无法凭空构造一个路径让宿主去读。
 *
 * 为什么不直接把 import 并进 pick：形象导入要先拿文件内容去画 canvas 缩略图，
 * 缩略图是**页面**生成的（宿主没有 canvas），合并成一次调用就得把两份逻辑糊在一起。
 *
 * 过期与上限：票只在一次「选择 → 导入」的交互里有效，给 10 分钟足够，
 * 超过就当没这张票（页面要提示重新选择）；同时限制总量，避免反复 pick 不 import 时无限堆积。
 */
const TTL_MS = 10 * 60 * 1000
const MAX_TICKETS = 16

let seq = 0
// token -> { kind, path, at }
const tickets = new Map()

function prune(now) {
  for (const [token, t] of tickets) {
    if (now - t.at > TTL_MS) tickets.delete(token)
  }
  // 仍然超量时按登记顺序淘汰最旧的（Map 迭代顺序 = 插入顺序）
  while (tickets.size > MAX_TICKETS) {
    const oldest = tickets.keys().next()
    if (oldest.done) break
    tickets.delete(oldest.value)
  }
}

// 登记一张票，返回票号；kind 用来隔离用途（'media' / 'skin'），票不能跨用途使用
function issue(kind, filePath) {
  const p = String(filePath || '')
  if (!p) return ''
  const k = String(kind || '')
  if (!k) return ''
  const now = Date.now()
  prune(now)
  seq += 1
  const token = 'pt' + now.toString(36) + seq.toString(36)
  tickets.set(token, { kind: k, path: p, at: now })
  return token
}

// 消费一张票：命中且用途一致才返回路径，并把票作废（二次使用一律失败）
function consume(kind, token) {
  const tk = String(token || '')
  if (!tk) return ''
  const t = tickets.get(tk)
  if (!t) return ''
  tickets.delete(tk)
  if (t.kind !== String(kind || '')) return ''
  if (Date.now() - t.at > TTL_MS) return ''
  return t.path
}

// 仅供单测：清空票池与序号，避免用例之间互相影响
function reset() {
  tickets.clear()
  seq = 0
}

module.exports = { issue, consume, reset, TTL_MS, MAX_TICKETS }
