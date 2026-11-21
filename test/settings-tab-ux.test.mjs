// test/settings-tab-ux.test.mjs
// 设置页 Tab 交互契约（静态检查，node --test）。
//
// 为什么用「读源码 + 钉关键结构」而不是组件渲染测试：本仓库没有 jsdom / test-utils，
// 而这几条全是「有没有接上」的导航行为（回顶、快捷键、记住上次、窄窗换行），
// 渲染测试成本高、收益低；真机 / 浏览器里另做手工回归。
//
// 钉住的四件事：
//   1. 记住上次 Tab 只存 localStorage `whale:lastTab`，且只认 TABS 内的 key（脏值回外观）；
//   2. 点 Tab / 自动跳组都回页面顶部 —— 深链定位卡片走另一套，不许被这里覆盖；
//   3. 快捷键 Ctrl+1..7 / Ctrl+K / Alt+←→ 真的接上了，且输入框 / 弹层打开时让位；
//   4. 窄窗口 Tab 换行，不再用横向滚动把后几组藏起来。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { appCss as readAppCss } from './_css.mjs'

const app = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
// 2026-11-17：App.vue 的样式整体抽到 src/app.css，样式类断言改查该文件
// 2026-11-21：该表又按段拆到 src/styles/app/*.css，入口只剩 @import 清单（见 test/_css.mjs）
const appCss = readAppCss()
// 2026-11-20：记住上次分组 / 切组 / 回顶 / 快捷键整域沉到该 composable（App.vue 有行数棘轮），
// 行为断言改读域文件，App.vue 侧只钉「有没有接上」
const tabSrc = fs.readFileSync(new URL('../src/composables/useTabSwitch.ts', import.meta.url), 'utf8')

