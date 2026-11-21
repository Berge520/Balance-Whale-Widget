/*
 * dsh 诊断的纯函数层（CommonJS，零依赖叶子）。
 *
 * 为什么单独成文件：diagnostics.js 顶到 700 行体积棘轮，而下面这些函数**不读文件、不探测端口、
 * 不 require 任何宿主能力**，只吃字符串 / 结果对象；拆出来既让 diagnostics.js 回到可通读的量级，
 * 也让单测能直接喂样例（不必为了测一行缩进判定去搭 home 目录）。
 *
 * 依赖方向：本模块零 require（不引 constants / log / util），只被 diagnostics.js 引用；
 * 测试经 loadLib('diagnostics-pure') 直接加载，不需要 utools 桩。
 */

// severity → 文本标记（§3.6 映射表）。
// 注意「有结论：无事」([✓]) 与「没查出来」(warning→[!]) 必须区分开（D26）
function markOf(result) {
  if (!result || typeof result !== 'object') return '[✗]'
  if (result.threw) return '[✗]'
  const lv = severestLevel(result.findings)
  if (lv === 'error') return '[✗]'
  if (lv === 'warn') return '[!]'
  return '[✓]'
}

// 取一组 finding 里最严重的一级。empty → ''（无 finding）
function severestLevel(findings) {
  const list = Array.isArray(findings) ? findings : []
  let has = ''
  for (const f of list) {
    const lv = String((f && f.level) || '')
    if (lv === 'error') return 'error'
    if (lv === 'warn') has = 'warn'
  }
  return has
}

// 单个检查项结果 → severity（供折叠头统计「N 项通过 · M 项异常」）
// D26 连带：C5 的「无法判定」是 warning，不得让整轮 ok:false
function severityOf(result) {
  if (!result || typeof result !== 'object') return 'critical'
  if (result.threw) return 'critical'
  const lv = severestLevel(result.findings)
  if (lv === 'error') return 'critical'
  if (lv === 'warn') return 'warning'
  return 'ok'
}

// 按 severity 倒序（D12）：error 在最前，其次 warn，最后无 finding 的 [✓] 项。
// 同级保持原有顺序（stable），让结果在多次刷新间位置稳定
function orderResults(results) {
  const list = Array.isArray(results) ? results.slice() : []
  const rank = (r) => {
    const s = severityOf(r)
    return s === 'critical' ? 0 : (s === 'warning' ? 1 : 2)
  }
  return list
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (rank(a.r) - rank(b.r)) || (a.i - b.i))
    .map((x) => x.r)
}

