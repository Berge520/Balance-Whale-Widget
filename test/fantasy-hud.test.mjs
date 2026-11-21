/*
 * 「未至之境」HUD 装饰的源码契约（node --test，零依赖）。
 *
 * HUD 是纯装饰：气泡外圈/文字角标、菜单角标、设置页卡片角标。
 * 这些规则都靠 dshwv-theme-fantasy / html.fantasy 开关，且必须不参与命中。
 * 这里只做静态断言，防止后续重构把开关或装饰删掉。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mainCss } from './_css.mjs'

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

test('fantasy 主题在挂件页与设置预览都挂 HUD 类', () => {
  assert.match(read('public/floating-page.js'), /classList\.toggle\('dshwv-theme-fantasy'/)
  assert.match(read('src/components/BubblePreview.vue'), /classList\.toggle\('dshwv-theme-fantasy'/)
})

test('气泡 HUD 只在 fantasy 主题显示，且装饰不参与命中', () => {
  const css = read('public/floating-bubble.css')
  assert.match(css, /\.dshwv-bubble \.dshwv-bshape-hud \{ display: none; \}/)
  assert.match(css, /\.dshwv-theme-fantasy \.dshwv-bubble \.dshwv-bshape-hud \{[\s\S]*?pointer-events: none;/)
  assert.match(css, /\.dshwv-theme-fantasy \.dshwv-bubble-open \.dshwv-text::before/)
  assert.match(css, /\.dshwv-theme-fantasy \.dshwv-bubble-open \.dshwv-text::after/)
  // 外圈/角标不得成为可点区域
  assert.match(css, /\.dshwv-theme-fantasy \.dshwv-bubble-open \.dshwv-text::before,[\s\S]*?pointer-events: none;/)
})

test('背景氛围跟随界面深浅色（深色 / 浅色 / 媒体）', () => {
  const look = read('src/views/LookView.vue')
  // 背景氛围 / 视频壁纸正文在 PageVisualCard（从 LookView 拆出），配色仍在 LookView
  const page = read('src/components/PageVisualCard.vue')
  // 气泡配色不再用设置页内的预览图（改配色直接在真实挂件上弹泡演示），故这里钉 theme-preview
  assert.match(look, /<select :value="cfg\.theme"/)
  assert.match(look, /window\.services\?\.themePreview\?\.\(\{ theme, ms: 3200 \}\)/)
  assert.match(page, /bg-gallery/)
  assert.match(page, /value: 'deep'/)
  assert.match(page, /value: 'aurora'/)
  assert.match(page, /value: 'video'/)
  assert.match(page, /下载视频壁纸|重新下载/)
  // 2026-11-17：背景层整体拆到 components/BgLayer.vue，相关断言改查该组件；
  // html 上的 bg-* 氛围类仍在设置页壳层，P2 第三十三批起归 composables/usePageTheme.ts
  const bg = read('src/components/BgLayer.vue')
  assert.match(read('src/composables/usePageTheme.ts'), /document\.documentElement\.classList\.toggle\('bg-' \+ m/)
  // 媒体背景不再限定 fantasy（浅色 / 深色都要生效）
  assert.match(bg, /function bgVideoWanted\(\) \{\s*return props\.cfg\.bgMode === 'video'/)
  assert.match(bg, /function bgCustomWanted\(\) \{\s*return props\.cfg\.bgMode === 'custom' && !!props\.cfg\.bgMediaId/)
  const css = mainCss()
  // 深色（含未至之境）与浅色各有一套配色；浅色不能只靠 fantasy 前缀
  assert.match(css, /html\.dark\.bg-deep body::before/)
  assert.match(css, /html\.dark\.bg-aurora body::before/)
  assert.match(css, /html\.dark\.bg-stars body::before/)
  assert.match(css, /html:not\(\.dark\)\.bg-deep body::before/)
  assert.match(css, /html:not\(\.dark\)\.bg-stars body::before/)
  assert.match(css, /html:not\(\.dark\)\.bg-warm body::before/)
  assert.match(css, /html\.bg-video \.bg-video-layer/)
  assert.match(css, /html:not\(\.dark\)\.bg-video \.bg-video-veil/)
  // 动画必须由低特异性的共享规则声明、各氛围只写自定义属性：
  // 否则 reduce-motion 的 animation:none 压不过 html.dark.bg-* 的高特异性规则，位移停不下来
  assert.match(css, /animation: whale-bg-drift var\(--bg-drift-dur, 18s\) ease-in-out infinite var\(--bg-drift-dir, alternate\);/)
  assert.match(css, /--bg-drift-dur: 18s;/)
  assert.ok(!/html\.dark\.bg-[a-z]+ body::before \{[^}]*animation: whale-bg-drift/.test(css), '动画不能写进高特异性的氛围规则')
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?html\.bg-deep body::before,[\s\S]*?animation: none;/)
})

test('视频壁纸：只读本地缓存、设置页播放、下载前不碰挂件', () => {
  // 2026-11-17：视频/媒体背景层拆到 components/BgLayer.vue，父级只按 ref 取播放态
  const bg = read('src/components/BgLayer.vue')
  const app = read('src/App.vue')
  const look = read('src/views/LookView.vue')
  assert.match(bg, /services\.bgVideoData\?\.\(\)/)
  assert.match(bg, /<video[^>]*:src="bgVideoUrl"/)
  assert.match(bg, /preload="auto"/)
  // 浏览器默认策略会拦截静音自动播放：必须有一次显式播放入口 + 首次交互兜底
  assert.match(bg, /function playBgVideo\(\)/)
  assert.match(bg, /onBgMediaGesture/)
  // 父级必须持有背景层实例引用，片头与 PageVisualCard 的状态都从它取
  assert.match(app, /<BgLayer[\s\S]{0,200}ref="bgLayerRef"/)
  assert.match(app, /const bgLayerRef = ref<InstanceType<typeof BgLayer> \| null>\(null\)/)
  // 播放入口按钮在「设置页视觉」卡正文（PageVisualCard），LookView 只转发 emit
  const page = read('src/components/PageVisualCard.vue')
  assert.match(page, /播放视频/)
  assert.match(page, /bg-media-play/)
  assert.match(look, /bg-media-play/)
  // 播放层是装饰：必须禁用命中，且不参与无障碍树
  assert.match(bg, /class="bg-video-layer"[^>]*aria-hidden="true"/)
  const css = mainCss()
  assert.match(css, /html\.bg-video \.bg-video-layer,[\s\S]*?pointer-events: none;/)
  // 下载链路只在设置页服务里，挂件 preload 不得引用
  const floating = read('public/preload/floating.js')
  assert.ok(!floating.includes('bg-video'), '挂件 preload 不应加载视频壁纸模块')
})

test('菜单与设置页的 HUD 角标存在', () => {
  const menu = read('public/floating.css')
  assert.match(menu, /html\.fantasy \.dshwv-menu \{[\s\S]*?background-image:/)
  assert.match(menu, /html\.fantasy \.dshwv-group-head \{[\s\S]*?box-shadow: inset 2px 0 0 rgba\(57, 255, 209/)
  const main = mainCss()
  assert.match(main, /html\.dark\.fantasy \.card \{[\s\S]*?background-image:/)
})
