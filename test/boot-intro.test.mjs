/*
 * 设置页启动片头的源码契约（node --test，零依赖）。
 *
 * 片头是纯设置页装饰：默认关闭、每次插件进程启动只自动播一次、可跳过、
 * 系统减少动态效果时自动跳过；挂件页不得引用。这里做静态断言，防止后续重构
 * 把触发条件或「只播一次」的宿主标记删掉。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mainCss } from './_css.mjs'

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

test('启动片头：设置页有开关与预览入口', () => {
  // 「启动片头」正文已随「设置页视觉」卡拆进 PageVisualCard，卡外壳仍在 LookView
  const look = read('src/views/LookView.vue')
  const page = read('src/components/PageVisualCard.vue')
  assert.match(page, /cfg\.bootIntroOn/)
  assert.match(page, /cfg\.bootIntroClean/)
  assert.match(page, /启动片头/)
  assert.match(page, /纯净播放/)
  assert.match(page, /预览片头/)
  assert.match(page, /preview-boot-intro/)
  assert.match(page, /boot-intro-clean-change/)
  assert.match(page, /open-system-animation-settings/)
  assert.match(page, /系统动画设置/)
  // 父级只做转发：把本卡的 emit 接到 App.vue 的处理器上
  assert.match(look, /preview-boot-intro/)
  assert.match(look, /open-system-animation-settings/)
})

test('纯净播放：首帧预涂、播放时隐藏 #app、退场先放回设置页', () => {
  const index = read('index.html')
  assert.match(index, /boot-intro-pending/)
  // P2 第十九批：片头整域沉到 composables/useBootIntro.ts，
  // 故 Clean / Reveal 两个页面开关与两个处理器断言改读域文件；App.vue 只校验接线
  const app = read('src/App.vue')
  const boot = read('src/composables/useBootIntro.ts')
  assert.match(boot, /boot-intro-clean/)
  assert.match(boot, /bootIntroCleanPage/)
  assert.match(boot, /bootIntroRevealPage/)
  assert.match(app, /@closing="onBootIntroClosing"/)
  assert.match(app, /onBootIntroCleanChange/)
  const intro = read('src/components/BootIntro.vue')
  assert.match(intro, /emit\('closing'\)/)
  const css = mainCss()
  assert.match(css, /html\.boot-intro-clean #app[\s\S]*?visibility: hidden !important;/)
})

test('启动片头：只在设置页挂载，且由宿主做「每次进程启动一次」消费', () => {
  const app = read('src/App.vue')
  const boot = read('src/composables/useBootIntro.ts')
  // 2026-11-21：启动顺序（onMounted 里的片头 / 引导分支）随生命周期下沉到 useAppLifecycle.ts
  const life = read('src/composables/useAppLifecycle.ts')
  assert.match(app, /import BootIntro from '\.\/components\/BootIntro\.vue'/)
  assert.match(app, /<BootIntro[^>]*:video-url="bootIntroVideoUrl"/)
  // 宿主「每进程一次」的消费标记调用点随片头域搬家，故读 useBootIntro.ts
  assert.match(boot, /bootIntroConsume/)
  assert.match(boot, /function maybePlayBootIntro\(\)/)
  assert.match(life, /firstRun[\s\S]*?maybePlayBootIntro\(\)/)
  const floating = read('public/preload/floating.js')
  assert.ok(!floating.includes('bootIntro'), '挂件 preload 不应加载启动片头')
  // 实现已沉到 settings/assets.js（P1 宿主切面），装配层只许转发
  const system = read('public/preload/lib/settings/system.js')
  const content = read('public/preload/lib/settings/assets.js')
  assert.match(content, /let bootIntroPlayed = false/)
  assert.match(content, /bootIntroConsume\(\)/)
  assert.match(content, /bootIntroHasPlayed\(\)/)
  assert.match(system, /openSystemAnimationSettings\(\)/)
  assert.match(system, /ms-settings:easeofaccess-display/)
  assert.match(system, /ms-settings:easeofaccess-visualeffects/)
  const settings = read('public/preload/lib/settings.js')
  assert.match(settings, /bootIntroConsume: \(\.\.\.a\) => assetsDomain\.bootIntroConsume\(\.\.\.a\)/)
  assert.match(settings, /bootIntroHasPlayed: \(\.\.\.a\) => assetsDomain\.bootIntroHasPlayed\(\.\.\.a\)/)
  assert.ok(!/let bootIntroPlayed = false/.test(settings), '片头进程内标记只许留在域模块')
})

test('启动片头：可跳过，减少动态效果只关 CSS 动画', () => {
  const intro = read('src/components/BootIntro.vue')
  assert.ok(!/if \(props\.reduce\) \{\s*try \{ v\.pause\(\) \}/.test(intro), '减少动态效果不应暂停片头视频')
  assert.match(intro, /boot-intro-play/)
  assert.match(intro, /@click="finish\(true\)"/)
  assert.match(intro, /window\.addEventListener\('keydown'/)
  assert.match(intro, /boot-intro-skip/)
  assert.match(intro, /prefers-reduced-motion: reduce/)
})

test('启动片头配置默认关闭并进入 patch 分支', () => {
  const store = read('public/preload/lib/store.js')
  assert.match(store, /bgMode: 'off'[^}]*bootIntroOn: false[^}]*bootIntroClean: false/)
  assert.match(store, /bootIntroOn: p\.bootIntroOn === true/)
  assert.match(store, /bootIntroOn: cfg\.bootIntroOn === true/)
  assert.match(store, /p\.bootIntroOn !== undefined/)
})
