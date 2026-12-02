/*
 * 版本号单一来源同步脚本
 *
 * 以 package.json 的 version 为唯一真源，写入：
 *   - package-lock.json 的顶层 version 与 packages."" version（npm ci 会核这两处）
 *   - public/plugin.json 的 version
 *   - public/preload/lib/constants.js 的 PLUGIN_VERSION
 *
 * 由 npm run build 的 prebuild 钩子自动执行，避免四处手动同步遗漏导致更新检测失效
 * 或 npm ci 报锁文件与 package.json 不一致。也可手动执行：node scripts/sync-version.mjs
 *
 * 自检：test/sync-version.test.mjs 用临时目录逐处钉死「干净不改 / 漂移全改 / 缺字段报错」。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const ROOT = path.resolve(path.dirname(SELF), '..')

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

// 保留原文件换行风格，避免 Windows/CI 之间整文件 diff
function writeJsonLike(file, raw, obj) {
  const eol = raw.includes('\r\n') ? '\r\n' : '\n'
  fs.writeFileSync(file, JSON.stringify(obj, null, 2).split('\n').join(eol) + eol, 'utf8')
}

export function syncVersion({ root = ROOT } = {}) {
  const version = readJson(path.join(root, 'package.json')).version
  if (!version) throw new Error('package.json 缺少 version 字段')

  const changed = []

  // ── package-lock.json：顶层 + packages."" 两处 ──
  const lockPath = path.join(root, 'package-lock.json')
  const lockRaw = fs.readFileSync(lockPath, 'utf8')
  const lock = JSON.parse(lockRaw)
  if (!lock.packages || typeof lock.packages !== 'object' || !lock.packages['']) {
    throw new Error('package-lock.json 缺少 packages."" 节点')
  }
  if (lock.version === version && lock.packages[''].version === version) {
    console.log(`[sync-version] package-lock.json 已是 ${version}`)
  } else {
    lock.version = version
    lock.packages[''].version = version
    writeJsonLike(lockPath, lockRaw, lock)
    changed.push('package-lock.json')
    console.log(`[sync-version] package-lock.json -> ${version}`)
  }

  // ── public/plugin.json ──
  const pluginPath = path.join(root, 'public', 'plugin.json')
  const pluginRaw = fs.readFileSync(pluginPath, 'utf8')
  const plugin = JSON.parse(pluginRaw)
  if (plugin.version === version) {
    console.log(`[sync-version] plugin.json 已是 ${version}`)
  } else {
    plugin.version = version
    writeJsonLike(pluginPath, pluginRaw, plugin)
    changed.push('public/plugin.json')
    console.log(`[sync-version] plugin.json -> ${version}`)
  }

  // ── public/preload/lib/constants.js ──
  const servicesPath = path.join(root, 'public', 'preload', 'lib', 'constants.js')
  const servicesRaw = fs.readFileSync(servicesPath, 'utf8')
  const re = /(const PLUGIN_VERSION = ')([^']*)(')/
  const match = servicesRaw.match(re)
  if (!match) throw new Error('lib/constants.js 未找到 PLUGIN_VERSION 声明')
  if (match[2] === version) {
    console.log(`[sync-version] lib/constants.js 已是 ${version}`)
  } else {
    fs.writeFileSync(servicesPath, servicesRaw.replace(re, `$1${version}$3`), 'utf8')
    changed.push('public/preload/lib/constants.js')
    console.log(`[sync-version] lib/constants.js -> ${version}`)
  }

  return { version, changed }
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  try {
    syncVersion()
  } catch (e) {
    console.error(`[sync-version] ✗ ${e.message}`)
    process.exit(1)
  }
}
