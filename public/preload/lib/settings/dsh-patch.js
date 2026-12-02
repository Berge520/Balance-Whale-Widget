/*
 * settings 域模块：dsh 插件开关（计划书 §6.2 E2）的宿主实现。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4 · P1 宿主切面），方法体一字未改。
 * 依赖只向上（log / util），**不得 require settings** —— 否则成环。
 * dsh-backup（`dshHome()` 推导配置目录）与 dsh-patch（行级解析 / 改写）都由装配层作为位置参数
 * 注入：本模块文件头承诺过「不拖动惰性家族」，此前曾顶层 require 这两个文件，与承诺相反
 * （实测虽只多吃 60KB 叶子、没拖到 155KB 的 dsh 核心，但契约不该靠体积侥幸）。工厂形态：
 * `require('./settings/dsh-patch')({ dshPatch, dshBackup })`
 */
const fs = require('fs')
const path = require('path')
const { log, logErr } = require('../log')
const { readTextSafe, writeFileAtomicSync, errMsg, validProfile } = require('../util')

// 同 id 多段时**实际生效**的 disabled 值（后出现的段覆盖先出现的段）——
// 回读校验必须按它判，不能拿「第一条」当结果（见 toggleDshPatchItem 的注释）
const effectiveDisabled = (parsed, id) => {
  const list = parsed.items.filter((it) => it.id === id)
  return list.length ? list[list.length - 1].disabled : false
}

