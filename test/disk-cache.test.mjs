/*
 * disk-cache.js 的回归测试（node --test）
 *
 * 只钉一条行为：**缓存文件读坏了要自愈** ——
 *   1) 解析失败 → 返回 null，并把坏文件删掉（否则每次启动都白解析一次、永远修不好）
 *   2) 结构不对（数组 / 标量）→ 返回 null 留痕，但不影响后续写入覆盖
 *   3) 文件不存在 → 返回 null 且不报错（缓存缺失是常态）
 *
 * 落点靠 utools.getPath('userData') 桩指到临时目录：data-dir.js 的兜底链会先试它，
 * 拿不到才退 tmpdir，这里让两者恰好一致也无所谓（都在临时区）。
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadLib } from './helpers/lib.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-disk-cache-'))

// disk-cache → data-dir 在加载时才 require，故此桩必须在 require 之前挂好
globalThis.utools = { getPath: (k) => (k === 'userData' ? root : '') }
// logErr 被 log.js 引用；这里允许它落盘到临时目录（不 stub，保持真实路径）
const cache = loadLib('disk-cache')

const CACHE_DIR = path.join(root, 'cache')
const fileOf = (name) => path.join(CACHE_DIR, name + '.json')

after(() => fs.rmSync(root, { recursive: true, force: true }))

test('写读往返：写入的对象能原样读回', () => {
  assert.equal(cache.writeCache('demo-a', { at: 1, list: [1, 2] }), true)
  assert.deepEqual(cache.readCache('demo-a'), { at: 1, list: [1, 2] })
})

test('文件不存在：返回 null，不抛', () => {
  assert.equal(cache.readCache('never-written'), null)
})

test('名字不合法：读写都直接失败（不当成文件名）', () => {
  assert.equal(cache.writeCache('../evil', { a: 1 }), false)
  assert.equal(cache.readCache('Bad Name'), null)
})

test('坏 JSON：返回 null，并删除坏文件（自愈）', () => {
  fs.mkdirSync(CACHE_DIR, { recursive: true })
  fs.writeFileSync(fileOf('broken'), '{"at":1,"half')
  assert.equal(cache.readCache('broken'), null)
  // 关键：坏文件必须已被删掉，否则下次照样解析失败
  assert.equal(fs.existsSync(fileOf('broken')), false)
  // 删掉后写入能正常落盘，读得回新值
  assert.equal(cache.writeCache('broken', { at: 2 }), true)
  assert.deepEqual(cache.readCache('broken'), { at: 2 })
})

test('结构不对（数组 / 标量）：返回 null，后续写入覆盖正常', () => {
  fs.mkdirSync(CACHE_DIR, { recursive: true })
  fs.writeFileSync(fileOf('arr'), '[1,2,3]')
  fs.writeFileSync(fileOf('num'), '42')
  assert.equal(cache.readCache('arr'), null)
  assert.equal(cache.readCache('num'), null)
  assert.equal(cache.writeCache('arr', { at: 3 }), true)
  assert.deepEqual(cache.readCache('arr'), { at: 3 })
})

test('空文件 / 超上限：返回 null 且不动文件（体积问题不该误删）', () => {
  fs.mkdirSync(CACHE_DIR, { recursive: true })
  fs.writeFileSync(fileOf('empty'), '')
  assert.equal(cache.readCache('empty'), null)
  assert.equal(fs.existsSync(fileOf('empty')), true)
})

test('removeCache：删不存在的文件也算成功', () => {
  assert.equal(cache.removeCache('nope'), true)
})
