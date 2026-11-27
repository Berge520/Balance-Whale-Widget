#!/usr/bin/env node
/**
 * 把项目规则与技能从「真源」同步到各 AI 工具自己的入口文件。
 *
 * 真源只有两处：
 *   - AGENTS.md                          （项目规则；DSH / Codex / Cursor / Windsurf / Qoder 直接读）
 *   - .agents/skills/utools-api/SKILL.md （技能；DSH 的项目级技能根 .agents/skills 直接扫）
 *
 * 其余工具靠本脚本生成副本，避免同一份规则手抄多份后漂移：
 *   Trae        .trae/rules/project_rules.md、.trae/skills/utools-api/SKILL.md（本地，不入库）
 *   Claude Code CLAUDE.md（@import 指针）、.claude/skills/utools-api/SKILL.md
 *   Cursor      .cursor/rules/project.mdc（frontmatter alwaysApply）
 *   Windsurf    .windsurf/rules/project.md（frontmatter trigger: always_on）
 *   CodeBuddy   CODEBUDDY.md
 *   Qoder       无需生成：直接读根目录 AGENTS.md
 *
 * 用法：
 *   node scripts/sync-agent-docs.mjs --write   生成 / 覆盖副本
 *   node scripts/sync-agent-docs.mjs --check   只校验（prebuild 用；不一致直接失败）
 *
 * 用副本而不是软链接：Windows 建软链接需要管理员或开发者模式，换机器就断。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const RULES_SOURCE = 'AGENTS.md'
export const SKILL_SOURCE = '.agents/skills/utools-api/SKILL.md'

const MARK = (src) =>
  `<!-- 本文件由 scripts/sync-agent-docs.mjs 从 ${src} 自动生成，请勿手改；改真源后跑 npm run agent-docs。 -->`

/** 统一成 LF 再比较 / 写入，避免 Windows 检出时的 CRLF 造成假不一致。 */
export function normalize(text) {
  return text.replace(/\r\n/g, '\n').replace(/^\uFEFF/, '')
}

function withTrailingNewline(text) {
  return text.endsWith('\n') ? text : `${text}\n`
}

/** 规则正文的通用副本：注释头 + 原文。 */
export function renderRuleCopy(body, src = RULES_SOURCE) {
  return withTrailingNewline(`${MARK(src)}\n\n${normalize(body)}`)
}

/** Trae 规则文件：只有带 frontmatter 才会被当成「始终生效」的全局规则。 */
export function renderTraeRule(body, src = RULES_SOURCE) {
  return withTrailingNewline(
    [
      '---',
      'description: uTools 插件（小鲸鱼余额挂件）开发全局规则',
      'alwaysApply: true',
      '---',
      '',
      MARK(src),
      '',
      normalize(body),
    ].join('\n'),
  )
}

/** Cursor 规则文件：frontmatter 必须在首行，注释头只能排在它后面。 */
export function renderCursorRule(body, src = RULES_SOURCE) {
  return withTrailingNewline(
    [
      '---',
      'description: 小鲸鱼余额挂件项目规则（自动生成，真源 AGENTS.md）',
      'alwaysApply: true',
      '---',
      '',
      MARK(src),
      '',
      normalize(body),
    ].join('\n'),
  )
}

/** Windsurf 规则文件：trigger: always_on 让它常驻上下文。 */
export function renderWindsurfRule(body, src = RULES_SOURCE) {
  return withTrailingNewline(
    ['---', 'trigger: always_on', '---', '', MARK(src), '', normalize(body)].join('\n'),
  )
}

/** Claude Code 的 CLAUDE.md：用 @import 指向真源，不复制正文。 */
export function renderClaudePointer(src = RULES_SOURCE) {
  return withTrailingNewline(
    ['# 项目规则', '', `本项目规则维护在 \`${src}\`，本文件只是入口。`, '', `@${src}`, ''].join('\n'),
  )
}

