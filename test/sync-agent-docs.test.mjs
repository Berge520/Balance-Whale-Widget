import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import {
  SKILL_SOURCE,
  buildTargets,
  normalize,
  renderClaudePointer,
  renderCursorRule,
  renderRuleCopy,
  renderSkillCopy,
  renderTraeRule,
  renderWindsurfRule,
  runSync,
  readSources,
} from '../scripts/sync-agent-docs.mjs'

const RULES = '# 项目规则\n\n正文一行。\n'
const SKILL = '---\nname: "utools-api"\ndescription: "技能"\n---\n\n# 技能正文\n'

test('规则副本带「自动生成」注释头并统一换行', () => {
  const out = renderRuleCopy('# 标题\r\n\r\n正文\r\n')
  assert.match(out, /^<!-- 本文件由 scripts\/sync-agent-docs\.mjs 从 AGENTS\.md 自动生成/)
  assert.ok(out.includes('# 标题\n\n正文\n'), 'CRLF 应被归一为 LF')
  assert.ok(!out.includes('\r'), '不允许残留 CR')
  assert.ok(out.endsWith('\n'), '文件应以换行结尾')
})

test('Cursor 规则：frontmatter 在首行且 alwaysApply', () => {
  const out = renderCursorRule(RULES)
  assert.ok(out.startsWith('---\ndescription: '), 'frontmatter 必须是第一行')
  assert.match(out, /\nalwaysApply: true\n/)
  assert.ok(out.includes('正文一行。'), '必须带上规则正文')
})

test('Windsurf 规则：trigger 为 always_on', () => {
  const out = renderWindsurfRule(RULES)
  assert.ok(out.startsWith('---\ntrigger: always_on\n---\n'))
  assert.ok(out.includes('正文一行。'))
})

test('Claude 入口只做 @import，不复制正文', () => {
  const out = renderClaudePointer()
  assert.match(out, /^# 项目规则\n/)
  assert.match(out, /\n@AGENTS\.md\n?$/)
  assert.ok(!out.includes('正文一行。'))
})

test('技能副本保留 frontmatter 在首行，注释插在其后', () => {
  const out = renderSkillCopy(SKILL)
  assert.ok(out.startsWith('---\nname: "utools-api"\n'), 'YAML frontmatter 不能被注释头顶掉')
  const noteAt = out.indexOf('<!-- 本文件由 scripts/sync-agent-docs.mjs')
  const bodyAt = out.indexOf('# 技能正文')
  assert.ok(noteAt > 0 && noteAt < bodyAt, '注释必须落在 frontmatter 与正文之间')
  assert.ok(out.includes('description: "技能"'), 'frontmatter 内容要原样保留')
})

test('无 frontmatter 的技能文件也能加注释头', () => {
  const out = renderSkillCopy('# 只有正文\n')
  assert.ok(out.startsWith('<!-- 本文件由 scripts/sync-agent-docs.mjs'))
  assert.ok(out.includes('# 只有正文'))
})

test('生成清单覆盖各工具入口，.trae 标记为本地不入库', () => {
  const targets = buildTargets({ rulesText: RULES, skillText: SKILL })
  const paths = targets.map((t) => t.path)
  for (const expected of [
    '.trae/rules/project_rules.md',
    '.trae/skills/utools-api/SKILL.md',
    '.claude/skills/utools-api/SKILL.md',
    'CLAUDE.md',
    '.cursor/rules/project.mdc',
    '.windsurf/rules/project.md',
    'CODEBUDDY.md',
  ]) {
    assert.ok(paths.includes(expected), `清单缺少 ${expected}`)
  }
  const local = targets.filter((t) => t.local).map((t) => t.path)
  assert.deepEqual(local.sort(), ['.trae/rules/project_rules.md', '.trae/skills/utools-api/SKILL.md'])
})

test('Trae 规则：带 alwaysApply frontmatter，正文只出现一次', () => {
  const out = renderTraeRule(RULES)
  assert.ok(out.startsWith('---\ndescription: '), 'Trae 需要 frontmatter 才认「始终生效」')
  assert.match(out, /\nalwaysApply: true\n/)
  assert.equal(out.split('# 项目规则').length - 1, 1, '正文不应被复制两遍')
})

test('AGENTS.md 自带 YAML frontmatter 时直接报错', () => {
  const root = mkdtempSync(join(tmpdir(), 'agent-docs-fm-'))
  try {
    writeFileSync(join(root, 'AGENTS.md'), '---\nfoo: 1\n---\n\n# 标题\n', 'utf8')
    mkdirSync(dirname(join(root, SKILL_SOURCE)), { recursive: true })
    writeFileSync(join(root, SKILL_SOURCE), SKILL, 'utf8')
    assert.throws(() => readSources(root), /不能带 YAML frontmatter/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('runSync：写入后校验通过，手改副本会被 --check 抓出来', () => {
  const root = mkdtempSync(join(tmpdir(), 'agent-docs-'))
  try {
    writeFileSync(join(root, 'AGENTS.md'), RULES, 'utf8')
    mkdirSync(dirname(join(root, SKILL_SOURCE)), { recursive: true })
    writeFileSync(join(root, SKILL_SOURCE), SKILL, 'utf8')

    const first = runSync({ root, write: true })
    assert.ok(first.written.length > 0, '首次生成应有写入')

    const clean = runSync({ root, write: false })
    assert.deepEqual(clean.stale, [], '刚生成的副本不应被判过期')
    assert.deepEqual(clean.missing, [], '必交副本不应缺失')

    const cursorFile = join(root, '.cursor/rules/project.mdc')
    writeFileSync(cursorFile, `${readFileSync(cursorFile, 'utf8')}\n手改一行\n`, 'utf8')
    const dirty = runSync({ root, write: false })
    assert.deepEqual(dirty.stale, ['.cursor/rules/project.mdc'], '手改的副本必须被检出')

    const again = runSync({ root, write: true })
    assert.deepEqual(again.written, ['.cursor/rules/project.mdc'], '--write 应把副本修回去')
    assert.deepEqual(runSync({ root, write: false }).stale, [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('normalize 去掉 BOM 并统一 CRLF', () => {
  assert.equal(normalize('\uFEFFa\r\nb\r\n'), 'a\nb\n')
})
