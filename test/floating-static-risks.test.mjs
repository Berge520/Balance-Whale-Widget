/*
 * 挂件页静态风险闸门（node --test，纯源码静态检查）。
 *
 * 背景：v1.17.1 的白屏事故是「顶层 var 初始化时读到后面才声明的变量」——不抛语法错，
 * 只在运行时抛 TypeError，整页 IIFE 中断。这类问题没法靠普通单测覆盖（页面依赖 DOM/宿主），
 * 但可以静态扫描出来。另外两类同源风险也一并钉住：
 *   ① 高频函数（每秒 / 每次 render 调用）里注册事件监听器 —— 会随调用次数叠加，越用越卡；
 *   ② innerHTML 里拼用户内容 —— 本地页面也可能被配置 / 待办文本注入。
 *
 * 只扫 floating-page.js 的顶层初始化表达式与指定高频函数；函数体内部的普通引用是运行时执行，
 * 不在检查范围（那是安全的）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const page = fs.readFileSync(new URL('../public/floating-page.js', import.meta.url), 'utf8')

// 跳过注释 / 字符串，返回新位置（不是这些时返回原位置）
function skipNonCode(text, j) {
  const c = text[j]
  if (c === '/' && text[j + 1] === '/') {
    const k = text.indexOf('\n', j)
    return k < 0 ? text.length : k
  }
  if (c === '/' && text[j + 1] === '*') {
    const k = text.indexOf('*/', j + 2)
    return k < 0 ? text.length : k + 2
  }
  if (c === '"' || c === "'" || c === '`') {
    const q = c
    j++
    while (j < text.length) {
      if (text[j] === '\\') { j += 2; continue }
      if (text[j] === q) return j + 1
      j++
    }
    return j
  }
  return j
}

// 提取 IIFE 内所有顶层声明：{ name, kind, pos, expr }
function topLevelDecls(src) {
  const open = src.indexOf('(function () {')
  const close = src.lastIndexOf('})()')
  const bodyStart = src.indexOf('{', open) + 1
  const end = close
  const decls = []
  let depth = 0
  let j = bodyStart
  while (j < end) {
    const ch = src[j]
    if (ch === '/' || ch === '"' || ch === "'" || ch === '`') {
      const nj = skipNonCode(src, j)
      if (nj !== j) { j = nj; continue }
    }
    if (ch === '(' || ch === '[' || ch === '{') { depth++; j++; continue }
    if (ch === ')' || ch === ']' || ch === '}') { depth--; j++; continue }
    if (depth === 0) {
      let k = j - 1
      while (k >= bodyStart && (src[k] === ' ' || src[k] === '\t' || src[k] === '\r')) k--
      const atLineStart = k < bodyStart || src[k] === '\n'
      if (atLineStart) {
        const rest = src.slice(j, j + 16)
        if (/^var\s+[A-Za-z_$][\w$]*/.test(rest)) {
          let e = j
          let d2 = 0
          while (e < end) {
            const c2 = src[e]
            if (c2 === '/' || c2 === '"' || c2 === "'" || c2 === '`') {
              const nj = skipNonCode(src, e)
              if (nj !== e) { e = nj; continue }
            }
            if (c2 === '(' || c2 === '[' || c2 === '{') d2++
            else if (c2 === ')' || c2 === ']' || c2 === '}') d2--
            else if (c2 === ';' && d2 === 0) break
            e++
          }
          const stmt = src.slice(j, e)
          // 多变量声明按顶层逗号拆（var a = 1, b = 2）
          const parts = []
          let seg = ''
          let pd = 0
          for (let q = 3; q < stmt.length; q++) {
            const c2 = stmt[q]
            if (c2 === '/' || c2 === '"' || c2 === "'" || c2 === '`') {
              const nj = skipNonCode(stmt, q)
              if (nj !== q) { seg += stmt.slice(q, nj); q = nj - 1; continue }
            }
            if (c2 === '(' || c2 === '[' || c2 === '{') pd++
            else if (c2 === ')' || c2 === ']' || c2 === '}') pd--
            if (c2 === ',' && pd === 0) { parts.push(seg); seg = ''; continue }
            seg += c2
          }
          parts.push(seg)
          for (const p of parts) {
            const nm = /^\s*([A-Za-z_$][\w$]*)\s*=/.exec(p)
            if (nm) decls.push({ name: nm[1], kind: 'var', pos: j, expr: p.slice(p.indexOf('=') + 1) })
          }
          j = e + 1
          continue
        }
        const fm = /^function\s+([A-Za-z_$][\w$]*)/.exec(rest)
        if (fm) {
          decls.push({ name: fm[1], kind: 'function', pos: j })
          let k2 = j
          while (k2 < end && src[k2] !== '{') k2++
          let d2 = 0
          while (k2 < end) {
            const c2 = src[k2]
            if (c2 === '/' || c2 === '"' || c2 === "'" || c2 === '`') {
              const nj = skipNonCode(src, k2)
              if (nj !== k2) { k2 = nj; continue }
            }
            if (c2 === '{') d2++
            else if (c2 === '}') { d2--; if (d2 === 0) { k2++; break } }
            k2++
          }
          j = k2
          continue
        }
      }
    }
    j++
  }
  return decls
}

