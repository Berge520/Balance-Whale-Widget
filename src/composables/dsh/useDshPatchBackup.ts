// dsh 插件开关 + 快照（P2 第二刀第四域之一）。从 ../useDsh.ts 原样搬出，实现逐字未改。
// E2「逐条禁用/启用」与快照（还原 / 删除 / 命名 / known-good / 保留份数）本在同一张卡里，
// 共用 dshPatch / dshBackups / dshPatchProfile，拆到同一个文件里以免两处各自持有一份状态。
// 依赖：services.dsh.*、useFlash、cfg / patchCfg、devStatsLoaded.dshExport（导出块折叠头摘要），均由调用方注入。
// ⚠️ 本域**调用了 E3 隔离域的 dshIsolateRefresh()**：开关一条 patch 后要按新的 disabled 重画合并清单。
//    该函数由调用方以参数注入（isolateRefresh），本模块不反向 require 隔离域，以免两域互相引用。
import { computed, reactive, ref } from 'vue'
import type { DshBackupListResult, DshBackupSnapshot, DshExportPreviewResult, DshPatchItem, DshPatchListResult } from '../../types/services'
import { type Flash } from '../useFlash'
import { type ServicesDshView } from '../../types/services-domain'


// 三块装配成一个域：元信息块用到 patch 块的状态与刷新，所以不能各自独立成工厂
export function useDshPatchBackup(opts: {
  services: { dsh: ServicesDshView }
  useFlash: () => Flash
  cfg: any
  patchCfg: (p: Record<string, any>) => void
  devStatsLoaded: Record<string, number>
  isolateRefresh: () => void
}) {
  const { services, useFlash, cfg, patchCfg, devStatsLoaded, isolateRefresh } = opts
  // 段内原调用的 dshIsolateRefresh 指向注入的 isolateRefresh（唯一一处跨域动作）
  const dshIsolateRefresh = isolateRefresh

  // ── dsh 插件开关（计划书 §6.2 E2 / E3 合并卡）──
  // 改的是用户层 patch（$DSH_HOME/profiles/web/cordis.patch.yml）：**逐条禁用/启用** + 快照还原。
  // 与上面两张卡的本质区别：这是**唯一会写 dsh 文件的卡**，所以每次写入前强制建快照。
  // E2 与 E3 合并成一张卡后：清单与候选统一用 dshIsolate 那份（含组装树，能看到未在 patch 里的插件），
  // dshPatch 只保留「宿主返回的 patch 文件状态」（exists / file），供标题摘要与写入位置显示。
  const dshPatch = ref<DshPatchListResult | null>(null)
  const dshPatchBusy = ref(false)
  const dshPatchFlash: Flash = useFlash()
  // 逐条的操作中状态：key = id，避免一条在写时其他条也能点
  const dshPatchPending = ref<string>('')
  const dshPatchProfile = 'web'
  const dshBackups = ref<DshBackupListResult | null>(null)
  // 快照卡（还原 / 删除 / 命名 / 标记 / 保留份数）的**专属回执**，不与 dshPatchFlash 共用。
  // ⚠️ 为什么不复用 dshPatchFlash（同一个文件、同一套快照，看起来该合并）：
  //   ① 位置 —— 操作按钮在折起的列表里、dshPatchFlash 却画在整卡顶部，点完看不到（用户报的就是这个）；
  //   ② 内容 —— dshPatchRefresh 会往 dshPatchFlash 写「patch 里已有 N 条…」，那是「插件开关」那半张卡
  //      的结论，跟「这份快照还原成没成」是两件事，混在一行会互相顶掉。
  const dshBackupFlash: Flash = useFlash()
  const dshBackupFolds = reactive({ list: false })
  // 保留份数的输入草稿：模板里要「边输入边存草稿、点保存才落盘」，同样不能就地写 props
  function dshKeepDraftInput(v: string) {
    dshKeepDraft.value = v.trim() === '' ? null : Number(v)
  }
  // 快照改名输入框的草稿（原来模板直接 dshRenameText = e.target.value）
  function dshRenameTextInput(v: string) {
    dshRenameText.value = v
  }
  // 还原是破坏性操作且不可再撤销（会把文件整体覆盖回旧内容），做两步确认
  const dshRestoreConfirm = ref('')
  // ── E4：命名 / known-good 标记 / 保留份数 ──
  // 改名与删除都是「就地输入 / 两步确认」，同一时刻只允许一行处于编辑或待确认态
  const dshRenameFor = ref('')
  const dshRenameText = ref('')
  const dshDeleteConfirm = ref('')
  const dshKeepDraft = ref<number | null>(null)
  const dshKeepBusy = ref(false)
  // silent = 只更新数据、不动回执。
  // ⚠️ 存在的理由（2026-09-24 用户报「快照点击恢复不知道成没成功」）：本函数一进来就清空
  //    dshPatchFlash 并写「patch 里已有 N 条…」，而快照还原 / 删除 / 命名 / 清理的 finally 都会
  //    调它 —— 刚写进去的「已还原 N 个文件」在同一次点击里就被这句话覆盖掉了，用户只看到
  //    「patch 里已有 N 条」，自然不知道还原到底成没成。凡是「操作完顺手刷新一下清单」的调用
  //    都要走 silent，回执由调用方自己负责。
  function dshPatchRefresh(silent = false) {
    if (dshPatchBusy.value) return
    dshPatchBusy.value = true
    if (!silent) {
      dshPatchFlash.msg = ''
      dshPatchFlash.err = false
    }
    try {
      const r = services.dsh.patchList?.({ profile: dshPatchProfile })
      if (!r) {
        dshPatchFlash.err = true
        dshPatchFlash.msg = '宿主 API 不可用'
        return
      }
      dshPatch.value = r
      if (!r.ok) {
        dshPatchFlash.err = true
        dshPatchFlash.msg = r.error || '读取失败'
        return
      }
      dshPatchFlash.msg = r.exists
        ? `这个 profile 的 patch 里已有 ${r.items?.length || 0} 条，其中 ${(r.items || []).filter((i) => i.disabled).length} 条已禁用 —— 下面的清单已按最新状态刷新。`
        : '这个 profile 还没有 patch 文件，禁用任意插件时会自动创建'
    } catch (err: any) {
      dshPatchFlash.err = true
      dshPatchFlash.msg = '读取失败：' + String(err?.message || err)
    } finally {
      dshPatchBusy.value = false
      dshBackupRefresh()
    }
  }
  function dshBackupRefresh() {
    try {
      const r = services.dsh.backupList?.()
      if (r) dshBackups.value = r
    } catch (err: any) {
      // 快照列表读不到不该让整卡失败（禁用/启用仍可用，只是看不到历史）
      dshBackups.value = { ok: false, snapshots: [], error: String(err?.message || err) }
    } finally {
      dshBackupsLoaded.value = true
    }
  }
  // ⚠️ 快照列表必须**进卡就读一次 + 展开时补读一次**，不能只在展开时按 null 兜底。
  // 修复的两个真实 bug：
  //  ①（2026-09-24 用户报「快照功能」）dshBackups 初值是 null，而自动刷新藏在 dshPatchRefresh
  //    的 finally 里 —— 进设置页后不先点「刷新」patch 清单、直接展开快照，读到 null，
  //    界面显示「0 份 / 还没有快照」，而磁盘上其实躺着 7 份完好的快照。
  //  ②（2026-09-24 用户报「展开快照（0 份…）/ 收起快照（1 份…）」）上一版把补读条件写成
  //    `if (next && !dshBackups.value)`，可这个列表**恰好在本卡内会被写脏**：「立即备份」按钮
  //    走 dshBackupCreate()，它写完刷一次列表（此时折叠着，计数是对的），而展开那一下因为
  //    dshBackups 已有值就**不再补读**——于是标题停在写之前的快照数，列表体却是新的，同一处
  //    出现「0 份」和「1 份」两个答案。改成「展开就一定补读」：listSnapshots 是本地 readdir，
  //    代价可忽略，而「展开」正是用户要核对份数的那一刻，多读一次远好过显示一个过期的数。
  const dshBackupsLoaded = ref(false)
  function dshBackupToggleList() {
    const next = !dshBackupFolds.list
    dshBackupFolds.list = next
    if (next) dshBackupRefresh()
  }
  // 切换一条的 disabled。**宿主侧会先建快照再写**，所以这里不做「先备份」的分步交互
  function dshPatchToggle(item: DshPatchItem) {
    if (dshPatchPending.value) return
    dshPatchPending.value = item.id
    dshPatchFlash.msg = ''
    dshPatchFlash.err = false
    const want = !item.disabled
    // 宿主的写前自动快照是否真的建了 —— 在 try 内赋值、在 finally 里用（`r` 是块级作用域，
    // finally 看不到），只有真建了才去重读快照目录，避免每次点开关都白读一次
    let backedUp = false
    window.setTimeout(() => {
      try {
        const r = services.dsh.patchToggle?.({ profile: dshPatchProfile, id: item.id, disabled: want })
        if (!r) {
          dshPatchFlash.err = true
          dshPatchFlash.msg = '宿主 API 不可用'
          return
        }
        backedUp = !!r.backedUp
        if (!r.ok) {
          dshPatchFlash.err = true
          dshPatchFlash.msg = r.error || '写入失败'
          return
        }
        if (!r.changed) {
          // 表达式行（`!!js`）点了启用也不会变：宿主会给出专门说明，优先展示它
          dshPatchFlash.msg = r.message || `「${item.id}」已经是该状态，未改动。`
        } else if (r.message) {
          // 只为清理市场早先写入的字面量段而改动了文件：如实说「状态仍由表达式决定」
          dshPatchFlash.err = false
          dshPatchFlash.msg = r.message + (r.backedUp ? `（改动前已备份 ${r.snapshot}）` : '')
        } else {
          // V4：取消禁用（启用）不是即时生效的，必须重启 —— 这里不能笼统说「已生效」
          const tail = r.needsRestart ? '；dsh 的 patch 热重载是单向的，**启用需重启 dsh 才生效**' : ''
          dshPatchFlash.err = false
          dshPatchFlash.msg = `已${want ? '禁用' : '启用'}「${item.id}」` +
            (r.backedUp ? `（改动前已备份 ${r.snapshot}）` : '') + tail
        }
      } catch (err: any) {
        dshPatchFlash.err = true
        dshPatchFlash.msg = '写入失败：' + String(err?.message || err)
      } finally {
        dshPatchPending.value = ''
        // 刷新合并清单：状态徽章与行尾按钮都要按新的 disabled 重画
        dshIsolateRefresh()
        // ⚠️ 快照列表也要重读（2026-09-25）：开关一条 patch 时宿主会**写前自动建快照**
        //    （回执里的 `r.backedUp` / `r.snapshot` 就是它），而原先只刷了 patch 清单 ——
        //    快照区若展开着，新那份不出现，与市场安装那条链路是同一个 bug。
        //    只在真建了快照时刷，避免每次点开关都白读一次目录
        if (backedUp) dshBackupRefresh()
      }
    }, 30)
  }
  // 还原：第一次点变成「确认还原」，第二次才真还原
  function dshBackupRestore(dirName: string) {
    if (dshRestoreConfirm.value !== dirName) {
      dshRestoreConfirm.value = dirName
      dshBackupFlash.err = false
      dshBackupFlash.msg = `再点一次「确认还原」会用 ${dirName} 覆盖当前配置（整文件覆盖，会一并回退这份文件上的其他改动）。`
      return
    }
    dshRestoreConfirm.value = ''
    dshBackupFlash.msg = ''
    try {
      const r = services.dsh.backupRestore?.({ dirName })
      if (!r || !r.ok) {
        dshBackupFlash.err = true
        dshBackupFlash.msg = (r && r.error) || '还原失败'
        return
      }
      dshBackupFlash.err = false
      dshBackupFlash.msg = `已还原 ${r.written?.length || 0} 个文件` +
        (r.skipped?.length ? `（跳过 ${r.skipped.length} 个建快照时就不存在的文件）` : '') +
        '；dsh 侧需重启才完全生效。'
    } catch (err: any) {
      dshBackupFlash.err = true
      dshBackupFlash.msg = '还原失败：' + String(err?.message || err)
    } finally {
      // silent：还原的回执必须留在屏幕上，不能被刷新清单的那句话顶掉
      dshPatchRefresh(true)
    }
  }
  function dshBackupCreate() {
    dshBackupFlash.msg = ''
    try {
      const r = services.dsh.backupCreate?.({ profile: dshPatchProfile })
      if (!r || !r.ok) {
        dshBackupFlash.err = true
        dshBackupFlash.msg = (r && r.error) || '备份失败'
        return
      }
      dshBackupFlash.err = false
      dshBackupFlash.msg = `已建快照 ${r.dirName}` + (r.missing ? `（${r.missing} 个文件当时不存在，未备）` : '')
    } catch (err: any) {
      dshBackupFlash.err = true
      dshBackupFlash.msg = '备份失败：' + String(err?.message || err)
    } finally {
      dshBackupRefresh()
    }
  }
  // 快照时间戳目录名 → 本地可读时间（YYYYMMDD-HHMMSS → 2026-09-22 21:42:43）
  function dshBackupTime(s: DshBackupSnapshot) {
    if (s.at) {
      const d = new Date(s.at)
      if (!Number.isNaN(d.getTime())) return d.toLocaleString('zh-CN', { hour12: false })
    }
    const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(s.dirName || '')
    return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}` : (s.dirName || '')
  }
  // ⚠️ 必须**穷举**宿主会写的每一个 reason（2026-09-25 修）：原先只映射了三档，市场那四个
  //    （before-market-install / -update / -uninstall / -disable）与 before-isolate 全都落进
  //    `(r || '—')` 兜底，把 `before-market-uninstall` 这种英文标识符**原样显示给用户** ——
  //    快照列表里一排看不懂的英文，正是「认不出这份快照是干什么的」的直接原因。
  //    新增 reason 时这里要同步加一行（宿主侧 reason 的完整清单见 dsh-backup.js 的注释与
  //    settings.js 里全部 createSnapshot 调用点）。
  const DSH_BACKUP_REASONS: Record<string, string> = {
    manual: '手动备份',
    'before-disable': '禁用前',
    'before-enable': '启用前',
    'before-isolate': '一键隔离前',
    'before-market-install': '市场安装前',
    'before-market-update': '市场更新前',
    'before-market-uninstall': '市场卸载前',
    'before-market-disable': '市场禁用前',
  }
  // 认不出的 reason 不直接抛英文标识符给用户：改成「未知来源（原值）」——
  // 保留原值是为了出问题时能对着日志/磁盘目录名核对，不是给人读的
  function dshBackupReasonText(r: string) {
    const key = String(r || '')
    if (!key) return '—'
    return DSH_BACKUP_REASONS[key] || '未知来源（' + key + '）'
  }

// dsh 全量导出（P2 第二刀第四域之二）。从 ../useDsh.ts 原样搬出，实现逐字未改。
// 与「快照」是两件事（快照 = 白名单 3 文件供回滚；导出 = 全量 $DSH_HOME 供搬运），卡片与回执都分开。
// 依赖：services.dsh.export*、useFlash、cfg / patchCfg（两个勾选项存用户偏好）、devStatsLoaded.dshExport。
  // ── dsh 全量导出（与上面的「快照」是两件事，卡片也分开）──
  // 快照 = 白名单 3 文件、为了回滚 patch（撤销设施）；导出 = 全量 $DSH_HOME、为了打包带走（搬运工具）。
  // 两者受众与失败影响面都不同，所以不复用同一张卡、也不共用回执。
  //
  // 两个勾选项都存配置（dshExportCred / dshExportNoMod），存的是**用户偏好**：
  // 勾了「包含凭据」下次展开还是勾着的 —— 否则每次导出都要重勾，用户会以为设置没生效。
  // 开关状态直接读 cfg（与 dshMarket 那几个市场选项一样，进页面时由 loadCfg 归一化）
  // 预检结果（展开即读，不写盘）。null = 还没读过
  const dshExportInfo = ref<DshExportPreviewResult | null>(null)
  const dshExportBusy = ref(false)
  const dshExportFlash: Flash = useFlash()
  // 导出成功后只记一个布尔：真实路径不出宿主（审核 1.16.0），页面仅据此决定「定位」按钮显隐
  const dshExportLastPath = ref('')
  // 预检：只统计不写盘。失败不弹错，只把 error 放进 dshExportInfo 由模板显示 ——
  // 找不到 $DSH_HOME 是常见状态（没装 dsh 的人也会点进来），不该表现成「操作失败」
  //
  // ⚠️ 宿主这个 API 返回 Promise（它内部要异步探一次 3080 才知道 dsh 在不在跑），
  //    所以这里必须 await/`.then`，不能再当同步值直接用 —— 否则拿到的是 Promise 对象，
  //    模板里 `dshExportInfo.entries` 全是 undefined。
  // 竞态：连点「重新统计」或快速切勾选会有多个探测在飞，用 token 只认最后一次
  // （与 dshAsync 同一套思路），否则先发的慢探测回来会覆盖后发的快结果
  const dshExportToken = { n: 0 }
  function dshExportRefresh() {
    const my = ++dshExportToken.n
    dshExportInfo.value = null
    let p: any
    try {
      p = services.dsh.exportPreview?.({
        includeCred: cfg.dshExportCred === true,
        skipModules: cfg.dshExportNoMod !== false,
      })
    } catch (err: any) {
      dshExportInfo.value = { ok: false, error: String(err?.message || err) }
      return
    }
    if (!p) {
      dshExportInfo.value = { ok: false, error: '宿主 API 不可用' }
      return
    }
    Promise.resolve(p).then(
      (r: any) => { if (my === dshExportToken.n) dshExportInfo.value = r || { ok: false, error: '宿主 API 不可用' } },
      (err: any) => { if (my === dshExportToken.n) dshExportInfo.value = { ok: false, error: String(err?.message || err) } },
    )
  }
  // 勾选项变更：立刻重跑预检（条目数/体积会变），并把偏好写回配置。
  // 预检要的是「勾选后的结果」，所以先写配置再刷新（dshExportRefresh 从 cfg 读）
  function dshExportSetCred(v: boolean) {
    cfg.dshExportCred = v
    patchCfg({ dshExportCred: v })
    dshExportFlash.msg = ''
    dshExportRefresh()
  }
  function dshExportSetNoMod(v: boolean) {
    cfg.dshExportNoMod = v
    patchCfg({ dshExportNoMod: v })
    dshExportFlash.msg = ''
    dshExportRefresh()
  }
  function dshExportCreate() {
    if (dshExportBusy.value) return
    dshExportBusy.value = true
    dshExportFlash.msg = ''
    dshExportFlash.err = false
    // 先让出一次事件循环，让「导出中…」的禁用态先画出来 —— 打包是同步的，
    // 不这么做的话按钮会从头到尾保持可点，用户可能连点两次（第二次会撞上默认路径）
    window.setTimeout(() => {
      try {
        const r = services.dsh.exportCreate?.({
          includeCred: cfg.dshExportCred === true,
          skipModules: cfg.dshExportNoMod !== false,
        })
        if (!r) {
          dshExportFlash.err = true
          dshExportFlash.msg = '宿主 API 不可用'
          return
        }
        // 用户在保存对话框点了取消：不是失败，不给红字
        if (r.canceled) {
          dshExportFlash.err = false
          dshExportFlash.msg = '已取消，未生成导出包。'
          return
        }
        if (!r.ok) {
          dshExportFlash.err = true
          dshExportFlash.msg = r.error || '导出失败'
          return
        }
        dshExportLastPath.value = r.exportPath || ''
        // 跳过的条目必须报出来。只说「导出成功」而实际少了几百个文件，
        // 用户要到真去恢复时才发现 —— 这正是社区「空壳包」那类问题的形态
        const skipTail = r.skippedTotal
          ? `；跳过 ${r.skippedTotal} 项（${(r.skipped || []).slice(0, 2).map((s) => s.rel).join('、')}${r.skippedTotal > 2 ? ' 等' : ''}）`
          : ''
        const credTail = r.includeCred ? '，**含凭据明文**' : ''
        dshExportFlash.err = false
        dshExportFlash.msg = `已导出 ${r.entries} 个文件（${dshExportSize(r.bytes || 0)}）到 ${r.exportPath}${credTail}${skipTail}`
      } catch (err: any) {
        dshExportFlash.err = true
        dshExportFlash.msg = '导出失败：' + String(err?.message || err)
      } finally {
        dshExportBusy.value = false
      }
    }, 30)
  }
  function dshExportReveal() {
    // 只用来判「有没有导出过」（按钮本身也据此显隐）：真实路径不进页面，也就不往下传
    if (!dshExportLastPath.value) return
    try {
      // 无参：宿主只认自己上次导出成功时登记的那张一次性票（审核 1.16.0 收紧）
      const r = services.dsh.exportReveal?.()
      if (r && !r.ok) {
        dshExportFlash.err = true
        dshExportFlash.msg = r.error || '打开所在文件夹失败'
      }
    } catch (err: any) {
      dshExportFlash.err = true
      dshExportFlash.msg = '打开所在文件夹失败：' + String(err?.message || err)
    }
  }
  // 字节数 → 人类可读。用 1024 进制（文件管理器口径），不是厂商那套 1000 进制
  function dshExportSize(n: number) {
    if (!Number.isFinite(n) || n <= 0) return '0 B'
    const u = ['B', 'KB', 'MB', 'GB']
    let i = 0
    let v = n
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++ }
    return `${i === 0 ? v : v.toFixed(v >= 100 ? 0 : 1)} ${u[i]}`
  }
  // 收起态的摘要：让用户不用展开就知道「会备多少」。没读过时不写死数字（避免露一个假的 0）
  const dshExportSummary = computed(() => {
    const r = dshExportInfo.value
    if (!devStatsLoaded.dshExport) return ''
    if (!r) return ''
    if (!r.ok) return '— 读取失败'
    if (!r.entries) return '— 没有可导出的文件'
    const cred = cfg.dshExportCred === true ? '、含凭据' : ''
    return `约 ${r.entries} 个文件 / ${dshExportSize(r.bytes || 0)}${cred}`
  })

// 快照元信息：命名 / known-good 标记 / 保留份数（P2 第二刀第四域之三）。从 ../useDsh.ts 原样搬出。
// 这些操作都在「插件开关」那张卡的快照列表里，与本域其余部分共用 dshBackup* 状态，故同文件；由工厂内装配。
  // ── E4：命名 / known-good 标记 / 保留份数 ──
  // 改名：就地开编辑框，内容预填当前名字
  function dshRenameStart(s: DshBackupSnapshot) {
    dshRenameFor.value = s.dirName
    dshRenameText.value = s.name || ''
    dshDeleteConfirm.value = ''
    dshRestoreConfirm.value = ''
  }
  function dshRenameCancel() {
    dshRenameFor.value = ''
    dshRenameText.value = ''
  }
  function dshRenameSave() {
    const dirName = dshRenameFor.value
    if (!dirName) return
    applyBackupMeta({ dirName: dirName, name: dshRenameText.value }, `已命名为「${dshRenameText.value.trim() || '（无名字）'}」`)
    dshRenameFor.value = ''
    dshRenameText.value = ''
  }
  // 切换 known-good：只有一份能是（宿主不强制，这里在前端把其他份取消掉，语义更清楚）
  function dshToggleKnownGood(s: DshBackupSnapshot) {
    const want = !s.knownGood
    dshBackupFlash.msg = ''
    dshBackupFlash.err = false
    try {
      const r = services.dsh.backupSetMeta?.({ dirName: s.dirName, knownGood: want })
      if (!r || !r.ok) {
        dshBackupFlash.err = true
        dshBackupFlash.msg = (r && r.error) || '更新标记失败'
        return
      }
      // 打上时把其他份的标记摘掉 —— 回滚目标只该有一个，否则「一键回滚」指向哪份就不明确了
      if (want) {
        const others = (dshBackups.value?.snapshots || []).filter((x) => x.knownGood && x.dirName !== s.dirName)
        for (const o of others) {
          const rr = services.dsh.backupSetMeta?.({ dirName: o.dirName, knownGood: false })
          if (!rr || !rr.ok) {
            dshBackupFlash.err = true
            dshBackupFlash.msg = `已标记本份，但取消 ${o.dirName} 的旧标记失败`
          }
        }
      }
      dshBackupFlash.err = false
      dshBackupFlash.msg = want
        ? `已标记 ${s.dirName} 为「已知良好」—— 它不会被自动清理`
        : `已取消 ${s.dirName} 的「已知良好」标记`
    } catch (err: any) {
      dshBackupFlash.err = true
      dshBackupFlash.msg = '更新标记失败：' + String(err?.message || err)
    } finally {
      dshBackupRefresh()
    }
  }
  function applyBackupMeta(opts: { dirName: string; name?: string; knownGood?: boolean }, okMsg: string) {
    dshBackupFlash.msg = ''
    dshBackupFlash.err = false
    try {
      const r = services.dsh.backupSetMeta?.(opts)
      if (!r || !r.ok) {
        dshBackupFlash.err = true
        dshBackupFlash.msg = (r && r.error) || '更新标记失败'
        return
      }
      dshBackupFlash.msg = okMsg
    } catch (err: any) {
      dshBackupFlash.err = true
      dshBackupFlash.msg = '更新标记失败：' + String(err?.message || err)
    } finally {
      dshBackupRefresh()
    }
  }
  // 删除：两步确认（快照删了就真没了，不经过回收站）
  function dshDeleteSnapshot(dirName: string) {
    if (dshDeleteConfirm.value !== dirName) {
      dshDeleteConfirm.value = dirName
      dshRestoreConfirm.value = ''
      dshRenameFor.value = ''
      dshPatchFlash.err = false
      dshPatchFlash.msg = `再点一次「确认删除」会永久删掉 ${dirName}（不经过回收站）。`
      return
    }
    dshDeleteConfirm.value = ''
    dshBackupFlash.msg = ''
    try {
      const r = services.dsh.backupRemove?.(dirName)
      if (!r || !r.ok) {
        dshBackupFlash.err = true
        dshBackupFlash.msg = (r && r.error) || '删除失败'
        return
      }
      dshBackupFlash.err = false
      dshBackupFlash.msg = `已删除 ${dirName}`
    } catch (err: any) {
      dshBackupFlash.err = true
      dshBackupFlash.msg = '删除失败：' + String(err?.message || err)
    } finally {
      dshBackupRefresh()
    }
  }
  // 保留份数：只写配置，不立刻删（删除由「立即清理」或下次建快照触发）
  function dshSaveKeep() {
    if (dshKeepBusy.value) return
    const n = Number(dshKeepDraft.value)
    if (!Number.isFinite(n)) return
    dshKeepBusy.value = true
    dshBackupFlash.msg = ''
    dshBackupFlash.err = false
    try {
      const r = services.dsh.backupSetKeep?.(Math.round(n))
      if (!r || !r.ok) {
        dshBackupFlash.err = true
        dshBackupFlash.msg = (r && r.error) || '保存失败'
        return
      }
      dshBackupFlash.err = false
      dshBackupFlash.msg = `保留份数已设为 ${r.keep}（调小不会立刻删，点「立即清理」或下次备份时生效）`
      dshKeepDraft.value = null
    } catch (err: any) {
      dshBackupFlash.err = true
      dshBackupFlash.msg = '保存失败：' + String(err?.message || err)
    } finally {
      dshKeepBusy.value = false
      dshBackupRefresh()
    }
  }
  function dshPruneNow() {
    dshBackupFlash.msg = ''
    dshBackupFlash.err = false
    // ⚠️ 输入框里改了数字但没点「保存」时，「立即清理」要按**眼前的数字**清，不能用已保存的旧值。
    // 修的真实 bug（2026-09-24 用户报）：早先恒用配置里的 20，于是「改成 2 → 直接点清理」
    // 什么都不删还提示「没有超出保留份数」，看着就像按钮坏了。
    const draft = dshKeepDraft.value
    const useDraft = Number.isFinite(draft as number)
    try {
      const r = services.dsh.backupPrune?.(useDraft ? { keep: Math.round(draft as number) } : undefined)
      if (!r || !r.ok) {
        dshPatchFlash.err = true
        dshPatchFlash.msg = (r && r.error) || '清理失败'
        return
      }
      const n = r.removed?.length || 0
      // 用了草稿值就说明「这个数还没保存」—— 顺带提醒，否则用户以为配置也改了
      const tail = useDraft ? `（用的是输入框里的 ${r.keep}，尚未保存为默认值）` : ''
      dshBackupFlash.err = false
      dshBackupFlash.msg = n
        ? `已按保留 ${r.keep} 份清理，删掉 ${n} 份：${r.removed?.join('、')}${tail}`
        : `当前没有超出保留份数（${r.keep} 份）的快照，未删任何东西${tail}`
    } catch (err: any) {
      dshBackupFlash.err = true
      dshBackupFlash.msg = '清理失败：' + String(err?.message || err)
    } finally {
      dshBackupRefresh()
    }
  }

  return {
    DSH_BACKUP_REASONS,
    dshBackupCreate,
    dshBackupFlash,
    dshBackupFolds,
    dshBackupReasonText,
    dshBackupRefresh,
    dshBackupRestore,
    dshBackupTime,
    dshBackupToggleList,
    dshBackups,
    dshBackupsLoaded,
    dshDeleteConfirm,
    dshDeleteSnapshot,
    dshExportBusy,
    dshExportCreate,
    dshExportFlash,
    dshExportInfo,
    dshExportLastPath,
    dshExportRefresh,
    dshExportReveal,
    dshExportSetCred,
    dshExportSetNoMod,
    dshExportSize,
    dshExportSummary,
    dshKeepBusy,
    dshKeepDraft,
    dshKeepDraftInput,
    dshPatch,
    dshPatchBusy,
    dshPatchFlash,
    dshPatchPending,
    dshPatchProfile,
    dshPatchRefresh,
    dshPatchToggle,
    dshPruneNow,
    dshRenameCancel,
    dshRenameFor,
    dshRenameSave,
    dshRenameStart,
    dshRenameText,
    dshRenameTextInput,
    dshRestoreConfirm,
    dshSaveKeep,
    dshToggleKnownGood,
  }
}
