/*
 * 挂件页初始化顺序的静态回归（node --test）。
 *
 * 事故（v1.17.1）：共享角色图池拆成 floating-shared-pool.js 后，`sharedPoolMod` 的 var 定义
 * 被放到了 `bubbleMods` / `renderer` 之后，而两处 deps 直接取 `sharedPoolMod.randImgSrc`。
 * var 提升让它在初始化阶段是 undefined → 取值当场抛 TypeError → 整个 IIFE 中断，
 * 后面的 render() / whaleApi.show() 都不执行 → 窗口以 show:false 创建后永远空白，
 * 用户看到的就是「挂件显示不出来」。
 *
 * 这里只钉这一条：模块实例的定义必须早于「按值取它方法」的引用。新增同类分片时照此约束。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const page = fs.readFileSync(new URL('../public/floating-page.js', import.meta.url), 'utf8')

function indexOfCreate(varName, factory) {
  const i = page.indexOf('var ' + varName + ' = ' + factory)
  assert.ok(i > 0, '找不到 ' + varName + ' 的定义')
  return i
}

test('sharedPoolMod 必须先于 bubbleMods / renderer 定义（否则 var 提升读到 undefined，整页白屏）', () => {
  const iPool = indexOfCreate('sharedPoolMod', 'window.WhaleSharedPool.create(')
  const iMods = indexOfCreate('bubbleMods', 'window.WhaleBubbleMods.create(')
  const iRenderer = indexOfCreate('renderer', 'window.BubbleRender.createBubbleRenderer(')
  assert.ok(iPool < iMods, 'sharedPoolMod 应在 bubbleMods 之前定义')
  assert.ok(iPool < iRenderer, 'sharedPoolMod 应在 renderer 之前定义')
})

test('取 sharedPoolMod.randImgSrc 的每一处都在它定义之后', () => {
  const iPool = indexOfCreate('sharedPoolMod', 'window.WhaleSharedPool.create(')
  const re = /sharedPoolMod\.randImgSrc/g
  let m
  let count = 0
  while ((m = re.exec(page))) {
    count++
    assert.ok(m.index > iPool, '第 ' + count + ' 处 sharedPoolMod.randImgSrc 出现在定义之前')
  }
  // bubbleMods 的 deps 与渲染器的 randImgSrc 各一处
  assert.ok(count >= 2, 'bubbleMods 与 renderer 都应接到 randImgSrc')
})

test('curScale 必须先于 scaleInput 初始化声明（首帧滑块初值依赖它，放后面会读到 undefined → NaN）', () => {
  const iCur = page.indexOf('var curScale = 1.3;')
  const iScale = page.indexOf('var scaleNum0 = snapNum(curScale);')
  assert.ok(iCur > 0, '找不到 curScale 声明')
  assert.ok(iScale > 0, '找不到 scaleNum0 初始化')
  assert.ok(iCur < iScale, 'curScale 声明应在 scaleNum0 之前')
})