function createDshPatchDomain({ dshPatch, dshBackup }) {
  // dsh-patch 的三个函数在函数体内调用；解构会立即求值，故用 getter 代理逐个转发
  const parsePatch = (...a) => dshPatch.parsePatch(...a)
  const applyToggle = (...a) => dshPatch.applyToggle(...a)

  // ── dsh 插件开关（计划书 §6.2 E2）──
  // 目标文件固定是**用户层** profile patch（$DSH_HOME/profiles/<p>/cordis.patch.yml）。
  //
  // ⚠️ 为什么不解析 dump 树来列条目：dump 树是「组装后的结果」，里面既有官方 bundle 也有
  // 各层 patch，而这里能改的**只有用户层这一个文件**。拿一份「能看不能改」的清单去当操作对象，
  // 会让用户对着一个开关点半天没反应（V1：带 client 入口的插件禁不掉）。
  // 所以清单 = 这个文件里已经写了什么，界面再明确说清「写入位置」。
  function dshPatchPath(profile) {
    const home = dshBackup.dshHome()
    if (!home) return ''
    // ⚠️ profile 来自页面（window.services），既是路径片段又是命令行参数。
    // 必须过白名单，否则 `profile:'../../evil'` 会让宿主在 $DSH_HOME 之外建目录并写 patch
    // （uTools 审核 1.16.0「渲染层传路径给 preload 直接读写」同款）。非法一律拒绝。
    const pf = validProfile(profile)
    if (!pf) return ''
    return path.join(home, 'profiles', pf, 'cordis.patch.yml')
  }

  // 列出用户层 patch 里的条目（含「文件不存在」这一正常空态）
  function listDshPatchItems(opts) {
    const o = opts && typeof opts === 'object' ? opts : {}
    const profile = String(o.profile || 'web')
    const file = dshPatchPath(profile)
    if (!file) return { ok: false, error: '找不到 dsh 配置目录（$DSH_HOME 与 ~/.dsh 都不存在）', profile: profile }
    const r = readTextSafe(file, '')
    // ENOENT 是预期分支（这份 profile 还没写过 patch），不是错误 —— 界面给「还没有条目」的空态
    if (!r.ok && r.reason) {
      logErr('[whale][dsh-patch] 读 patch 文件失败', r.reason)
      return { ok: false, error: '读不到 patch 文件：' + r.reason, file: file, profile: profile }
    }
    const parsed = parsePatch(r.ok ? r.text : '')
    return {
      ok: true,
      file: file,
      profile: profile,
      exists: r.ok,
      items: parsed.items.map((it) => ({
        id: it.id,
        disabled: it.disabled,
        line: it.lineIndex + 1,
        hasConfig: it.hasConfig,
        // disabled 是表达式而不是字面量时，界面要能说清「为什么点了启用没变化」
        expression: it.disabledExpr,
      })),
    }
  }

  // 切换单个条目的 disabled（E2 的核心动作）。
  // opts = { profile?, id, disabled?, dryRun? }
  //
  // ⚠️ 写前必须先建快照 —— 本函数**不做**这件事，由调用方（设置页 → 宿主）编排：
  // 备份是 E1 的职责，本模块与 dsh-patch.js 都只碰文件内容，不碰快照目录。
  // 这里只保证**写入可核验**（V2：dsh 对写坏的 patch 不报错，只能自己回读确认）。
  function toggleDshPatchItem(opts) {
    const o = opts && typeof opts === 'object' ? opts : {}
    const profile = String(o.profile || 'web')
    const id = String(o.id || '').trim()
    const disabled = o.disabled !== false
    if (!id) return { ok: false, error: '未指定插件 id' }
    const file = dshPatchPath(profile)
    if (!file) return { ok: false, error: '找不到 dsh 配置目录（$DSH_HOME 与 ~/.dsh 都不存在）' }

    const cur = readTextSafe(file, '')
    const text = cur.ok ? cur.text : ''
    const res = applyToggle(text, id, disabled)
    if (!res.ok) return { ok: false, error: res.error || '无法生成新的 patch 内容' }

    // 表达式行的说明（上游 #1043）：市场不会用字面量覆盖 `!!js`。
    // changed 可能为 true（清掉了同 id 的字面量段）或 false（本来就没东西可清）。
    const exprMsg = res.expression
      ? (res.changed ? '已清掉同 id 的字面量覆盖段；' : '')
        + '「' + id + '」的启用状态由 patch 里的 !!js 表达式决定，市场不会覆盖它；如需强制启用请直接编辑 cordis.patch.yml'
      : ''

    // dryRun：只算不写，界面可以先让用户看清「会写出什么」
    if (o.dryRun === true) {
      return {
        ok: true, dryRun: true, action: res.action, changed: res.changed,
        expression: !!res.expression, message: exprMsg || undefined,
        file: file, profile: profile, id: id, disabled: disabled,
      }
    }
    if (!res.changed) {
      return {
        ok: true, action: res.action, changed: false,
        expression: !!res.expression, message: exprMsg || undefined,
        file: file, profile: profile, id: id, disabled: disabled,
      }
    }

    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
    } catch (err) {
      logErr('[whale][dsh-patch] 建 patch 目录失败', id + ': ' + errMsg(err))
      return { ok: false, error: '写入失败：' + errMsg(err) }
    }
    // ⚠️ 原子写（2026-10-09）：这是**用户手写的 dsh 配置文件**（cordis.patch.yml）。
    //    非原子写时进程被杀会留下半份 YAML，而 dsh 对读不懂的 patch 只往 stderr 打一行、
    //    退出码 0 —— 用户会看到「插件莫名不加载」而毫无线索。半写比不写更糟
    const w = writeFileAtomicSync(file, res.text, 'utf8')
    if (!w.ok) {
      logErr('[whale][dsh-patch] 写 patch 文件失败', id + ': ' + w.error)
      return { ok: false, error: '写入失败：' + w.error }
    }

    // V2 的教训落地：写完**回读磁盘**确认那条 id 真的以期望形态生效了。
    // 不信任「writeFileSync 没抛错 = 写对了」—— 这里挡的是「内容确实写进文件、但形态不是 patch 能识别的」
    //
    // ⚠️ 核的是**生效值**（同 id 多段时后出现的覆盖先出现的），不是「第一条」：
    //    · 「启用」会把该 id 的纯 disabled 段全部删掉，`find` 返回 undefined —— 这是正常的成功结果
    //      （patch 里没写 = 没禁用），早先按「找不到就是失败」判会把成功报成失败、还写一条假错误日志。
    //    · 「禁用」时如果只核第一条，第一条恰好是被后面覆盖掉的那段也会误判。
    const back = readTextSafe(file, '')
    // ⚠️ 表达式段保留是**预期结果**（不是写坏）：此时生效值仍是 true（表达式按保守口径算禁用）。
    //    若照 requested=false 去核，会把「没覆盖表达式」误判成写入失败，提示用户去回滚一份其实正确的文件。
    const expectEffect = res.expression ? true : disabled
    if (!back.ok || effectiveDisabled(parsePatch(back.text), id) !== expectEffect) {
      logErr('[whale][dsh-patch] 写入后回读校验不符', id + ' 期望 disabled=' + expectEffect)
      return { ok: false, error: '写入后校验未通过，配置可能未生效（已保留快照，可回滚）', file: file }
    }

    log('[whale][dsh-patch] 已切换条目', { id: id, disabled: disabled, action: res.action, expression: !!res.expression })
    return {
      ok: true,
      action: res.action,
      changed: true,
      file: file,
      profile: profile,
      id: id,
      disabled: disabled,
      expression: !!res.expression,
      message: exprMsg || undefined,
      // V4：patchReload 是单向的 —— 加 disabled 即时生效，**取消禁用不恢复**。
      // 所以界面必须提示「启用后需要重启 dsh」，不能谎称已即时生效。
      // 表达式未被覆盖时并没有真的启用，别让界面说「启用需重启」。
      needsRestart: !disabled && !res.expression,
    }
  }

  // dshPatchPath 也导出：装配层的 E3 隔离与市场卸载清理共用同一份「用户层 patch 在哪」的推导，不复制第二份
  return { dshPatchPath, listDshPatchItems, toggleDshPatchItem }
}

module.exports = createDshPatchDomain
