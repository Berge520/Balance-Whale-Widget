// test/build-assets.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ESLint } from 'eslint'
import {
  copyFileIfChanged,
  writeTextIfChanged,
  syncPublicAssets,
  syncResourceAssets,
} from '../vite.config.js'

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-build-assets-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('ESLint 忽略 public 开发态生成文件但不忽略页面源码', async () => {
  const eslint = new ESLint()
  assert.equal(await eslint.isPathIgnored(path.resolve('public/bubble-render.js')), true)
  assert.equal(await eslint.isPathIgnored(path.resolve('public/offwork-core.js')), true)
  assert.equal(await eslint.isPathIgnored(path.resolve('public/chat-url-core.js')), true)
  assert.equal(await eslint.isPathIgnored(path.resolve('public/resources/thumbs/dev.webp')), true)
  assert.equal(await eslint.isPathIgnored(path.resolve('public/floating.js')), false)
})

test('copyFileIfChanged 跳过未变化文件并复制 mtime 更新的同尺寸文件', (t) => {
  const dir = tempDir(t)
  const from = path.join(dir, 'from.txt')
  const to = path.join(dir, 'nested', 'to.txt')
  fs.writeFileSync(from, 'aaaa')

  assert.equal(copyFileIfChanged(from, to), true)
  assert.equal(fs.readFileSync(to, 'utf8'), 'aaaa')
  const firstMtime = fs.statSync(to).mtimeMs
  assert.equal(copyFileIfChanged(from, to), false)
  assert.equal(fs.statSync(to).mtimeMs, firstMtime)

  fs.writeFileSync(from, 'bbbb')
  const future = new Date(Date.now() + 5000)
  fs.utimesSync(from, future, future)
  assert.equal(copyFileIfChanged(from, to), true)
  assert.equal(fs.readFileSync(to, 'utf8'), 'bbbb')
})

test('writeTextIfChanged 只在内容变化时写盘', (t) => {
  const dir = tempDir(t)
  const file = path.join(dir, 'out.js')
  assert.equal(writeTextIfChanged(file, 'one'), true)
  const firstMtime = fs.statSync(file).mtimeMs
  assert.equal(writeTextIfChanged(file, 'one'), false)
  assert.equal(fs.statSync(file).mtimeMs, firstMtime)
  assert.equal(writeTextIfChanged(file, 'two'), true)
  assert.equal(fs.readFileSync(file, 'utf8'), 'two')
})

test('syncPublicAssets 遵守 public 跳过清单并支持增量复制', (t) => {
  const root = tempDir(t)
  const out = path.join(root, 'dist')
  fs.mkdirSync(path.join(root, 'public', 'shared'), { recursive: true })
  fs.mkdirSync(path.join(root, 'public', 'whale-pack', 'thumbs'), { recursive: true })
  fs.writeFileSync(path.join(root, 'public', 'keep.txt'), 'keep')
  fs.writeFileSync(path.join(root, 'public', 'shared', 'skip.bin'), 'skip')
  fs.writeFileSync(path.join(root, 'public', 'whale-pack', 'manifest.json'), 'skip')
  fs.writeFileSync(path.join(root, 'public', 'whale-pack', 'skins-pack.whaleassets'), 'skip')
  fs.writeFileSync(path.join(root, 'public', 'whale-pack', 'thumbs', 'a.webp'), 'thumb')

  syncPublicAssets(out, root)
  assert.equal(fs.readFileSync(path.join(out, 'keep.txt'), 'utf8'), 'keep')
  assert.equal(fs.readFileSync(path.join(out, 'whale-pack', 'thumbs', 'a.webp'), 'utf8'), 'thumb')
  assert.equal(fs.existsSync(path.join(out, 'shared')), false)
  assert.equal(fs.existsSync(path.join(out, 'whale-pack', 'manifest.json')), false)
  assert.equal(fs.existsSync(path.join(out, 'whale-pack', 'skins-pack.whaleassets')), false)

  const keep = path.join(out, 'keep.txt')
  const firstMtime = fs.statSync(keep).mtimeMs
  syncPublicAssets(out, root)
  assert.equal(fs.statSync(keep).mtimeMs, firstMtime)
})

