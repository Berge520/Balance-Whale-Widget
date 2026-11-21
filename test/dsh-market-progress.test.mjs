// dsh 插件市场 · 进度回显子域契约（2026-11-20 第六批，从 useDshMarket.ts 拆出）
import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

test('进度回显只收注入，不反向引用市场域', () => {
  const src = read('src/composables/dsh/useDshMarketProgress.ts')
  assert.match(src, /export function useDshMarketProgress\(/)
  assert.doesNotMatch(src, /from '\.\/useDshMarket'/)
  for (const injected of ['services', 'dsh', 'plan']) {
    assert.match(src, new RegExp(`\\b${injected}\\b`), '注入项缺 ' + injected)
  }
})

test('计时器与 DOM 引用归子域，父域只调 start / stop', () => {
  const src = read('src/composables/dsh/useDshMarketProgress.ts')
  assert.match(src, /window\.setInterval\(dshMarketTick, DSH_MARKET_TICK_MS\)/)
  assert.match(src, /function dshMarketTickStop\(\)/)
  // 起表只清计时器、不能顺手把 ticking 置回 false，否则进度区整块渲染不出来
  assert.match(src, /dshMarketTicking\.value = true/)
  const market = read('src/composables/dsh/useDshMarket.ts')
  assert.match(market, /useDshMarketProgress\(\{/)
  assert.match(market, /\.\.\.dshMarketProgress/)
  assert.match(market, /const \{ dshMarketTickStart, dshMarketTickStop \} = dshMarketProgress/)
  // 旧实现不许残留：这几处一旦重复定义就会出现两份状态，模板读到的和宿主写的不是同一份
  for (const gone of ['function dshMarketTailOf', 'function dshMarketTick()', 'function dshMarketPhaseText', 'function dshMarketElapsedText']) {
    assert.ok(!market.includes(gone), '市场域仍残留旧实现：' + gone)
  }
})

test('阶段旁白拿 plan().needsBuild 选开场白，且不硬说「在建快照」', () => {
  const src = read('src/composables/dsh/useDshMarketProgress.ts')
  assert.match(src, /plan\(\)\?\.needsBuild/)
  // taskkill 尾巴不许兜底说 pnpm 在跑（2026-09-25 用户实测打回的坑）
  assert.match(src, /taskkill/)
})
