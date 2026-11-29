/*
 * 日志隔离闸门（node --test，零依赖）。
 *
 * 2026-11-29 修污染背景：15 个测试文件手写 `getPath: () => os.tmpdir()` 作 utools
 * 桩。log.js 在**模块加载时**就取 getPath('temp') 当落盘位，桩一挂，测试日志直接
 * 写进用户真实的 %TEMP%\whale-debug.log —— 实测 8 千多行 mock 痕迹，把真实现场
 * 挤进轮转 .1，用户取证时看到的全是假故障（ENOSPC / 快照损坏 / 供应链拦截）。
 *
 * 本闸门保证这种事不会复发：凡在 test/*.test.mjs 里出现「getPath 桩返回 os.tmpdir()」
 * 的形态（带注释、跨行、块注释都要拦），构建即失败。与本仓库其它 check-* 闸门
 * （check-dead-settings / check-shared 等）同一思路：先证干净样本全绿，再证每种
 * 该红的写法必红，再扫真实仓库。
 *
 * 为什么是「源码扫描」而不是「跑测试时断言」：污染发生在 log.js **模块加载**那一瞬，
 * 测试进程里桩一旦生效就已经写盘了，事后断言只能报警不能止损。扫描在测试**发起前**
 * 就把违规写法挡在门外。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TEST_DIR = path.join(ROOT, 'test')

/**
 * 在源码里找「getPath 桩指向 os.tmpdir()」的写法。
 *
 * 匹配的形态（都是真实出现过的手写桩）：
 *   getPath: () => os.tmpdir(),
 *   getPath: () => os.tmpdir(), // 尾注释
 *   getPath: () =>
 *     os.tmpdir(),
 *   getPath: () => /* 块注释 *\/ os.tmpdir(),
 *   getPath: function () { return os.tmpdir() },
 *
 * 不匹配（这些是正当的）：
 *   getPath: () => LOG_DIR,          // 已隔离的目录
 *   getPath: () => tmp,              // 本文件独占目录
 *   os.tmpdir()                      // 没有 getPath 桩（如 mkdtempSync 建目录）
 */
function hasPollutingStub(code) {
  // 先剥注释：注释里提到这条规则的说明文字不能算污染
  const noComments = code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
  // 再剥字符串字面量：样本数组里演示用字符串不算真实桩。
  // 注意顺序：先剥「行注释」再剥「字符串」—— 若字符串里带 `//`，
  // 先剥字符串会把注释内容配对错乱（引号出现在注释里是常见事）。
  const noStrings = noComments
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, '``')

  // 三种形态：箭头函数 / function 表达式 / 对象方法简写。
  // 前两种之间允许换行与空白，第三种要求 `return os.tmpdir()` 紧跟。
  const patterns = [
    /getPath\s*:\s*\(\)\s*=>\s*os\s*\.\s*tmpdir\s*\(\s*\)/,
    /getPath\s*:\s*function\s*\([^)]*\)\s*\{\s*return\s*os\s*\.\s*tmpdir\s*\(\s*\)\s*;?\s*\}/,
    /getPath\s*:\s*\(\s*\)\s*=>\s*\{?\s*(?:\/\*[\s\S]*?\*\/\s*)?os\s*\.\s*tmpdir\s*\(\s*\)/,
    /getPath\s*:\s*\(\s*\)\s*=>\s*\{\s*return\s*os\s*\.\s*tmpdir\s*\(\s*\)\s*;?\s*\}/,
  ]
  return patterns.some((re) => re.test(noStrings))
}

// ── ① 干净样本必须全绿 ──
test('干净样本：getPath 指向独占目录的桩不拦', () => {
  const samples = [
    `globalThis.utools = {
  getPath: () => LOG_DIR,
}`,
    `globalThis.utools = {
  getPath: () => tmp,
}`,
    `const baseStub = {
  getPath: () => myTempDir,
}`,
    // 即便值很长、跨行，只要不是 os.tmpdir() 就放行
    `getPath: (k) => (k === 'temp' ? LOG_DIR : ''),`,
    // 用 os.tmpdir() 建目录但没做 getPath 桩 —— 正当
    `const LOG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-log-'))`,
  ]
  for (const s of samples) {
    assert.equal(hasPollutingStub(s), false, `不该拦：\n${s}`)
  }
})

// ── ② 每种该红的写法必红 ──
test('污染样本：指向 os.tmpdir() 的 getPath 桩必须拦下', () => {
  const bad = [
    `getPath: () => os.tmpdir(),`,
    `getPath: () => os.tmpdir(), // 注释`,
    `getPath: () =>
    os.tmpdir(),`,
    `getPath: () => /* 块注释 */ os.tmpdir(),`,
    `getPath: function () { return os.tmpdir() },`,
    `getPath: () => { return os.tmpdir() },`,
  ]
  for (const s of bad) {
    assert.ok(hasPollutingStub(s), `必须拦下：\n${s}`)
  }
})

// ── ③ 真实仓库扫描 ──
test('真实仓库：test/*.test.mjs 不得含有指向 os.tmpdir() 的 getPath 桩', () => {
  const files = fs.readdirSync(TEST_DIR).filter(
    (f) => f.endsWith('.test.mjs') && f !== 'check-log-isolation.test.mjs',
  ) // 跳过自身：本文件里那些 getPath/os.tmpdir 是样本字符串，不是真实桩
  let polluting = 0
  for (const f of files) {
    const code = fs.readFileSync(path.join(TEST_DIR, f), 'utf8')
    if (hasPollutingStub(code)) {
      polluting++
      console.error(`  ⚠️ ${f} 含指向 os.tmpdir() 的 getPath 桩`)
    }
  }
  assert.equal(polluting, 0, `发现 ${polluting} 个测试文件会把日志写进真实 %TEMP%\\whale-debug.log`)
})