// 取函数体文本（含嵌套花括号配对）；找不到返回 ''
function functionBody(src, name) {
  const idx = src.indexOf('function ' + name + '(')
  if (idx < 0) return ''
  let j = idx
  while (j < src.length && src[j] !== '{') j++
  if (j >= src.length) return ''
  let depth = 0
  const start = j
  while (j < src.length) {
    const ch = src[j]
    if (ch === '/' || ch === '"' || ch === "'" || ch === '`') {
      const nj = skipNonCode(src, j)
      if (nj !== j) { j = nj; continue }
    }
    if (ch === '{') depth++
    else if (ch === '}') { depth--; if (depth === 0) return src.slice(start, j + 1) }
    j++
  }
  return ''
}

test('顶层 var 初始化表达式不得引用「后面才声明」的顶层 var（v1.17.1 白屏同款）', () => {
  const decls = topLevelDecls(page)
  assert.ok(decls.length > 300, '顶层声明数量异常（扫描器可能失效）')
  const firstVar = new Map()
  for (const d of decls) if (d.kind === 'var' && !firstVar.has(d.name)) firstVar.set(d.name, d)

  const bad = []
  for (const d of decls) {
    if (d.kind !== 'var' || !d.expr) continue
    // 去掉注释 / 字符串 / 函数体（函数体是运行时执行，不算初始化期依赖）
    const text = d.expr
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\/\/[^\n]*/g, ' ')
      .replace(/'(?:\\.|[^'\\])*'/g, ' ')
      .replace(/"(?:\\.|[^"\\])*"/g, ' ')
      .replace(/`(?:\\.|[^`\\])*`/g, ' ')
      .replace(/function\s*[\w$]*\s*\([^)]*\)\s*\{[\s\S]*?\}/g, 'function(){}')
    for (const id of new Set(text.match(/\b[A-Za-z_$][\w$]*\b/g) || [])) {
      if (id === d.name) continue
      const target = firstVar.get(id)
      if (!target || target.pos <= d.pos) continue
      const esc = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      // 属性访问（x.name）与对象键（{ name: ... }）不算依赖
      const isProp = new RegExp('[.?.]\\s*' + esc + '\\b').test(d.expr)
      const isKey = new RegExp('[\\{,]\\s*' + esc + '\\s*:').test(d.expr)
      if (isProp) continue
      if (isKey) continue
      bad.push(`${d.name} 的初始化引用了后面声明的 ${id}`)
    }
  }
  assert.deepEqual(bad, [], '顶层初始化顺序有问题：\n' + bad.join('\n'))
})

test('高频函数内不得注册事件监听器（会随每秒 / 每次 render 叠加）', () => {
  const hot = ['render', 'applyConfig', 'bubbleTtlSweep', 'showNormalBubble', 'showRemindBubble', 'renderTodoMenu', 'syncTimerMenu']
  for (const name of hot) {
    const body = functionBody(page, name)
    assert.ok(body, `找不到函数 ${name}（改名后请同步本测试）`)
    assert.doesNotMatch(body, /\.addEventListener\s*\(/, `${name} 内出现 addEventListener：高频调用会重复叠加监听器`)
  }
})

test('innerHTML 只允许空串 / 纯静态字符串 / 常量三元，不得拼接变量', () => {
  const assigns = [...page.matchAll(/\.innerHTML\s*=\s*([^;\n]+)/g)].map((m) => m[1].trim())
  assert.ok(assigns.length > 0, '未找到 innerHTML 赋值（扫描器可能失效）')
  for (const expr of assigns) {
    const okEmpty = expr === "''" || expr === '""'
    const okStatic = /^'[^'$+]*'$/.test(expr) || /^"[^"$+]*"$/.test(expr)
    const okConstTernary = /^[A-Za-z_$][\w$]*\s*\?\s*[A-Za-z_$][\w$]*\s*:\s*[A-Za-z_$][\w$]*$/.test(expr)
    assert.ok(okEmpty || okStatic || okConstTernary, 'innerHTML 出现动态拼接（潜在注入）：' + expr)
  }
})
