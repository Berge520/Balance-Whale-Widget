/*
 * 设置页「标签 + 下拉」行（.field.row）的可读性钉子。
 *
 * 真实 bug：长标签（带 <em> 说明，如「打开 Web UI 时用（只影响…）」）在窄卡片里
 * 按 max-content 占位，而 select 是 flex:1（basis=0）。收缩发生时 basis=0 的一侧被优先压，
 * select 只剩边框宽度，选项文字完全看不见 —— 在内置浏览器的窄窗口里尤其明显。
 *
 * 修法：给 .field.row select 一个 min-width 下限，让超长标签靠 overflow-wrap:anywhere
 * 自己换行收缩。这里钉三件事：
 *   ① select 有 flex:1（吃满剩余宽度）—— 基线的字号/配色另由 10-form.css 管；
 *   ② select 有 min-width 下限（防止再次被压到 0）；
 *   ③ label 有 overflow-wrap:anywhere（长中文标签能换行收缩，而不是把行撑爆）。
 * 三者缺一，窄窗口下下拉就又看不见了。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mainCss } from './_css.mjs'

const css = mainCss()

/** 取 .field.row select 规则块（去掉注释后按选择器精确定位，避免匹配到 .field.row select.auto） */
function ruleBlock(selector) {
  const noComment = css.replace(/\/\*[\s\S]*?\*\//g, '')
  // 选择器后紧跟 {，取到配平的 }；用 lastIndexOf 躲开 .field.check .label 等同前缀干扰
  const re = new RegExp('(^|\\})' + selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}', 'm')
  const m = re.exec(noComment)
  assert.ok(m, `全局样式里找不到规则 ${selector}`)
  return m[2]
}

test('.field.row select 保住 flex:1 与可读宽度下限', () => {
  const sel = ruleBlock('.field.row select')
  assert.match(sel, /flex\s*:\s*1\b/, '下拉要吃满剩余宽度（flex:1）')
  const min = /min-width\s*:\s*(\d+)px/.exec(sel)
  assert.ok(min, '下拉必须有 min-width 下限，否则长标签会把选项文字挤没')
  assert.ok(Number(min[1]) >= 120, `下拉宽度下限 ${min[1]}px 太小，选项文字仍显示不全`)
})

test('长标签能换行收缩，不把下拉所在行撑爆', () => {
  // .label 的 overflow-wrap:anywhere 是长中文标签收缩的前提（flex:0 1 auto 默认不换行会溢出）
  const label = ruleBlock('.label')
  assert.match(label, /flex\s*:\s*0\s+1\s+auto/, '.label 要可收缩（flex:0 1 auto）')
  assert.match(label, /overflow-wrap\s*:\s*anywhere/, '长标签需要 overflow-wrap:anywhere 才能换行收缩')
})
