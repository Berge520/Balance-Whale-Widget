/*
 * 挂件计时运行态缓存单测（node --test，零依赖）。
 *
 * 背景：计时只在 `timerPersistOn` 开启时落 `whale:timer`，关掉后宿主 readTimer() 读不到，
 * 设置页试播闸门会误判「可试播」；「已到点未处理」在落库态里也没有对应语义。页面经
 * `whale:timer-state` 回推运行态，宿主缓存在这里，读时与落库态取并集。钉住五件事：
 *   1. 回推值只认 true（脏值 / 缺字段一律 false）；
 *   2. 与落库态取并集（任意一路说忙就算忙）；
 *   3. finished 只信页面回推（落库态里没有这个语义）；
 *   4. occupy 只认字符串、独立于三布尔更新（三元组不变时占用者仍可能变）；
 *   5. reset 后三布尔与 occupy 一起清空。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { setWidgetTimerState, resetWidgetTimerState, widgetTimerState } = require('../public/preload/lib/widget-timer-state.js')

const idle = { running: false, paused: false, finished: false, active: false, occupy: '' }

test('空缓存 = 全空闲', () => {
  resetWidgetTimerState()
  assert.deepEqual(widgetTimerState(null), idle)
})

test('回推只认 true：脏值 / 缺字段一律 false', () => {
  setWidgetTimerState({ running: 'yes', paused: 1, finished: null })
  assert.deepEqual(widgetTimerState(null), idle)
  setWidgetTimerState('nope')
  assert.deepEqual(widgetTimerState(null), idle)
})

test('与落库态取并集：关掉持久化后靠回推也能识别计时中', () => {
  setWidgetTimerState({ running: true })
  // 持久化关闭时 readTimer() 恒为空，此时必须仍能识别「正在计时」
  assert.equal(widgetTimerState(null).active, true)
  assert.deepEqual(widgetTimerState(null), { running: true, paused: false, finished: false, active: true, occupy: '' })
  // 落库态说暂停、回推说运行：两路都算忙
  setWidgetTimerState({ paused: true })
  assert.deepEqual(widgetTimerState({ running: true }), { running: true, paused: true, finished: false, active: true, occupy: '' })
})

test('finished 只信页面回推（落库态没有到点语义）', () => {
  resetWidgetTimerState()
  assert.equal(widgetTimerState({ running: false, paused: false }).finished, false)
  setWidgetTimerState({ finished: true })
  assert.deepEqual(widgetTimerState(null), { running: false, paused: false, finished: true, active: true, occupy: '' })
})

test('occupy 只认字符串，且不与三布尔互相覆盖', () => {
  resetWidgetTimerState()
  // 非字符串一律忽略（保留上一次的值），避免脏推送把占用态清成空
  setWidgetTimerState({ occupy: 'preview' })
  assert.equal(widgetTimerState(null).occupy, 'preview')
  setWidgetTimerState({ running: true })
  assert.equal(widgetTimerState(null).occupy, 'preview', '缺 occupy 字段时不应清空')
  setWidgetTimerState({ running: true, occupy: 0 })
  assert.equal(widgetTimerState(null).occupy, 'preview', '非字符串不应覆盖')
  setWidgetTimerState({ running: true, occupy: 'timer' })
  assert.equal(widgetTimerState(null).occupy, 'timer')
  // occupy 不参与 active 判定：空闲但被提醒占着，也不该被当成「计时中」
  setWidgetTimerState({ occupy: 'remind' })
  assert.deepEqual(widgetTimerState(null), { running: false, paused: false, finished: false, active: false, occupy: 'remind' })
})

test('reset 回到全空闲（含 occupy）', () => {
  setWidgetTimerState({ running: true, paused: true, finished: true, occupy: 'drag' })
  resetWidgetTimerState()
  assert.deepEqual(widgetTimerState(null), idle)
})
