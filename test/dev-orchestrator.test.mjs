import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import * as dev from '../scripts/dev.mjs'
const origin = 'http://127.0.0.1:5173'

test('public/plugin.json 直接声明官方 development.main，并保留包内入口', () => {
  const plugin = JSON.parse(fs.readFileSync(new URL('../public/plugin.json', import.meta.url), 'utf8'))
  assert.equal(plugin.development.main, origin)
  assert.equal(plugin.main, 'index.html')
  assert.equal(plugin.preload, 'preload/services.js')
  assert.equal(plugin.logo, 'logo.png')
  assert.ok(plugin.features.length > 0)
})

test('public/plugin.json 使用官方功能描述字段', () => {
  const plugin = JSON.parse(fs.readFileSync(new URL('../public/plugin.json', import.meta.url), 'utf8'))
  for (const feature of plugin.features) {
    assert.equal(typeof feature.description, 'string')
    assert.equal(feature.explain, undefined)
  }
})

test('package.json 的 dev 命令指向开发编排脚本', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.scripts.dev, 'node scripts/dev.mjs')
})

test('开发启动提示带官方调试建议', () => {
  const source = fs.readFileSync(new URL('../scripts/dev.mjs', import.meta.url), 'utf8')
  // 官方「运行与调试」：前者让 preload 改动重进即生效，后者是主界面开 DevTools 的官方入口。
  assert.match(source, /退出到后台立即结束运行/)
  assert.match(source, /Ctrl\+Shift\+I/)
})

test('开发服务接回 Vite CLI 快捷键，q 走完整清理', () => {
  const source = fs.readFileSync(new URL('../scripts/dev.mjs', import.meta.url), 'utf8')
  assert.match(source, /server\.bindCLIShortcuts\(/)
  assert.match(source, /key: 'q'/)
  assert.match(source, /action: \(\) => stop\(0\)/)
})

test('启动完成后打印 README 约定的 ready 标记', () => {
  const source = fs.readFileSync(new URL('../scripts/dev.mjs', import.meta.url), 'utf8')
  const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  // README 让用户「等待 [whale][dev] ready 后」再打开 uTools —— 这行必须真的存在，否则用户干等。
  assert.match(source, /\[whale\]\[dev\] ready/)
  assert.match(readme, /\[whale\]\[dev\] ready/)
})

test('开发写入锁等待前序任务释放', async () => {
  assert.equal(typeof dev.createWriterGate, 'function')
  let closing = false
  const acquireWriter = dev.createWriterGate(() => closing)
  const releaseFirst = await acquireWriter()
  assert.equal(typeof releaseFirst, 'function')
  let secondAcquired = false
  const secondPromise = acquireWriter().then((release) => {
    secondAcquired = true
    return release
  })

  await Promise.resolve()
  assert.equal(secondAcquired, false)
  releaseFirst()
  const releaseSecond = await secondPromise
  assert.equal(secondAcquired, true)
  releaseSecond()
})

test('关闭开发写入锁会拒绝并释放等待者', async () => {
  assert.equal(typeof dev.createWriterGate, 'function')
  let closing = false
  const acquireWriter = dev.createWriterGate(() => closing)
  const releaseFirst = await acquireWriter()
  const secondPromise = acquireWriter()
  closing = true
  releaseFirst()

  assert.equal(await secondPromise, null)
})

test('开发编排接入互斥锁与 public 缩略图同步', () => {
  const source = fs.readFileSync(new URL('../scripts/dev.mjs', import.meta.url), 'utf8')
  assert.match(source, /const acquireWriter = createWriterGate\(\(\) => closing\)/)

  const writeBundle = source.slice(source.indexOf('async writeBundle()'), source.indexOf('const close ='))
  assert.match(writeBundle, /syncResourceThumbs\(PUBLIC_ROOT, ROOT\)/)

  const startupCleanup = source.slice(
    source.indexOf('export async function startDev()'),
    source.indexOf('child = fork('),
  )
  assert.match(startupCleanup, /path\.join\(PUBLIC_ROOT, 'resources', 'thumbs'\)/)

  const resources = source.slice(
    source.indexOf('if (isWithin(absolute, RESOURCES_ROOT))'),
    source.indexOf('const watchDir ='),
  )
  assert.match(resources, /syncResourceThumbs\(PUBLIC_ROOT, ROOT\)/)
  assert.match(resources, /removePublicResourcePath\(relative\)/)
})

test('开发构建跑在独立进程里，不跟 serve 实例共用 plugin-vue 模块缓存', () => {
  const source = fs.readFileSync(new URL('../scripts/dev.mjs', import.meta.url), 'utf8')
  assert.match(source, /fork\(fileURLToPath\(import\.meta\.url\), \[WORKER_ARG\]/)

  const worker = source.slice(
    source.indexOf('export async function runBuildWorker()'),
    source.indexOf('export async function startDev()'),
  )
  assert.match(worker, /watcherPromise = build\(/)

  const serve = source.slice(source.indexOf('export async function startDev()'))
  assert.doesNotMatch(serve, /watcherPromise = build\(/)
})
