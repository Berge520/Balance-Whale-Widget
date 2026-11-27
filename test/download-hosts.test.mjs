/*
 * download-hosts.js 单测（node --test，零依赖）。
 *
 * 这个模块只做一件事：把 constants 里的候选链常量翻译成「会访问哪些域名」，供设置页事前
 * 告知用户。它出错的方式很隐蔽 —— 少列一个域名 = 用户不知道下载还会连那里（安全相关的
 * 知情权）；多列 / 顺序错 = 文案与真实链路不符。所以按三条链分别钉住。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadLib } from './helpers/lib.mjs'

const { downloadHosts, hostOf } = loadLib('download-hosts')

const H = downloadHosts()

test('hostOf：只取域名，非法输入回空串', () => {
  assert.equal(hostOf('https://ghfast.top/abc'), 'ghfast.top')
  assert.equal(hostOf('https://raw.githubusercontent.com/a/b'), 'raw.githubusercontent.com')
  assert.equal(hostOf(''), '')
  assert.equal(hostOf('not a url'), '')
  assert.equal(hostOf(null), '')
})

test('downloadHosts：三个下载链都有域名，且不含协议 / 路径', () => {
  for (const key of ['shared', 'skinPack', 'bgVideo']) {
    assert.ok(Array.isArray(H[key]), key + ' 应是数组')
    assert.ok(H[key].length > 0, key + ' 不应为空')
    for (const h of H[key]) {
      assert.ok(h.indexOf('://') < 0, key + ' 的域名不应带协议：' + h)
      assert.ok(h.indexOf('/') < 0, key + ' 的域名不应带路径：' + h)
      assert.equal(h, h.toLowerCase())
    }
  }
})

test('shared：按候选链顺序 jsDelivr → ghfast → raw，且不含 github.com', () => {
  assert.deepEqual(H.shared, ['cdn.jsdelivr.net', 'ghfast.top', 'raw.githubusercontent.com'])
})

test('skinPack：ghfast → github.com Release → raw（单张 raw 直链与整包兜底同域名）', () => {
  assert.deepEqual(H.skinPack, ['ghfast.top', 'github.com', 'raw.githubusercontent.com'])
})

test('bgVideo：jsDelivr → ghfast → raw', () => {
  assert.deepEqual(H.bgVideo, ['cdn.jsdelivr.net', 'ghfast.top', 'raw.githubusercontent.com'])
})

test('去重：同一个域名只列一次', () => {
  for (const key of ['shared', 'skinPack', 'bgVideo']) {
    assert.equal(new Set(H[key]).size, H[key].length, key + ' 不应有重复域名')
  }
})
