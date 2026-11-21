/*
 * settings 域模块：dsh 快照备份（计划书 §6.2 E1 / E4）的宿主实现。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4 · P1 宿主切面）：方法体一字未改，
 * 只是把「装配层对象字面量里的一行」换成「域模块里的一行函数声明 + 一行导出」。
 * 依赖只向上（log / store / util），**不得 require settings** —— 否则成环。
 * dsh 一族（dsh-backup，300KB+ 家族的一员）本来在装配层是惰性代理：这里**不 require 它**，
 * 由装配层在函数体内把 `dshBackup` 传进来，惰性语义才保持不变。
 */
const { logErr } = require('../log')
const { clampNum, patchConfig } = require('../store')
const { errMsg } = require('../util')

// 快照列表（E1 的 dsh-backup 透传到设置页）
function listDshBackups(dshBackup) {
  try {
    return {
      ok: true,
      root: dshBackup.backupRoot(),
      // max = **当前生效**的保留份数（读用户配置，E4 起可调），不是常量上限
      max: dshBackup.retentionKeep(),
      keepMin: dshBackup.KEEP_MIN,
      keepMax: dshBackup.KEEP_MAX,
      snapshots: dshBackup.listSnapshots(),
    }
  } catch (err) {
    logErr('[whale][dsh-backup] 列快照失败', (err && err.message) || '')
    return { ok: false, error: '读取快照列表失败：' + errMsg(err), snapshots: [] }
  }
}

function dshBackupRestore(dshBackup, opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  try {
    return dshBackup.restoreSnapshot(o)
  } catch (err) {
    logErr('[whale][dsh-backup] 还原失败', (err && err.message) || '')
    return { ok: false, error: '还原失败：' + errMsg(err) }
  }
}

function dshBackupRemove(dshBackup, dirName) {
  try {
    return dshBackup.removeSnapshot(dirName)
  } catch (err) {
    logErr('[whale][dsh-backup] 删除快照失败', (err && err.message) || '')
    return { ok: false, error: '删除失败：' + errMsg(err) }
  }
}

// 手动建快照（界面上的「立即备份」）。o.name 可给个名字（E4），给了就是「手动命名的备份」→ 不受轮转
function dshBackupCreate(dshBackup, opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  try {
    return dshBackup.createSnapshot({ profile: String(o.profile || 'web'), reason: 'manual', name: o.name })
  } catch (err) {
    logErr('[whale][dsh-backup] 建快照失败', (err && err.message) || '')
    return { ok: false, error: '备份失败：' + errMsg(err) }
  }
}

// 标记 / 命名（E4）：只改 meta.json，不碰快照内容
function dshBackupSetMeta(dshBackup, opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  try {
    return dshBackup.setMeta(o)
  } catch (err) {
    logErr('[whale][dsh-backup] 更新快照标记失败', (err && err.message) || '')
    return { ok: false, error: '更新标记失败：' + errMsg(err) }
  }
}

// 按保留份数清理一次（E4：调小保留份数后手动触发，不必等下次建快照）
//
// ⚠️ o.keep 是**本次清理的临时份数**，只影响这一次、**不写配置**（写配置是 dshBackupSetKeep 的事）。
//    修的真实 bug（2026-09-24 用户报「立即清理功能存在问题」）：早先这里恒用 retentionKeep()
//    （= 已保存的配置值），于是「把输入框改成 2 → 不点保存 → 直接点立即清理」会拿**旧的 20** 去清，
//    什么都不删还提示「没有超出保留份数」，用户看到的现象就是「立即清理不工作」。
//    清理是用户的即时意图，按眼前那个数字执行才符合直觉；clamp 与 setKeep 同一套边界。
function dshBackupPrune(dshBackup, opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  try {
    const keep = o.keep === undefined
      ? dshBackup.retentionKeep()
      : Math.round(clampNum(o.keep, dshBackup.KEEP_MIN, dshBackup.KEEP_MAX, dshBackup.MAX_SNAPSHOTS))
    return { ok: true, keep: keep, removed: dshBackup.pruneSnapshots({ keep: keep }) }
  } catch (err) {
    logErr('[whale][dsh-backup] 清理快照失败', (err && err.message) || '')
    return { ok: false, error: '清理失败：' + errMsg(err) }
  }
}

// 改保留份数（E4）：写进配置，**不立即删**（删除等用户点「清理」或下次建快照）。
// why 不顺手 prune：用户可能只是想把数字调小看看，立刻删掉快照太粗暴；
// 而且「调小 → 确认要清」之间给一次后悔的机会。
function dshBackupSetKeep(dshBackup, n) {
  const v = Math.round(clampNum(n, dshBackup.KEEP_MIN, dshBackup.KEEP_MAX, dshBackup.MAX_SNAPSHOTS))
  try {
    const cfg = patchConfig({ dshBackupKeep: v })
    if (!cfg) return { ok: false, error: '保存设置失败' }
    // 配置返回体里没有 dshBackupKeep 字段时以我们算出的 v 为准（前后端同一套 clamp）
    return { ok: true, keep: typeof cfg.dshBackupKeep === 'number' ? cfg.dshBackupKeep : v }
  } catch (err) {
    logErr('[whale][dsh-backup] 保存保留份数失败', (err && err.message) || '')
    return { ok: false, error: '保存失败：' + errMsg(err) }
  }
}

module.exports = {
  listDshBackups, dshBackupRestore, dshBackupRemove, dshBackupCreate,
  dshBackupSetMeta, dshBackupPrune, dshBackupSetKeep,
}
