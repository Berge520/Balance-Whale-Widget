// test/dev-preload-wiring.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = (relative) => fs.readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8')

function afterBootLog(source) {
  const marker = source.includes('[whale][floating] preload 已加载')
    ? '[whale][floating] preload 已加载'
    : '[whale][boot] preload 已加载'
  const index = source.indexOf(marker)
  assert.ok(index >= 0, `找不到启动日志 ${marker}`)
  return source.slice(index, index + 700)
}

test('services.js 仅在开发环境启动 settings 桥接', () => {
  const block = afterBootLog(read('public/preload/services.js'))
  assert.match(block, /utools\.isDev\(\)/)
  assert.match(block, /require\('\.\/dev-reload'\)\.startDevReload/)
  assert.match(block, /scope: 'settings'/)
})

test('floating.js 仅在开发环境启动 widget 桥接', () => {
  const block = afterBootLog(read('public/preload/floating.js'))
  assert.match(block, /utools\.isDev\(\)/)
  assert.match(block, /require\('\.\/dev-reload'\)\.startDevReload/)
  assert.match(block, /scope: 'widget'/)
})
