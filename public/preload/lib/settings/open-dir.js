/*
 * 「在文件管理器里打开素材目录」（P1 宿主切面第三十域）。
 *
 * uTools 审核 1.16.0：入参从「任意路径」收紧成枚举键，绝对路径由这里按 key 现算 ——
 * 页面只能点名要打开哪一类目录，不能传路径，避免被当成任意文件打开器。
 *
 * 依赖都是素材叶子（skins / sounds / bubbles / media / disk-cache）与日志路径，
 * 它们本来就在装配层顶层 require，故域内直接 require 不改变求值时机。
 */
const path = require('path')
const { logErr, logPath } = require('../log')
const skins = require('../skins')
const sounds = require('../sounds')
const bubbles = require('../bubbles')
const media = require('../media')
const diskCache = require('../disk-cache')

// shellOpenPath 包装。空路径必须先拦：会打开默认位置，看着像成功实则没定位到
function shellOpen(p, tag) {
  if (!p) return { ok: false, path: '' }
  try { utools.shellOpenPath(p); return { ok: true, path: p } } catch (err) { logErr('[whale][shell] 打开失败', tag, err && err.message); return { ok: false, path: p } }
}

function openDir(key) {
  const dirs = {
    skins: () => skins.dir(), sounds: () => sounds.dir(), bubbles: () => bubbles.dir(),
    media: () => media.dir(), cache: () => diskCache.dir(),
    // 日志目录同样是「按 key 现算」的内部目录，页面传不进任意路径
    log: () => { const f = logPath(); return f ? path.dirname(f) : '' },
  }
  const pick = dirs[String(key || '')]
  if (!pick) return { ok: false, path: '' }
  let p = ''
  try { p = pick() || '' } catch (err) { logErr('[whale][shell] 取目录失败', String(key), err && err.message) }
  return shellOpen(p, String(key))
}

module.exports = { openDir }
