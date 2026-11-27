const fs = require('node:fs')
const path = require('node:path')

// 直接放在 public/preload 下；生产同步会排除此文件。
const PLUGIN_ROOT = path.resolve(__dirname, '..')
const SETTINGS_ROOT_FILES = new Set(['floating-bubble.css'])
const SETTINGS_RESOURCE_DIRS = ['whale', 'resources/thumbs', 'whale-pack/thumbs']
const WIDGET_RESOURCE_DIRS = ['whale']
const WIDGET_ROOT_FILE = /^(?:floating(?:-[\w-]+)?\.(?:html|js|css)|bubble-render\.js|offwork-core\.js)$/

function normalizeRelativePath(relativePath) {
  return String(relativePath || '').replace(/\\/g, '/').replace(/^\.\//, '')
}

function isRelevantChange(scope, relativePath) {
  const relative = normalizeRelativePath(relativePath)
  if (!relative) return false
  if (relative === 'preload' || relative.startsWith('preload/')) return true
  if (scope === 'settings') {
    if (SETTINGS_ROOT_FILES.has(relative)) return true
    return SETTINGS_RESOURCE_DIRS.some((dir) => relative.startsWith(dir + '/'))
  }
  if (scope === 'widget') {
    if (WIDGET_ROOT_FILE.test(relative)) return true
    return WIDGET_RESOURCE_DIRS.some((dir) => relative.startsWith(dir + '/'))
  }
  return false
}

function clearPreloadCache(preloadDir, cache = require.cache) {
  const prefix = path.resolve(preloadDir) + path.sep
  let removed = 0
  for (const key of Object.keys(cache)) {
    if (path.resolve(key).startsWith(prefix)) {
      delete cache[key]
      removed++
    }
  }
  return removed
}

function startDevReload({ scope, log = () => {}, logErr = () => {}, deps = {} }) {
  if (typeof utools === 'undefined' || typeof utools.isDev !== 'function' || !utools.isDev()) return null

  const fsMod = deps.fs || fs
  const pathMod = deps.path || path
  const distDir = deps.pluginRoot || PLUGIN_ROOT
  const preloadDir = deps.preloadDir || pathMod.join(distDir, 'preload')
  const cache = deps.cache || require.cache
  const watch = deps.watch || fsMod.watch
  const setTimer = deps.setTimer || setTimeout
  const clearTimer = deps.clearTimer || clearTimeout
  const reload = deps.reload || (() => window.location.reload())
  const watchers = []
  let timer = null
  let reason = ''
  let closed = false

  const schedule = (relativePath) => {
    if (closed) return
    reason = relativePath || '(unknown)'
    if (timer) clearTimer(timer)
    timer = setTimer(() => {
      timer = null
      if (closed) return
      try { clearPreloadCache(preloadDir, cache) } catch (err) {
        logErr('[whale][dev-reload] 清理 preload 缓存失败', err && err.message)
      }
      log('[whale][dev-reload] 重载页面', { scope, reason })
      try { reload() } catch (err) {
        logErr('[whale][dev-reload] 重载页面失败', err && err.message)
      }
    }, 250)
  }

  const watchDir = (relativeDir, recursive) => {
    const dir = pathMod.join(distDir, relativeDir)
    try {
      if (!fsMod.existsSync(dir)) return
      const watcher = watch(dir, { recursive }, (_event, filename) => {
        if (closed) return
        const name = filename == null ? '' : String(filename).replace(/\\/g, '/')
        const relative = relativeDir ? (name ? relativeDir + '/' + name : relativeDir) : name
        if (!name || isRelevantChange(scope, relative)) schedule(relative || relativeDir)
      })
      if (typeof watcher.on === 'function') {
        watcher.on('error', (err) => {
          if (!closed) logErr('[whale][dev-reload] 文件监听失败', { scope, relativeDir, error: err && err.message })
        })
      }
      watchers.push(watcher)
    } catch (err) {
      logErr('[whale][dev-reload] 创建监听失败', { scope, relativeDir, error: err && err.message })
    }
  }

  watchDir('preload', true)
  watchDir('', false)
  if (scope === 'settings') {
    for (const dir of SETTINGS_RESOURCE_DIRS) watchDir(dir, true)
  } else if (scope === 'widget') {
    for (const dir of WIDGET_RESOURCE_DIRS) watchDir(dir, true)
  }

  const cleanup = () => {
    if (closed) return
    closed = true
    if (timer) clearTimer(timer)
    timer = null
    for (const watcher of watchers) {
      try { watcher.close() } catch (err) {}
    }
  }
  const onPageHide = deps.onPageHide || ((callback) => {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', callback, { once: true })
    }
  })
  onPageHide(cleanup)
  return cleanup
}

module.exports = { isRelevantChange, clearPreloadCache, startDevReload }
