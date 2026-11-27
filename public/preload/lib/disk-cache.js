// public/preload/lib/disk-cache.js
/*
 * 派生缓存的统一落盘位置（CommonJS）。
 *
 * 为什么要有这个模块：uTools 审核 1.16.0 指出「插件把派生缓存写进了 utools.dbStorage」。
 * dbStorage 是**同步用的文档库**，塞缓存（市场目录、诊断结果、用量聚合……）会随数据量
 * 拖慢每次 getItem，也会被同步机制当正式数据处理。派生缓存正确的位置是**本地磁盘**：
 * 丢了随时可重建，不参与同步，不占文档库。
 *
 * 落点复用 data-dir.js 的 dataDir('cache')，与素材目录同一套兜底链
 * （userData → getPluginLocalDataPath → 系统临时目录并 logErr）。
 *
 * 设计口径：
 *   · 名字只允许 [a-z0-9-]（由调用方给常量），落盘文件固定 <name>.json
 *   · 读失败 / 解析失败 / 结构不是对象 —— 一律当「没有缓存」，不抛；**解析失败顺手删文件**
 *     （坏缓存永远修不好，留着只会每次启动白解析一次），并 logErr 留一条痕迹
 *   · 写失败只 logErr：缓存写不进去不影响功能，不能让用户因为磁盘只读而用不了插件
 *   · 原子写（复用 util.writeFileAtomicSync），避免进程被杀时留下半份 JSON
 *   · 旧数据迁移由调用方在自己模块里做（各自知道旧键名与结构），本模块只管新落点
 */
const fs = require('fs')
const path = require('path')
const { logErr } = require('./log')
const { writeFileAtomicSync } = require('./util')
const { dataDir } = require('./data-dir')

const CACHE_SUB = 'cache'
// 单个缓存文件上限：市场目录最大，实测几十 KB；超过 8MB 视为异常（不读，避免把内存打爆）
const MAX_BYTES = 8 * 1024 * 1024

function dir() {
  return dataDir(CACHE_SUB)
}

function ensureDir() {
  try {
    fs.mkdirSync(dir(), { recursive: true })
    return true
  } catch (err) {
    logErr('[whale][cache] 建缓存目录失败', err && err.message)
    return false
  }
}

function fileOf(name) {
  const n = String(name || '')
  if (!/^[a-z0-9-]{1,40}$/.test(n)) return ''
  return path.join(dir(), n + '.json')
}

// 读缓存：拿不到 / 读坏了 / 不是对象 一律返回 null（缓存缺失是正常分支，不写日志）。
// 但**读坏了要顺手删掉**：坏文件（半份 JSON / 被外部改乱）留着只会让每次启动都白解析一次，
// 且永远修不好；删掉后下一次 writeCache 就能写回干净版本。这条留痕是排障唯一的线索
// （文件不存在是常态、不记；存在却解析不出来才记）。
function readCache(name) {
  const file = fileOf(name)
  if (!file) return null
  let text = ''
  try {
    const st = fs.statSync(file)
    if (!st.size || st.size > MAX_BYTES) return null
    text = fs.readFileSync(file, 'utf8')
  } catch (err) {
    // ENOENT 是常态；其它（权限 / 占用）只可能偶发，不留痕也不会让功能坏掉
    return null
  }
  let obj = null
  try {
    obj = JSON.parse(text)
  } catch (err) {
    logErr('[whale][cache] 缓存已损坏，删除待重建', name, err && err.message)
    removeCache(name)
    return null
  }
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj
  // 结构不对（数组 / 标量）同样视为损坏：下次写会覆盖，这里不删也能自愈，只留痕
  logErr('[whale][cache] 缓存结构异常，已忽略', name)
  return null
}

// 写缓存：成功返回 true；失败只留日志（缓存写不进去不该阻断任何功能）
function writeCache(name, obj) {
  const file = fileOf(name)
  if (!file) return false
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false
  if (!ensureDir()) return false
  let text = ''
  try {
    text = JSON.stringify(obj)
  } catch (err) {
    logErr('[whale][cache] 序列化缓存失败', name, err && err.message)
    return false
  }
  // 单个缓存超上限时放弃落盘（多半是调用方塞了不该塞的东西，让它下次重建）
  if (text.length > MAX_BYTES) {
    logErr('[whale][cache] 缓存超过上限，已放弃落盘', name, String(text.length))
    return false
  }
  const w = writeFileAtomicSync(file, text, 'utf8')
  if (!w.ok) {
    logErr('[whale][cache] 写缓存失败', name, w.error)
    return false
  }
  return true
}

// 删缓存：用于「清除数据」与旧键清理，文件本来不存在也算成功
function removeCache(name) {
  const file = fileOf(name)
  if (!file) return false
  try {
    fs.unlinkSync(file)
    return true
  } catch (err) {
    return !err || err.code === 'ENOENT'
  }
}

module.exports = { dir, readCache, writeCache, removeCache, MAX_BYTES }