// ── C3：cordis.patch.yml 行级扫描（D9：只做行级字符串操作，不 parse）──
// 检测四类结构性异常：
//   1. 缩进跳变（比上一有效行深 2 级以上，或用了 Tab）
//   2. `- id:` 缺值 / 值被引号截断
//   3. `!!js` 标签未闭合（被行内截断）
//   4. 重复 id
// 返回 Finding[]（level ∈ ok/warn/error）
function scanPatchLines(text) {
  const findings = []
  const src = String(text == null ? '' : text)
  if (!src.trim()) return findings
  const lines = src.split(/\r?\n/)
  const seenIds = Object.create(null)
  let prevIndent = -1
  let prevLineNo = 0
  let idCount = 0

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const lineNo = i + 1
    // 空行 / 纯注释行不参与缩进与结构判断
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    // ── 缩进 ──
    const indentStr = raw.slice(0, raw.length - raw.replace(/^[ \t]*/, '').length)
    if (indentStr.indexOf('\t') >= 0) {
      findings.push({ level: 'error', text: '第 ' + lineNo + ' 行用了 Tab 缩进', hint: 'YAML 禁止 Tab 缩进，请改成空格' })
    }
    const indent = indentStr.replace(/\t/g, '  ').length
    // 跳变：比上一有效行深超过 2 级，且不是进入列表项的子键
    if (prevIndent >= 0 && indent - prevIndent > 2 && !trimmed.startsWith('-')) {
      findings.push({
        level: 'warn',
        text: '第 ' + lineNo + ' 行缩进从 ' + prevIndent + ' 跳到 ' + indent,
        hint: '（上一有效行是第 ' + prevLineNo + ' 行）YAML 缩进跳变常导致解析失败，请核对',
      })
    }
    prevIndent = indent
    prevLineNo = lineNo

    // ── `- id:` 缺值 / 被截断 ──
    const idm = /^-\s*id\s*:\s*(.*)$/.exec(trimmed)
    if (idm) {
      idCount++
      const val = idm[1].trim()
      // 去掉成对引号后再看是否为空
      const bare = val.replace(/^(['"])(.*)\1$/, '$2').trim()
      if (!val) {
        findings.push({ level: 'error', text: '第 ' + lineNo + ' 行的 `- id:` 没有值', hint: 'patch 必须指明要替换哪个条目 id' })
      } else if (!bare) {
        findings.push({ level: 'error', text: '第 ' + lineNo + ' 行的 `- id:` 只有引号没有内容', hint: '引号被截断，值丢失' })
      } else if (seenIds[bare]) {
        findings.push({
          level: 'warn',
          text: '第 ' + lineNo + ' 行重复的 id "' + bare + '"',
          hint: '第 ' + seenIds[bare] + ' 行已出现过；patch 按 id 整体替换，重复项只有最后一个生效',
        })
      } else {
        seenIds[bare] = lineNo
      }
    }

    // ── `!!js` 标签未闭合 ──
    if (/!!js\b/.test(trimmed)) {
      const q = (trimmed.match(/['"]/g) || []).length
      if (q % 2 === 1) {
        findings.push({
          level: 'error',
          text: '第 ' + lineNo + ' 行的 `!!js` 引号未闭合',
          hint: '行内被截断，YAML 解析会失败',
        })
      }
    }
  }

  // 结构性提示：文件里有内容但一个 id 都没有
  if (idCount === 0 && findings.length === 0) {
    findings.push({
      level: 'warn',
      text: 'patch 文件里没有任何 `- id:` 条目',
      hint: 'cordis.patch.yml 靠 id 定位要替换的条目；空 patch 不会生效（若本意如此可忽略）',
    })
  }
  return findings
}

// 抽出 patch 里的 `- id: X` 及其行号
function extractPatchIds(text) {
  const out = []
  const lines = String(text || '').split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const m = /^-\s*id\s*:\s*(.*)$/.exec(lines[i].trim())
    if (!m) continue
    const bare = m[1].trim().replace(/^(['"])(.*)\1$/, '$2').trim()
    if (bare) out.push({ id: bare, line: i + 1 })
  }
  return out
}

// ── C4：settings.yaml 行级扫描（D9：只做行级字符串操作，不 parse）──
// 从 C4 detect 里抽出的纯函数：只数顶层键、认 Tab 缩进与漏冒号，返回 { keys, findings }。
// 文件读取与 summary 文案留在 diagnostics.js —— 那里才知道「文件不存在」与「读失败」的区别。
function scanSettingsYaml(text) {
  const findings = []
  let keys = 0
  const lines = String(text == null ? '' : text).split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const t = raw.trim()
    if (!t || t.startsWith('#')) continue
    // 顶层键：无缩进的 `key:` 形式
    if (/^[A-Za-z0-9_-]+\s*:/.test(raw)) keys++
    if (raw.indexOf('\t') >= 0) {
      findings.push({ level: 'error', text: '第 ' + (i + 1) + ' 行用了 Tab 缩进', hint: 'YAML 禁止 Tab，请改成空格' })
    }
    // 顶层键后面紧跟一个更深缩进的行，但该键没有值也没冒号 —— 典型的键值错位
    if (/^[A-Za-z0-9_-]+\s+\S/.test(raw)) {
      findings.push({
        level: 'warn',
        text: '第 ' + (i + 1) + ' 行疑似漏了冒号',
        hint: raw.trim().slice(0, 60),
      })
    }
  }
  if (!keys && !findings.length) {
    findings.push({ level: 'warn', text: 'settings.yaml 里没读到任何顶层配置项', hint: '文件可能被截断或格式异常' })
  }
  return { keys: keys, findings: findings }
}

module.exports = {
  markOf,
  severestLevel,
  severityOf,
  orderResults,
  scanPatchLines,
  extractPatchIds,
  scanSettingsYaml,
}
