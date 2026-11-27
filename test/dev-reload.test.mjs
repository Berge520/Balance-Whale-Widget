import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { createRequire } from 'node:module'
import { withStub } from './helpers/lib.mjs'

const require = createRequire(import.meta.url)
const mod = require('../public/preload/dev-reload.js')

function fakeFs() {
  const watchers = []
  return {
    watchers,
    existsSync: () => true,
    watch(dir, options, listener) {
      const watcher = {
        dir,
        options,
        listener,
        handlers: {},
        closed: false,
        on(event, handler) {
          this.handlers[event] = handler
          return this
        },
        emit(event, value) {
          this.handlers[event]?.(value)
        },
        close() { this.closed = true },
      }
      watchers.push(watcher)
      return watcher
    },
  }
}

function fakeTimers() {
  let nextId = 0
  const jobs = new Map()
  return {
    jobs,
    setTimer(fn, delay) {
      const id = ++nextId
      jobs.set(id, { fn, delay })
      return id
    },
    clearTimer(id) { jobs.delete(id) },
    runNext() {
      const first = jobs.entries().next().value
      if (!first) return false
      jobs.delete(first[0])
      first[1].fn()
      return true
    },
  }
}

test('非开发环境不创建监听器', () => {
  const fsStub = fakeFs()
  const cleanup = withStub({ utools: { isDev: () => false } }, () => mod.startDevReload({
    scope: 'settings',
    deps: { fs: fsStub },
  }))
  assert.equal(cleanup, null)
  assert.equal(fsStub.watchers.length, 0)
})

test('缓存清理只删除 preload 目录内的键', () => {
  const root = path.resolve('public')
  const preload = path.join(root, 'preload')
  const cache = {
    [path.join(preload, 'services.js')]: {},
    [path.join(preload, 'lib', 'log.js')]: {},
    [path.join(root, 'preload-other', 'keep.js')]: {},
    [path.join(root, 'floating-page.js')]: {},
  }
  assert.equal(mod.clearPreloadCache(preload, cache), 2)
  assert.equal(Object.hasOwn(cache, path.join(preload, 'services.js')), false)
  assert.equal(Object.hasOwn(cache, path.join(preload, 'lib', 'log.js')), false)
  assert.equal(Object.hasOwn(cache, path.join(root, 'preload-other', 'keep.js')), true)
  assert.equal(Object.hasOwn(cache, path.join(root, 'floating-page.js')), true)
})

test('事件路由区分设置页与挂件资源', () => {
  assert.equal(mod.isRelevantChange('settings', 'preload/lib/log.js'), true)
  assert.equal(mod.isRelevantChange('widget', 'preload/floating.js'), true)
  assert.equal(mod.isRelevantChange('settings', 'floating-page.js'), false)
  assert.equal(mod.isRelevantChange('settings', 'index.html'), false)
  assert.equal(mod.isRelevantChange('settings', 'plugin.json'), false)
  assert.equal(mod.isRelevantChange('widget', 'resources/thumbs/a.webp'), false)
  assert.equal(mod.isRelevantChange('settings', 'resources/thumbs/a.webp'), true)
  assert.equal(mod.isRelevantChange('widget', 'floating-page.js'), true)
  assert.equal(mod.isRelevantChange('settings', 'whale/a.mp3'), true)
  assert.equal(mod.isRelevantChange('widget', 'whale/a.mp3'), true)
})

test('重复事件防抖，清缓存后只重载一次', () => {
  const fsStub = fakeFs()
  const timers = fakeTimers()
  const cache = { [path.resolve('public/preload/services.js')]: {} }
  let reloads = 0
  const cleanup = withStub({ utools: { isDev: () => true } }, () => mod.startDevReload({
    scope: 'settings',
    log: () => {},
    logErr: () => {},
    deps: {
      fs: fsStub,
      cache,
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
      reload: () => { reloads++ },
      onPageHide: () => {},
    },
  }))
  assert.equal(typeof cleanup, 'function')
  const preloadWatcher = fsStub.watchers.find((watcher) => watcher.dir.endsWith('preload'))
  assert.ok(preloadWatcher)
  preloadWatcher.listener('change', 'lib/log.js')
  preloadWatcher.listener('change', 'lib/log.js')
  assert.equal(timers.jobs.size, 1)
  assert.equal(reloads, 0)
  assert.equal(timers.runNext(), true)
  assert.equal(reloads, 1)
  assert.equal(Object.keys(cache).length, 0)
  cleanup()
})

test('监听运行时错误只记录日志', () => {
  const fsStub = fakeFs()
  const errors = []
  withStub({ utools: { isDev: () => true } }, () => mod.startDevReload({
    scope: 'settings',
    log: () => {},
    logErr: (...args) => errors.push(args),
    deps: { fs: fsStub, onPageHide: () => {} },
  }))
  const watcher = fsStub.watchers[0]
  assert.doesNotThrow(() => watcher.emit('error', new Error('watch failed')))
  assert.equal(errors.length, 1)
  assert.match(errors[0][0], /文件监听失败/)
})

test('cleanup 关闭全部监听器并清除未执行定时器', () => {
  const fsStub = fakeFs()
  const timers = fakeTimers()
  const cleanup = withStub({ utools: { isDev: () => true } }, () => mod.startDevReload({
    scope: 'widget',
    log: () => {},
    logErr: () => {},
    deps: {
      fs: fsStub,
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
      reload: () => {},
      onPageHide: () => {},
    },
  }))
  const widgetWatcher = fsStub.watchers.find((watcher) => watcher.dir.endsWith('public'))
  assert.ok(widgetWatcher)
  widgetWatcher.listener('change', 'floating-page.js')
  assert.equal(timers.jobs.size, 1)
  cleanup()
  assert.equal(timers.jobs.size, 0)
  assert.equal(fsStub.watchers.every((watcher) => watcher.closed), true)
  widgetWatcher.listener('change', 'floating-page.js')
  assert.equal(timers.jobs.size, 0)
  cleanup()
})