test('记住上次 Tab：只存 localStorage，非法值 / 无值回「外观」', () => {
  assert.ok(tabSrc.includes("const LAST_TAB_KEY = 'whale:lastTab'"), '缺少 localStorage 键名')
  assert.ok(tabSrc.includes('function readLastTab()'), '缺少 readLastTab')
  assert.ok(tabSrc.includes('return TABS.some((t) => t.key === v)'), '读回时必须校验是 TABS 内的 key')
  assert.ok(tabSrc.includes("const activeTab = ref<TabKey>(readLastTab() || 'look')"), '冷启动默认应为外观')
  assert.ok(tabSrc.includes('localStorage.setItem(LAST_TAB_KEY, v)'), '切换分组后必须写回上次位置')
  // 接线：App.vue 必须构造本域并解构出 activeTab（模板与 usePinnedCards / useDsh 都靠它）
  assert.match(app, /} = useTabSwitch\(\{/, 'App.vue 未接入 useTabSwitch')
  assert.match(app, /const \{ activeTab, activeTabDesc, onTabClick, scrollPageTop, onSettingsKeydown \} = useTabSwitch/, 'App.vue 未解构出 Tab 域导出')
})

test('切 Tab 统一走 onTabClick：清搜索 + 回页面顶部', () => {
  const start = tabSrc.indexOf('function onTabClick(')
  const end = tabSrc.indexOf('// Alt+←/→', start)
  assert.ok(start > 0 && end > start, '找不到 onTabClick')
  const body = tabSrc.slice(start, end)
  assert.match(body, /clearSearch\(\)/, '点 Tab 应退出搜索态')
  // 切组动作收口在 composables/useTabScroll.ts（App.vue 有行数棘轮），这里只要求传对目标组
  assert.match(body, /tabScrollSwitch\(activeTab\.value, key/, '点 Tab 应切到目标组')
  assert.match(body, /scrollPageTop\)/, '点 Tab 应回顶')

  const topStart = tabSrc.indexOf('function scrollPageTop(')
  const topEnd = tabSrc.indexOf('// 点击 / 快捷键', topStart)
  assert.ok(topStart > 0 && topEnd > topStart, '找不到 scrollPageTop')
  assert.match(tabSrc.slice(topStart, topEnd), /window\.scrollTo\(\{ top: 0/, '回顶必须滚到页面顶部')

  // 模板上的 Tab 按钮必须走统一入口（旧写法 clearSearch(); activeTab = t.key 会把回顶漏掉）
  assert.ok(app.includes('@click="onTabClick(t.key)"'), 'Tab 按钮应绑定 onTabClick')
  assert.ok(!app.includes('@click="clearSearch(); activeTab = t.key"'), 'Tab 按钮仍是旧的分散写法')

  // 显示管理隐藏当前组后的自动跳组也要回顶（watch 随显隐域搬进 useCardVisibility，
  // 挂载点仍在 App.vue 的 cfg 声明之后 —— watch 创建时会立刻求值 visibleTabs）
  const cardVis = fs.readFileSync(new URL('../src/composables/useCardVisibility.ts', import.meta.url), 'utf8')
  const watchStart = cardVis.indexOf('function watchVisibleTabs(')
  const watchEnd = cardVis.indexOf('\n  return { liteOn', watchStart)
  assert.ok(watchStart > 0 && watchEnd > watchStart, '找不到 watchVisibleTabs')
  assert.match(cardVis.slice(watchStart, watchEnd), /opts\.scrollPageTop\(\)/, '自动跳组也要回顶')
  assert.match(app, /^watchVisibleTabs\(\)$/m, 'App.vue 未在 cfg 声明之后挂载自动跳组')
})

test('切分组记忆滚动位置：关时回顶，开时恢复该组位置', () => {
  // 逻辑外置在 composable 里（App.vue 行数棘轮），这里钉住它的三条分支
  const src = fs.readFileSync(new URL('../src/composables/useTabScroll.ts', import.meta.url), 'utf8')
  assert.match(src, /if \(from === to\)/, '点当前组要单独处理')
  assert.match(src, /delete memo\[to\]/, '点当前组要清掉该组的记忆位置')
  assert.match(src, /if \(!keep\(\)\)/, '开关关着时应直接切组 + 回顶')
  assert.match(src, /setTab\(to\)/, '应切到目标组')
  assert.match(src, /window\.scrollY/, '应记住当前组的滚动位置')
  assert.match(src, /window\.scrollTo\(\{ top: target/, '应恢复目标组的位置')
})

test('快捷键：Ctrl+1..7 / Ctrl+K / Alt+←→，输入框与弹层内让位', () => {
  // 2026-11-21：注册 / 注销随生命周期下沉到 useAppLifecycle.ts（行为仍在域文件）
  const life = fs.readFileSync(new URL('../src/composables/useAppLifecycle.ts', import.meta.url), 'utf8')
  assert.ok(life.includes("window.addEventListener('keydown', deps.onSettingsKeydown)"), '快捷键未注册')
  assert.ok(life.includes("window.removeEventListener('keydown', deps.onSettingsKeydown)"), '快捷键未注销')

  const start = tabSrc.indexOf('function onSettingsKeydown(')
  const end = tabSrc.indexOf('\n  return { activeTab', start)
  assert.ok(start > 0 && end > start, '找不到 onSettingsKeydown')
  const body = tabSrc.slice(start, end)
  assert.match(body, /e\.ctrlKey \|\| e\.metaKey/, '要支持 Ctrl / Cmd')
  assert.match(body, /e\.key === 'k' \|\| e\.key === 'K'/, '缺少 Ctrl+K')
  assert.match(body, /focusSearch\(\)/, 'Ctrl+K 应聚焦搜索')
  assert.match(body, /\/\^\[1-9\]\$\/\.test\(e\.key\)/, '缺少 Ctrl+数字')
  assert.match(body, /switchTabByIndex\(Number\(e\.key\)\)/, 'Ctrl+数字应直达第 N 组')
  assert.match(body, /e\.altKey && !e\.ctrlKey && !e\.metaKey/, '缺少 Alt+方向键')
  assert.match(body, /e\.key === 'ArrowLeft' \|\| e\.key === 'ArrowRight'/, '缺少左右方向判断')
  assert.match(body, /switchAdjacentTab\(e\.key === 'ArrowRight' \? 1 : -1\)/, 'Alt+方向应切相邻组')
  assert.match(body, /t\.tagName === 'INPUT' \|\| t\.tagName === 'TEXTAREA' \|\| t\.tagName === 'SELECT' \|\| t\.isContentEditable/, '输入框内的 Alt+方向键不应被拦截')
  assert.match(body, /anyModalOpen\(\)/, '弹层打开时应让位')

  const modalStart = tabSrc.indexOf('function anyModalOpen(')
  const modalEnd = tabSrc.indexOf('// 设置页快捷键', modalStart)
  assert.ok(modalStart > 0 && modalEnd > modalStart, '找不到 anyModalOpen')
  const modal = tabSrc.slice(modalStart, modalEnd)
  for (const cls of ['.whale-overlay', '.display-manager-overlay', '.boot-intro', '.media-preview-box']) {
    assert.ok(modal.includes(cls), `弹层守卫漏了 ${cls}`)
  }
})

test('Tab 条：窄窗换行、快捷键提示、Ctrl+K 有可聚焦的搜索框', () => {
  const start = app.indexOf('v-for="(t, i) in visibleTabs"')
  const end = app.indexOf('</nav>', start)
  assert.ok(start > 0 && end > start, '找不到 Tab 行模板')
  const tpl = app.slice(start, end)
  assert.match(tpl, /:title="`\$\{t\.label\}（快捷键 Ctrl\+\$\{i \+ 1\}）`"/, 'Tab 应有快捷键提示')
  assert.match(tpl, /aria-current=/, '当前组应带 aria-current')
  assert.ok(tpl.includes('ref="searchInputEl"'), '搜索框缺少 ref，Ctrl+K 无法聚焦')
  assert.ok(tpl.includes('title="聚焦搜索（Ctrl+K）"'), '搜索框缺少快捷键提示')

  const rowStart = appCss.indexOf('.tab-row {')
  const rowEnd = appCss.indexOf('}', rowStart)
  assert.ok(rowStart > 0 && rowEnd > rowStart, '找不到 .tab-row 样式')
  const rowCss = appCss.slice(rowStart, rowEnd)
  assert.match(rowCss, /flex-wrap:\s*wrap/, '窄窗口应换行，不再横向滚动藏组')
  assert.doesNotMatch(rowCss, /overflow-x/, 'Tab 行不应再横向滚动')
  assert.ok(!appCss.includes('.tab-row::-webkit-scrollbar'), '横向滚动的滚动条隐藏规则应一并删除')
})