/** 技能副本：SKILL.md 的 YAML frontmatter 必须留在首行，提示注释插在它后面。 */
export function renderSkillCopy(body, src = SKILL_SOURCE) {
  const text = normalize(body)
  const note = MARK(src)
  if (!text.startsWith('---\n')) return withTrailingNewline(`${note}\n\n${text}`)
  const end = text.indexOf('\n---', 4)
  if (end === -1) return withTrailingNewline(`${note}\n\n${text}`)
  const close = text.indexOf('\n', end + 1)
  const head = text.slice(0, close + 1)
  const rest = text.slice(close + 1)
  return withTrailingNewline(`${head}\n${note}\n${rest}`)
}

/**
 * 生成清单。local=true 的目标不入库（.trae/ 整体被 .gitignore 忽略），
 * 换机器上没生成过也算正常，--check 时缺失直接跳过。
 */
export function buildTargets({ rulesText, skillText }) {
  return [
    {
      path: '.trae/rules/project_rules.md',
      local: true,
      content: renderTraeRule(rulesText),
    },
    {
      path: '.trae/skills/utools-api/SKILL.md',
      local: true,
      content: renderSkillCopy(skillText),
    },
    {
      path: '.claude/skills/utools-api/SKILL.md',
      local: false,
      content: renderSkillCopy(skillText),
    },
    {
      path: 'CLAUDE.md',
      local: false,
      content: renderClaudePointer(),
    },
    {
      path: '.cursor/rules/project.mdc',
      local: false,
      content: renderCursorRule(rulesText),
    },
    {
      path: '.windsurf/rules/project.md',
      local: false,
      content: renderWindsurfRule(rulesText),
    },
    {
      path: 'CODEBUDDY.md',
      local: false,
      content: renderRuleCopy(rulesText),
    },
  ]
}

export function readSources(root = ROOT) {
  const rulesText = normalize(readFileSync(join(root, RULES_SOURCE), 'utf8'))
  // AGENTS.md 是给 Codex / DSH 等直接读的纯 Markdown，塞 YAML frontmatter 会在
  // Cursor / Windsurf 的副本里变成第二段 frontmatter（解析器只认第一段），
  // Trae 需要的 frontmatter 由 renderTraeRule 单独加。
  if (rulesText.startsWith('---\n')) {
    throw new Error(`${RULES_SOURCE} 不能带 YAML frontmatter：Trae 的 frontmatter 由 renderTraeRule 生成`)
  }
  return {
    rulesText,
    skillText: normalize(readFileSync(join(root, SKILL_SOURCE), 'utf8')),
  }
}

/** 返回 { written, stale, missing, skipped }，不做 IO 之外的判断。 */
export function runSync({ root = ROOT, write = false, targets } = {}) {
  const list = targets ?? buildTargets(readSources(root))
  const result = { written: [], stale: [], missing: [], skipped: [] }

  for (const target of list) {
    const abs = join(root, target.path)
    const expected = withTrailingNewline(target.content)
    const exists = existsSync(abs)

    if (!exists) {
      if (target.local) {
        result.skipped.push(target.path)
        continue
      }
      result.missing.push(target.path)
      if (write) {
        mkdirSync(dirname(abs), { recursive: true })
        writeFileSync(abs, expected, 'utf8')
        result.written.push(target.path)
      }
      continue
    }

    const actual = normalize(readFileSync(abs, 'utf8'))
    if (actual === expected) continue

    if (write) {
      writeFileSync(abs, expected, 'utf8')
      result.written.push(target.path)
    } else {
      result.stale.push(target.path)
    }
  }

  return result
}

function main(argv) {
  const write = argv.includes('--write')
  const result = runSync({ write })

  if (write) {
    if (result.written.length === 0) {
      console.log('[agent-docs] 所有副本已是最新，无需改动')
    } else {
      console.log(`[agent-docs] 已生成 ${result.written.length} 个副本：`)
      for (const p of result.written) console.log(`  - ${p}`)
    }
    return 0
  }

  if (result.stale.length === 0 && result.missing.length === 0) {
    console.log('[agent-docs] 副本与真源一致')
    return 0
  }

  console.error('[agent-docs] 副本与真源不一致：')
  for (const p of result.stale) console.error(`  - 内容过期：${p}`)
  for (const p of result.missing) console.error(`  - 文件缺失：${p}`)
  console.error('[agent-docs] 请改真源（AGENTS.md / .agents/skills/），再跑 npm run agent-docs')
  return 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
