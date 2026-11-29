/*
 * 「思考气泡」总开关的唯一渲染件（ThinkingBubbleField）与唯一入口的接线单测（静态检查）。
 *
 * 这个开关 2026-10-06 拆卡时被复制过一份到「按压气泡」卡，于是同一配置键 cfg.bubbleOn 有两个
 * 复选框；2026-11-29 定案只留「挂件外观」卡一处（次入口在按压气泡开着时只能置灰，剩下的可用场景
 * 主入口就在同屏）。这里钉住三件事：只有一处入口、按压气泡开着时置灰、预览走 theme-preview。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = (rel) => fs.readFileSync(new URL('../' + rel, import.meta.url), 'utf8')
const field = read('src/components/ThinkingBubbleField.vue')
const lookView = read('src/views/LookView.vue')
const bubbleView = read('src/views/BubbleView.vue')
const page = read('public/floating-page.js')

test('唯一入口在「挂件外观」卡，按压气泡卡不再引用这个组件', () => {
  assert.match(lookView, /<ThinkingBubbleField[\s\S]{0,400}?:value="cfg\.bubbleOn"/, '外观卡没接 ThinkingBubbleField（或没传 cfg.bubbleOn）')
  // 注释里提一句这个名字是允许的（指向组件文件头解释），这里只挡「真的又用起来」：标签或 import
  assert.doesNotMatch(bubbleView, /<\/?ThinkingBubbleField|import\s+ThinkingBubbleField/, '按压气泡卡又接了一份 —— 入口只该有一个')
  assert.doesNotMatch(bubbleView, /<span class="label">思考气泡/, '按压气泡卡又手写了一份思考气泡开关')
})

test('说明齐全：关闭后果 / 按压气泡接管 / 常规三行', () => {
  // 三态是「按压气泡」开关分流出来的，缺一条就有用户读到与自己配置不符的说明
  assert.match(field, /已关闭：挂件不再弹气泡/)
  assert.match(field, /内容由它的队列决定/)
  assert.match(field, /首行报时或模型名/)
})

test('按压气泡开着时总闸被顶开：开关置灰，并给「先关按压气泡」这条出路', () => {
  // 挂件页 onConfig 顺序：先按 cfg.bubbleOn 赋值，再由 bubble 块 `if (bubbleModelOn) bubbleOn = true`
  // 顶回来（每次配置推送都跑）。所以这个开关在按压气泡开着时拨下去不生效，2026-11-29 起置灰。
  assert.match(field, /:disabled="modelOn"/)
  assert.match(field, /先关掉「按压气泡」/)
  // 顶开这件事本身写在挂件页里：设置页的置灰口径必须与它同源，两边不许各自漂移
  assert.match(page, /if \(bubbleModelOn\) bubbleOn = true;/)
})

test('「在挂件上弹一次」复用 theme-preview，不新开 IPC', () => {
  assert.match(field, /themePreview/)
  assert.doesNotMatch(field, /bubblePreview/, '预览按钮别改用按压气泡试播通道（语义是「弹一次常规气泡」）')
})

test('按压气泡卡的试播提示指向外观卡的「思考气泡」，不再说「上方开关」', () => {
  // 次入口撤掉后，卡里没有总闸开关了 —— 提示仍说「上方」会让用户在本卡里找不存在的东西
  assert.match(bubbleView, /「挂件外观」卡的「思考气泡」/)
  assert.doesNotMatch(bubbleView, /先打开上方任一开关/)
})
