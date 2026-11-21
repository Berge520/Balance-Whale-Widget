/*
 * data-dir.js 的目录推导单测（node --test）。
 *
 * 为什么单独测：这条口径决定用户素材（自定义形象 / 音效 / 气泡图 / 背景 / 视频壁纸）
 * 落在哪个磁盘位置。旧写法在取不到 userData 时静默落系统临时目录 —— 重启即丢，
 * 用户毫无感知；现在改成「userData → 插件本地数据目录 → 临时目录（留痕）」，
 * 顺序错了就等于让用户素材搬家或丢失，所以把三级顺序钉死。
 *
 * ⚠️ 桩必须与**调用**一起框进 withStub：baseDir() 是调用期才读 utools 的，
 *    换用「加载时挂桩」的写法会静默落到临时目录、且测试不会报错。
 * ⚠️ 每个用例结束自动还原 globalThis.utools，不会污染后续测试文件（旧写法会）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { loadLib, withStub } from './helpers/lib.mjs'

const { baseDir, dataDir } = loadLib('data-dir')

test('userData 可用时优先用它（老素材的位置不能变）', () => {
  const utools = {
    getPath: () => 'C:\\Users\\x\\AppData\\Roaming\\uTools',
    getPluginLocalDataPath: () => 'C:\\Users\\x\\AppData\\Roaming\\uTools\\local-data\\whale',
  }
  assert.equal(withStub({ utools }, baseDir), 'C:\\Users\\x\\AppData\\Roaming\\uTools')
})

test('userData 返回空串时退插件本地数据目录', () => {
  const utools = {
    getPath: () => '',
    getPluginLocalDataPath: () => 'D:\\plugin-data',
  }
  assert.equal(withStub({ utools }, baseDir), 'D:\\plugin-data')
})

test('userData 抛错时退插件本地数据目录', () => {
  const utools = {
    getPath: () => { throw new Error('boom') },
    getPluginLocalDataPath: () => 'D:\\plugin-data',
  }
  assert.equal(withStub({ utools }, baseDir), 'D:\\plugin-data')
})

test('两个目录都取不到时退系统临时目录（不抛）', () => {
  const utools = {
    getPath: () => { throw new Error('boom') },
    // 7.x 上不存在这个函数：调用即 TypeError，必须被接住
    getPluginLocalDataPath: undefined,
  }
  assert.equal(withStub({ utools }, baseDir), os.tmpdir())
})

test('dataDir 拼上素材子目录名', () => {
  const utools = { getPath: () => path.join('base') }
  assert.equal(withStub({ utools }, () => dataDir('whale-skins')), path.join('base', 'whale-skins'))
})

test('withStub 结束后 utools 已还原（不遗留给下一个文件）', () => {
  assert.equal('utools' in globalThis, false, '本文件的用例不应留下 utools')
})
