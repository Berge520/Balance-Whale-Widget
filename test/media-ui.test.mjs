/*
 * 背景/片头媒体库的源码契约（node --test，零依赖）。
 * 宿主模块 media.test.mjs 已有行为测试；这里只钉 UI / 服务 / 配置的接线，
 * 防止后续重命名或重构把「导入 → 选用 → 背景层」这条链路拆断。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

test('资源页有背景与片头媒体卡，导入 / 选用 / 删除齐全', () => {
  const view = read('src/views/AssetsView.vue')
  // 2026-11-20：媒体卡整卡下沉到 views/MediaCard.vue（本页最大的独立卡），
  // 契约按归属分两处读 —— 卡内实现归 MediaCard，父级的接线（显隐 / 折叠 / 回传 / 计数）归 AssetsView
  const card = read('src/views/MediaCard.vue')
  assert.match(card, /data-search="assetsMedia"/)
  assert.match(card, /背景与片头/)
  assert.match(card, /mediaPick\?\.\(kind\)/)
  assert.match(card, /mediaImport\?\.\(/)
  assert.match(card, /mediaRemove\?\.\(/)
  assert.match(card, /useMediaAsBackground/)
  assert.match(card, /useMediaAsIntro/)
  assert.match(card, /mediaConfirmId/)
  assert.match(card, /previewMedia/)
  assert.match(card, /media-preview-mask/)
  assert.match(card, /不随素材包导出/)
  assert.match(card, /已用 \{\{ mediaItems\.length \}\} \/ 20/)
  // 父级：显隐 / 置顶 / 折叠态 / 三条回传 / 未使用计数都得接上，否则卡会消失或计数失真
  assert.match(view, /<MediaCard/)
  assert.match(view, /cardOn\('assets', 'assetsMedia'\)/)
  assert.match(view, /galleryOpen\('media'\)/)
  assert.match(view, /@items="onMediaItems"/)
  assert.match(view, /hasAnyAssets/)
  // 未使用计数与媒体快照已沉到 composables/useAssetsStats.ts（断言随实现搬家）
  const stats = read('src/composables/useAssetsStats.ts')
  assert.match(stats, /unusedMediaIds/)
  assert.match(view, /unusedCount/)
})

test('音效卡下段（可下载音效）已下沉 SharedSoundsPanel，父级只留清单与接线', () => {
  const view = read('src/views/AssetsView.vue')
  // 2026-11-21：整个「音效」卡下沉到 views/AssetsSoundsCard.vue（第六十五批），
  // 段组件 SharedSoundsPanel 是它内部的下段。契约按归属分三处读：
  // 段内实现归 SharedSoundsPanel、卡内接线归 AssetsSoundsCard、父级只剩显隐 / 折叠 / 清单。
  const card = read('src/views/AssetsSoundsCard.vue')
  const panel = read('src/views/SharedSoundsPanel.vue')
  // 段内：分组列表、筛选、槽位 chip、试听、删、下载
  assert.match(panel, /shs-list/)
  assert.match(panel, /shs-filter/)
  assert.match(panel, /role-chip/)
  assert.match(panel, /class="shs-scroll"/)
  assert.match(panel, /downloadSharedSound\?\./)
  assert.match(panel, /removeSharedSound\?\./)
  assert.match(panel, /props\.needDeleteConfirm\('shared:'/)
  assert.match(panel, /props\.applyRoles\(/)
  assert.match(panel, /props\.playShared\(/)
  assert.match(panel, /props\.stopPreview\(\)/)
  assert.match(panel, /dl-body/)
  assert.match(panel, /warn-hint/)
  assert.match(panel, /shared-sounds/)
  // 自定义下载源：与形象卡读写同一个 skinPackSrc 字段，且仍走 emit('patch')
  assert.match(panel, /skinPackSrc/)
  // 不是独立卡：没有搜索锚点（排除注释里提到 data-search 的情形，锚点只在模板属性上），
  // 根节点也不是整张卡的 <section>（注释里引用了这串字样，故按真实写法定位模板起点）
  assert.doesNotMatch(panel, /data-search=/)
  const tpl = panel.slice(panel.indexOf('<template>\n  <template v-if="items.length">'))
  assert.ok(tpl.length > 0, '段内模板应直接从 v-if="items.length" 的 <template> 起')
  assert.doesNotMatch(tpl, /<section/)
  // 段内不再自持「下载剩余 N 段」的动作：它在卡头（同属音效卡），经 defineExpose 调
  assert.match(panel, /defineExpose\(\{ doDownloadAll/)
  // 卡内：清单 / 卡头按钮 / 段级折叠 / 回传都得接上
  assert.match(card, /<SharedSoundsPanel ref="panelRef"/)
  assert.match(card, /:list="sharedSoundList"/)
  assert.match(card, /:open="dlOpen"/)
  assert.match(card, /@refresh="refreshSharedSounds"/)
  assert.match(card, /@meta=/)
  assert.match(card, /@refresh-sounds="emit\('refresh-sounds'\)"/)
  assert.match(card, /@dl-start="dlTickStart"/)
  assert.match(card, /sharedSoundRemainCount/)
  // 一键下载的编排：卡头按钮与段组件同属一个组件，ref 在卡内，不再跨层
  assert.match(card, /panelRef\.value\?\.doDownloadAll\(\)/)
  // 父级：显隐 / 折叠 / 清单下传 / 回传
  assert.match(view, /<AssetsSoundsCard/)
  assert.match(view, /cardOn\('assets', 'assetsSounds'\)/)
  assert.match(view, /:shared-sound-list="sharedSoundList"/)
  assert.match(view, /:open="galleryOpen\('sounds'\)"/)
  assert.match(view, /:dl-open="dlFolds\.sounds"/)
  assert.match(view, /:refresh-shared-sounds="refreshSharedSounds"/)
  assert.match(view, /@shared-sounds-meta=/)
  assert.match(view, /:dl-tick-start="dlTickStart"/)
  // 清单域仍归 composables/useSharedSounds.ts（占用统计也要用），但一键下载的 ref 已随卡走
  const sharedSounds = read('src/composables/useSharedSounds.ts')
  assert.match(sharedSounds, /function refreshSharedSounds/)
  assert.doesNotMatch(sharedSounds, /sharedSoundsRef/, '一键下载的 ref 已移进音效卡，清单域不该再持有它')
})


test('外观页能选自定义媒体、调遮罩/模糊/亮度、指定片头来源', () => {
  // 卡外壳（标题 / 折叠 / 摘要位）留在 LookView，「设置页视觉」正文在 PageVisualCard：
  // 断言按归属分两处读，别因为拆分就丢掉契约
  const look = read('src/views/LookView.vue')
  const page = read('src/components/PageVisualCard.vue')
  assert.match(page, /value: 'custom'/)
  assert.match(page, /mediaList\?\.\(\)/)
  assert.match(page, /bgScrim/)
  assert.match(page, /bgBlur/)
  assert.match(page, /bgBrightness/)
  assert.match(page, /bg-tune/)
  assert.match(page, /bootIntroSource/)
  assert.match(page, /bootIntroMediaId/)
  assert.match(page, /bgMediaIsVideo/)
  assert.match(page, /selectedBgMedia/)
  assert.match(page, /bg-gallery/)
  assert.match(page, /BG_OPTIONS/)
  assert.match(page, /bg-auto-tune/)
  assert.match(page, /bgVignette/)
  assert.match(page, /bgFocusX/)
  assert.match(page, /bg-presets/)
  assert.match(page, /go-assets/)
  assert.match(page, /bootIntroAutoPlayed/)
  assert.match(page, /bg-media-pause/)
  assert.match(page, /未下载|媒体丢失|未选视频/)
  // 父级仍是卡外壳与收发展开的唯一持有者
  assert.match(look, /设置页视觉/)
  assert.match(look, /PageVisualCard/)
  assert.match(look, /cardSummary/)
})

test('App 有自定义媒体层与片头媒体来源，挂件不引用', () => {
  // 2026-11-17：自定义媒体层与播放逻辑拆到 components/BgLayer.vue；
  // P2 第十九批：片头整域（含 loadBootIntroMedia）再沉到 composables/useBootIntro.ts，
  // 故片头相关断言改读该文件，App.vue 只保留构造与其余接线断言
  const app = read('src/App.vue')
  const bg = read('src/components/BgLayer.vue')
  const boot = read('src/composables/useBootIntro.ts')
  assert.match(bg, /class="bg-custom-layer"/)
  assert.match(bg, /services\.mediaData\?\.\(props\.cfg\.bgMediaId\)/)
  assert.match(boot, /loadBootIntroMedia/)
  assert.match(app, /useBootIntro\(/)
  // 播放态按 bgMode 分流：custom 看 BgLayer 的 customKind，内置视频看 bgMode。
  // 2026-11-22 修：曾退化成恒取 customKind（内置视频模式下「播放/暂停」行永不显示），这里钉住分流。
  assert.ok(app.includes(`cfg.bgMode === 'custom' ? bgLayerRef?.customKind === 'video' : cfg.bgMode === 'video'`))
  assert.ok(app.includes(`cfg.bgMode === 'custom' ? (bgLayerRef?.customPaused ?? false) : (bgLayerRef?.paused ?? true)`))
  assert.ok(app.includes(`cfg.bgMode === 'custom' ? (bgLayerRef?.customError || '') : (bgLayerRef?.error || '')`))
  // 智能适配（@tune）走 onBgTune 先改本地 cfg 再落盘，不能用 patchCfg（只落盘 → 滑杆不跟手）
  assert.ok(app.includes(`@tune="(v) => onBgTune({ bgScrim: v })"`))
  assert.match(app, /pauseCurrentBgMedia/)
  // P2 第二十九批：「清除未使用素材」整段沉到 composables/useAssetLibrary.ts，断言改读该文件
  assert.match(read('src/composables/useAssetLibrary.ts'), /unusedMedia/)
  // 换「用作背景」时 url 还在：必须比 id，不能只看 url 是否为空
  assert.match(bg, /let bgCustomId = ''/)
  assert.match(bg, /bgCustomId !== props\.cfg\.bgMediaId/)
  // 卸载媒体时把类型复位，否则清空 bgMediaId 后残留「播放 / 暂停视频」
  assert.match(bg, /function releaseBgCustom\(\) \{[\s\S]*?bgCustomId = ''[\s\S]*?bgCustomKind\.value = 'image'/)
  const floating = read('public/preload/floating.js')
  assert.ok(!floating.includes('mediaData'), '挂件 preload 不应读取背景媒体')
})

test('宿主服务与配置键接线', () => {
  const settings = read('public/preload/lib/settings.js')
  for (const name of ['mediaList', 'mediaPick', 'mediaImport', 'mediaRemove', 'mediaData', 'mediaClearAll']) {
    assert.match(settings, new RegExp(name + '\\('), 'settings.js 缺 ' + name)
  }
  const store = read('public/preload/lib/store.js')
  for (const key of ['bgMediaId', 'bgScrim', 'bgBlur', 'bgBrightness', 'bootIntroSource', 'bootIntroMediaId']) {
    assert.match(store, new RegExp(key + ':'), 'store.js 缺 ' + key)
  }
  const media = read('public/preload/lib/media.js')
  assert.match(media, /MAX_ITEMS = 20/)
  assert.match(media, /MAX_IMAGE_BYTES/)
  assert.match(media, /MAX_VIDEO_BYTES = 10 \* 1024 \* 1024/)
})