test('public 同步剥离开发清单的 development 字段，并排除开发桥接与生成 IIFE', (t) => {
  const root = tempDir(t)
  const out = path.join(root, 'dist')
  fs.mkdirSync(path.join(root, 'public', 'preload'), { recursive: true })
  fs.mkdirSync(out, { recursive: true })
  fs.writeFileSync(
    path.join(root, 'public', 'plugin.json'),
    '{\n  "main": "index.html",\n  "development": {\n    "main": "http://127.0.0.1:5173"\n  }\n}\n',
  )
  fs.writeFileSync(path.join(root, 'public', 'preload', 'services.js'), 'service')
  fs.writeFileSync(path.join(root, 'public', 'preload', 'dev-reload.js'), 'development only')
  fs.writeFileSync(path.join(root, 'public', 'bubble-render.js'), 'generated')
  fs.writeFileSync(path.join(root, 'public', 'offwork-core.js'), 'generated')
  fs.writeFileSync(path.join(root, 'public', 'chat-url-core.js'), 'generated')
  fs.mkdirSync(path.join(root, 'public', 'resources', 'thumbs'), { recursive: true })
  fs.writeFileSync(path.join(root, 'public', 'resources', 'thumbs', 'dev.webp'), 'development only')

  syncPublicAssets(out, root)

  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'plugin.json'), 'utf8'))
  assert.equal(manifest.main, 'index.html')
  assert.equal(manifest.development, undefined)
  assert.equal(fs.readFileSync(path.join(out, 'preload', 'services.js'), 'utf8'), 'service')
  assert.equal(fs.existsSync(path.join(out, 'preload', 'dev-reload.js')), false)
  assert.equal(fs.existsSync(path.join(out, 'bubble-render.js')), false)
  assert.equal(fs.existsSync(path.join(out, 'offwork-core.js')), false)
  assert.equal(fs.existsSync(path.join(out, 'chat-url-core.js')), false)
  assert.equal(fs.existsSync(path.join(out, 'resources')), false)
})

test('syncResourceAssets 复制 thumbs 并跳过 skins-src 与 manifest', (t) => {
  const root = tempDir(t)
  const out = path.join(root, 'dist')
  fs.mkdirSync(path.join(root, 'resources', 'thumbs'), { recursive: true })
  fs.mkdirSync(path.join(root, 'resources', 'skins-src'), { recursive: true })
  fs.writeFileSync(path.join(root, 'resources', 'thumbs', 'a.webp'), 'thumb')
  fs.writeFileSync(path.join(root, 'resources', 'skins-src', 'skin.png'), 'skip')
  fs.writeFileSync(path.join(root, 'resources', 'manifest.json'), 'skip')

  syncResourceAssets(out, root)
  assert.equal(fs.readFileSync(path.join(out, 'resources', 'thumbs', 'a.webp'), 'utf8'), 'thumb')
  assert.equal(fs.existsSync(path.join(out, 'resources', 'skins-src')), false)
  assert.equal(fs.existsSync(path.join(out, 'resources', 'manifest.json')), false)
})

test('syncResourceThumbs 只为 public 开发根目录生成共享缩略图', async (t) => {
  const config = await import('../vite.config.js')
  assert.equal(typeof config.syncResourceThumbs, 'function')
  const root = tempDir(t)
  const out = path.join(root, 'public')
  fs.mkdirSync(path.join(root, 'resources', 'thumbs'), { recursive: true })
  fs.mkdirSync(path.join(root, 'resources', 'skins-src'), { recursive: true })
  fs.writeFileSync(path.join(root, 'resources', 'thumbs', 'a.webp'), 'thumb')
  fs.writeFileSync(path.join(root, 'resources', 'skins-src', 'skin.png'), 'skip')
  fs.writeFileSync(path.join(root, 'resources', 'manifest.json'), 'skip')

  config.syncResourceThumbs(out, root)

  assert.equal(fs.readFileSync(path.join(out, 'resources', 'thumbs', 'a.webp'), 'utf8'), 'thumb')
  assert.equal(fs.existsSync(path.join(out, 'resources', 'skins-src')), false)
  assert.equal(fs.existsSync(path.join(out, 'resources', 'manifest.json')), false)
})
