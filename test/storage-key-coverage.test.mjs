/*
 * 存储键覆盖对账（node --test）
 *
 * constants.js 的 K 表是存储键的**唯一登记处**。新增一个键时最容易漏的两处是：
 *   1) 设置页「清除数据」—— clearAllData 里没有对应分支，用户以为清干净了，实际还留着一份；
 *   2) 备份 —— 该进备份的用户数据没进，换机就丢（或反过来，易失状态被塞进了备份）。
 * 本测试以 K 为基准逐键对账，要求每个键**明确归类**到下面某一张表里；
 * 新增键却没归类 → 测试直接失败，逼人当场决定「它属于哪一类、要不要清、要不要备份」。
 *
 * 归类口径（v1.17.0 现状核对）：
 *   clearOnly      —— 只被 clearAllData 覆盖（用户数据 / 缓存），不进备份
 *   backup         —— 进备份，且被 clearAllData 覆盖
 *   clearNoBackup  —— 见 clearOnly 的说明：本清单即前一类，合并表述见下
 *   neither        —— 既不进备份、也不由 clearAllData 清（运行时瞬态 / 偏好 / 按项另行处理）
 * 任一类为空也允许 —— 对账只要求「每个键都被显式归类」。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadLib } from './helpers/lib.mjs'

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const { K } = loadLib('constants')

// ── 三类归类 ──
// 用户数据：进备份，也由 clearAllData 清
const BACKUP_AND_CLEAR = [
  K.config, K.ledger, K.todo, K.focus, K.timer, K.cnHolidays,
]
// 只在「清除数据」里出现，不进备份
const CLEAR_ONLY = [
  K.win,           // 窗口锚点：clearAllData 的 window 项；备份另有一份（见 backup.js readAnchor），故此处仍需归类
]
// 既不进备份、也不由 clearAllData 直接删（要么运行时瞬态，要么按项另行处理，要么本身就是「清除」的对象）
const NEITHER = [
  K.secrets,                // 加密凭据：clearAllData 的 secrets 项另走 dbCryptoStorage
  K.mailFailAt,             // 纯运行时节流标记，禁进备份；clearAllData 不清（无意义，发送成功即删）
  K.dshAutoRefreshVersions, // 设置页侧偏好；clearAllData 的 window 项会单独删（settings.js）
  K.sounds,                 // clearAllData 的 sounds 项由 sounds.clearAll() 删；备份不带
  K.skins,                  // 同上（skins.clearAll()）
  K.bubbles,                // clearAllData 的 bubbles / bubble 项由 bubbles.clearAll() 删；备份走 exportItems
  K.media,                  // clearAllData 的 media 项由 media.clearAll() 删；备份不带
]
// 已废弃的派生缓存键（v1.17.0 迁到 disk-cache）：K 里只**留名不留用**，
// 唯一用途是让 legacy-cache-purge.js 删旧数据；已由该模块在启动时清理，故不进备份、不走 clearAllData
const LEGACY_DERIVED = [
  K.models, K.codex, K.dshUsage, K.dshDiagnose, K.dshDump, K.dshMarket, K.taskbar,
]

test('K 表里每个键都被显式归类（新增键必须当场决定「清不清 / 备不备份」）', () => {
  const all = Object.values(K)
  const buckets = { BACKUP_AND_CLEAR, CLEAR_ONLY, NEITHER, LEGACY_DERIVED }
  for (const [name, arr] of Object.entries(buckets)) {
    const dup = arr.filter((k, i) => arr.indexOf(k) !== i)
    assert.equal(dup.length, 0, `${name} 里有重复项：${dup.join(', ')}`)
  }
  const classified = new Set([...BACKUP_AND_CLEAR, ...CLEAR_ONLY, ...NEITHER, ...LEGACY_DERIVED])
  const missing = all.filter((k) => !classified.has(k))
  assert.deepEqual(missing, [], `以下键未归类（请加进本测试的某一张表）：${missing.join(', ')}`)
  const extra = [...classified].filter((k) => !all.includes(k))
  assert.deepEqual(extra, [], `以下键已不在 K 表里，应从归类表删除：${extra.join(', ')}`)
})

test('clearAllData 的源码里确实清掉了这些 K 键（直删或经对应 clearAll()）', () => {
  // 实现已沉到 settings/clear-data.js（P1 宿主切面），装配层只留一行转发 —— 对账读域模块
  const src = fs.readFileSync(path.join(ROOT, 'public/preload/lib/settings/clear-data.js'), 'utf8')
  const start = src.indexOf('function clearAllData(opts) {')
  assert.ok(start > 0, 'settings/clear-data.js 里找不到 clearAllData，本对账需要更新锚点')
  const body = src.slice(start, src.indexOf('\n  return {', start))
  // 每个键给出「直接删它」的源码片段；有的键是经封装函数删的，hint 即那处调用
  for (const [key, hints] of Object.entries({
    [K.config]: ['K.config'],
    [K.ledger]: ['K.ledger'],
    [K.win]: ['K.win'],
    [K.secrets]: ['K.secrets'],
    [K.todo]: ['clearTodo()'],
    [K.focus]: ['clearFocus()'],
    [K.cnHolidays]: ['holidays.clear()'],
    [K.sounds]: ['sounds.clearAll()'],
    [K.skins]: ['skins.clearAll()'],
    [K.bubbles]: ['bubbles.clearAll()'],
    [K.media]: ['media.clearAll()'],
    [K.dshAutoRefreshVersions]: ['K.dshAutoRefreshVersions'],
  })) {
    assert.ok(hints.some((h) => body.includes(h)), `${key} 没在 clearAllData 里被清掉（期望出现下列任一：${hints.join(' / ')}）`)
  }
})

test('备份里带上了应进备份的用户数据（exportBackup 的 data 字段齐全）', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/preload/lib/backup.js'), 'utf8')
  const start = src.indexOf('function exportBackup(opts) {')
  assert.ok(start > 0, 'backup.js 里找不到 exportBackup')
  const body = src.slice(start, src.indexOf('\n// ── 选择备份文件', start) || src.length)
  for (const [field, hint] of [
    ['config', 'stripDshKeys(readConfig())'], ['ledger', 'readLedger()'], ['window', 'readAnchor()'],
    ['timer', 'readTimer()'], ['holidays', 'holidays.snapshot()'], ['todo', 'readTodo()'], ['focus', 'readFocus()'],
  ]) {
    assert.ok(body.includes(`${field}:`) && body.includes(hint), `exportBackup 的 data 缺少 ${field}（期望含 ${hint}）`)
  }
})
