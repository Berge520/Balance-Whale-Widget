/*
 * path-ticket.js 的回归测试（node --test，零依赖）
 *
 * 这个模块是 uTools 审核「渲染层传路径 → 宿主读文件」那条意见的整改支点：
 * 页面从此只能回传票号，票由宿主在 pick 时登记。所以这里必须钉住四条边界 ——
 *   · 票只能用一次（第二次拿到空，堵掉「重放同一张票反复读文件」）
 *   · 票不能跨用途用（media 的票不能喂给 skin 导入）
 *   · 空票号 / 空路径 / 空 kind 一律不登记（不能出现「人人可用的通票」）
 *   · 超时票作废
 *
 * path-ticket.js 零依赖（不 require log / utools），本文件不挂桩即可跑。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadLib } from './helpers/lib.mjs'

const ticket = loadLib('path-ticket')

test('投票 → 取回同一条路径，且只能用一次', () => {
  ticket.reset()
  const tk = ticket.issue('media', 'C:\\tmp\\a.png')
  assert.ok(tk)
  assert.equal(ticket.consume('media', tk), 'C:\\tmp\\a.png')
  // 重放必须失败 —— 否则页面把票存下来就能反复读同一个文件
  assert.equal(ticket.consume('media', tk), '')
})

test('票不能跨用途使用', () => {
  ticket.reset()
  const tk = ticket.issue('media', 'C:\\tmp\\a.png')
  assert.equal(ticket.consume('skin', tk), '')
  // 用错用途也要作废，避免「试遍所有用途」猜中
  assert.equal(ticket.consume('media', tk), '')
})

test('空路径 / 空用途 / 空票号不登记', () => {
  ticket.reset()
  assert.equal(ticket.issue('media', ''), '')
  assert.equal(ticket.issue('', 'C:\\tmp\\a.png'), '')
  assert.equal(ticket.consume('media', ''), '')
  assert.equal(ticket.consume('media', 'not-a-ticket'), '')
})

test('超时票作废', () => {
  ticket.reset()
  const tk = ticket.issue('skin', 'C:\\tmp\\b.gif')
  // 直接改登记时间模拟超时（模块不留后门，这里用真实时间戳推算）
  const realNow = Date.now
  try {
    Date.now = () => realNow() + ticket.TTL_MS + 1
    assert.equal(ticket.consume('skin', tk), '')
  } finally {
    Date.now = realNow
  }
})

test('票池有上限，最旧的会被挤掉', () => {
  ticket.reset()
  const tokens = []
  for (let i = 0; i < ticket.MAX_TICKETS + 3; i++) tokens.push(ticket.issue('media', 'C:\\tmp\\' + i + '.png'))
  // 最早的几张已被淘汰
  assert.equal(ticket.consume('media', tokens[0]), '')
  // 最后一张一定还在
  assert.equal(ticket.consume('media', tokens[tokens.length - 1]), 'C:\\tmp\\' + (tokens.length - 1) + '.png')
})

test('过期票不占名额：清掉一堆过期票后，新票不会被挤掉', () => {
  // 用户反复点「选文件」又取消，票会堆到上限；若只在 consume 时判过期、
  // 不先清理就把新票按「超量淘汰最旧」挤掉，就会出现「刚选的文件导入说票无效」。
  ticket.reset()
  const realNow = Date.now
  const t0 = realNow()
  try {
    Date.now = () => t0
    const stale = []
    for (let i = 0; i < ticket.MAX_TICKETS; i++) stale.push(ticket.issue('media', 'C:\\old\\' + i + '.png'))
    // 全部过期后再投一张新票
    Date.now = () => t0 + ticket.TTL_MS + 1
    const fresh = ticket.issue('media', 'C:\\new.png')
    assert.equal(ticket.consume('media', fresh), 'C:\\new.png')
    // 过期票无论清没清干净都必须取不回
    for (const t of stale) assert.equal(ticket.consume('media', t), '')
  } finally {
    Date.now = realNow
  }
})

// 持久票：dsh 的 Node.js 目录要跨多轮「选目录 → 保存配置」一直用，不能被一次性票的语义污染
test('持久票可取多次，且 consume 一律读不到', () => {
  ticket.reset()
  const tk = ticket.issuePersistent('dsh-node', 'C:\\Program Files\\nodejs')
  assert.ok(tk)
  // 可重复读（用户多次保存配置、重启插件后重新提交都要还原成同一个目录）
  assert.equal(ticket.resolvePersistent('dsh-node', tk), 'C:\\Program Files\\nodejs')
  assert.equal(ticket.resolvePersistent('dsh-node', tk), 'C:\\Program Files\\nodejs')
  // 一次性票的通道必须拒绝持久票 —— 否则素材导入传一张持久票就能读任意目录
  assert.equal(ticket.consume('dsh-node', tk), '')
  // 上一条 consume 也不该把持久票吃掉
  assert.equal(ticket.resolvePersistent('dsh-node', tk), 'C:\\Program Files\\nodejs')
  ticket.reset()
})

test('持久票不被 TTL 裁掉，但一次性票照常过期', () => {
  ticket.reset()
  const realNow = Date.now
  const t0 = realNow()
  try {
    Date.now = () => t0
    const keep = ticket.issuePersistent('dsh-node', 'D:\\nodejs')
    const once = ticket.issue('media', 'C:\\tmp\\a.png')
    Date.now = () => t0 + ticket.TTL_MS + 1
    assert.equal(ticket.resolvePersistent('dsh-node', keep), 'D:\\nodejs')
    assert.equal(ticket.consume('media', once), '')
  } finally {
    Date.now = realNow
    ticket.reset()
  }
})

test('持久票同样按用途隔离，伪造票号返回空', () => {
  ticket.reset()
  const tk = ticket.issuePersistent('dsh-node', 'D:\\nodejs')
  assert.equal(ticket.resolvePersistent('skin', tk), '')
  assert.equal(ticket.resolvePersistent('dsh-node', tk), 'D:\\nodejs')
  assert.equal(ticket.resolvePersistent('dsh-node', 'pp-forged'), '')
  // 拿一次性票去 resolvePersistent 也不行
  const once = ticket.issue('dsh-node', 'C:\\tmp')
  assert.equal(ticket.resolvePersistent('dsh-node', once), '')
  // 空参数不登记
  assert.equal(ticket.issuePersistent('', 'D:\\nodejs'), '')
  assert.equal(ticket.issuePersistent('dsh-node', ''), '')
  ticket.reset()
})
