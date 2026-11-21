// dsh 插件市场 · 三段式动作与回执（第十二批拆分，2026-11-20）。
// 从 ./useDshMarket.ts 原样搬出：预览 dryRun（装 / 精确装 / 卸 / 停用）→ 确认 → 真写 → 回执文案 → 强制安装与重试。
// 依赖全部由调用方注入（状态 ref / 服务 / 动作），本模块不反向 require 父域，也不引 ../useDsh 以免成环。
// ⚠️ 父域里 dshMarketPlanPlugin / dshMarketHitOf 等在本域之前声明，可直接传值；若 TS 报 use-before-declaration 则改传 getter。
import type { DshMarketPlugin } from '../../types/services'
import { type Flash } from '../useFlash'
import { type ServicesDshView } from '../../types/services-domain'
import type {
  DshMarketInstallResult,
  DshMarketInstalledEntry,
  DshMarketRegistryLatestEntry,
  DshMarketUninstallResult,
} from '../../types/services'

export function useDshMarketOps(deps: {
  services: { dsh: ServicesDshView }
  dshPatchProfile: string
  flash: Flash
  busy: { value: boolean }
  plan: { value: { action: 'install' | 'uninstall' | 'remove' | 'update'; npm: string; name: string; message: string; id?: string; needsBuild?: boolean; spec?: string; version?: string; exact?: boolean; targetVersion?: string; npmName?: string; depVersion?: string; hostIncompatible?: boolean; hostForced?: boolean } | null }
  pending: { value: string }
  retry: { value: { name: string; code: string } | null }
  allowBuilds: { value: { spec: string; name: string; key: string; file: string } | null }
  hitOf: (p: DshMarketPlugin) => DshMarketInstalledEntry | null
  plainDep: (p: DshMarketPlugin) => boolean
  plainDepTip: (p: DshMarketPlugin) => string
  latestOf: (p: DshMarketPlugin) => DshMarketRegistryLatestEntry | null
  planPlugin: () => DshMarketPlugin | null
  tickStart: () => void
  tickStop: () => void
  refreshStatus: () => void
  backupRefresh: () => void
}) {
  const {
    services, dshPatchProfile, flash, busy, plan, pending, retry, allowBuilds, hitOf, plainDep, plainDepTip,
    latestOf, planPlugin, tickStart, tickStop, refreshStatus, backupRefresh,
  } = deps

  // 精确装到查到的这一版（`pkg@x.y.z`）。
  //
  // ⚠️ 为什么不复用 dshMarketPreviewUpdate / dshMarketConfirm 那条链路：那条按**目录 spec**
  //    重装，而 profile 的 pnpm-lock.yaml 锁着 `specifier: ^1.62.0 / version: 1.62.0` ——
  //    pnpm 会命中锁文件、原样复用旧版，等于白跑（这正是「更新」按钮装不到 1.65.1 的原因）。
  //    只有把确切版本拼进 spec（`dshmarket@1.65.1`）才会改写 lock。
  function dshMarketPreviewInstallExact(p: DshMarketPlugin, force = false) {
    const v = latestOf(p)
    if (busy.value || !v || v.error || !v.version) return
    const pkg = String(p.npm || '').trim()
    if (!pkg) return
    busy.value = true
    flash.msg = ''
    flash.err = false
    // 同 dshMarketPreviewInstall：重跑 dryRun 即换了条命令，旧的重试提示作废
    retry.value = null
    Promise.resolve(services.dsh.marketInstall?.({
      profile: dshPatchProfile,
      spec: p.spec,
      npm: pkg,
      name: p.name,
      exact: true,
      targetVersion: v.version,
      dryRun: true,
      force,
    }))
      .then((r) => {
        if (!r) {
          flash.err = true
          flash.msg = '宿主 API 不可用'
        } else if (!r.ok) {
          flash.err = true
          flash.msg = r.error || '无法生成安装计划'
          // 同 install 链路：拦下也给一条出路（点的还是「装这一版」，由 dshMarketForcePlan 按 exact 分派）
          if (r.hostIncompatible) {
            plan.value = {
              action: 'install',
              npm: p.spec,
              name: p.name,
              message: '',
              spec: p.spec,
              npmName: pkg,
              targetVersion: v.version,
              exact: true,
              hostIncompatible: true,
              hostForced: false,
            }
          }
        } else if (!r.changed) {
          plan.value = null
          flash.msg = r.message || '已经是最新，无需安装。'
        } else {
          // ⚠️ 走 install 分支（不是 update）：宿主那边 exact 拼的是 `pkg@版本` 的 add 语义，
          //    与「按 spec 覆盖重装」是两条路，用 install 才对得上宿主实际执行的命令
          plan.value = {
            action: 'install',
            npm: p.spec,
            name: p.name,
            message: r.message || '',
            spec: p.spec,
            npmName: pkg,
            targetVersion: v.version,
            exact: true,
            // ⚠️ 与另外两条入口同口径（2026-09-25）：dryRun 永远不带 force，所以这里拿到的
            //    hostForced 必为 false —— 用户点了「仍要强制安装」之后**重新** dryRun 一次，
            //    那次带了 force，卡片才会切到「你正在强行装…」的措辞
            hostIncompatible: !!r.hostIncompatible,
            hostForced: !!r.hostForced,
          }
        }
      })
      .catch((err: any) => {
        flash.err = true
        flash.msg = '生成安装计划失败：' + String(err?.message || err)
      })
      .then(() => {
        busy.value = false
      })
  }

  // 第一段：dryRun。宿主只回「准备执行什么」，不跑 npm、不建快照。
  // ⚠️ 宿主返回 Promise（与 dshMarketStatus 的同步不同）：dryRun 分支虽不跑 npm 也走 Promise，
  // 形状必须按 Promise 处理，否则拿到的是一整个 thenable 而不是结果对象
  // ⚠️ force（2026-09-25 加）：dryRun 一律**不带** —— 第一步先照常判，把「不兼容」如实摆出来；
  //    用户在单据卡上看过后果、点「仍要强制安装」，才带 force 重跑一次。所以这个入参只可能由
  //    那个按钮传进来。带了 force 之后宿主仍会判定，只是不再以它为拦路依据，返回体照样带
  //    hostIncompatible:true，界面据此把卡片切成「你正在强行装一个…」的措辞。
  function dshMarketPreviewInstall(p: DshMarketPlugin, force = false) {
    // specKind 为空说明目录给的 spec 形态我们认不出来 —— 不给按钮，避免点下去必然失败
    if (busy.value || !p.specKind) return
    // ⚠️ 这条分支既服务「安装」也服务「已装但落后 → 转交更新流程」，所以两个版本都要回传：
    //    catalogVersion 进单据（给用户看「要改成哪一版」），depVersion 进确认时的宿主入参。
    //    少回传任一个都会让单据读不出具体版本 —— 那正是用户反馈「能不能更明确点」的由来
    const hit = hitOf(p)
    busy.value = true
    flash.msg = ''
    flash.err = false
    // 重新生成单据 = 换了条命令，上一轮的「可重试」提示跟着作废（同 dshMarketConfirm 的理由）
    retry.value = null
    // ⚠️ 必须把目录条目的 version 传下去：宿主只靠 profile/package.json 判「装没装」，
    //    而声明范围 `^1.48.0` 是**容得下** `1.49.0` 的 —— 不传版本，已装的包永远被判成
    //    「无需重复安装」，用户看着目录有新版本却点不动（真实 bug）。宿主拿到 version 才会比实装版本。
    Promise.resolve(services.dsh.marketInstall?.({ profile: dshPatchProfile, spec: p.spec, npm: p.npm, name: p.name, version: p.version, needsBuild: p.needsBuild, dryRun: true, force }))
      .then((r) => {
        if (!r) {
          flash.err = true
          flash.msg = '宿主 API 不可用'
        } else if (!r.ok) {
          // ⚠️ 宿主不兼容是**前置拦截**（宿主已判实证伪）：文案原文已说清「要求什么 / 当前是什么」，
          //    照搬即可，不要再自己拼一遍（两处口径会漂）
          flash.err = true
          flash.msg = r.error || '无法生成安装计划'
          // 拦下也留出路：单据卡据此长出「仍要强制安装」按钮（见 dshMarketForcePlan）。
          // 其余失败（spec 认不出、dryRun 自己出错）不给 —— force 对它们无能为力
          if (r.hostIncompatible) {
            plan.value = {
              action: 'install',
              npm: p.spec,
              name: p.name,
              message: '',
              spec: p.spec,
              needsBuild: !!p.needsBuild,
              hostIncompatible: true,
              hostForced: false,
            }
          }
        } else if (!r.changed) {
          plan.value = null
          flash.msg = r.message || '已经装过这个包，无需重复安装。'
        } else if (hitOf(p)?.inDeps) {
          // ⚠️ 纯依赖（不是插件）不能走更新流程 —— 更新通道装的是 bundle，装完也不会被当插件加载，
          //    用户在 dsh 里看到的是「更新完插件没了」。宿主 marketUpdate 也会拒绝（双保险），
          //    这里先拦一次是为了不把用户带到一张「点了必然被拒」的单据前。
          if (plainDep(p)) {
            plan.value = null
            flash.err = true
            flash.msg = plainDepTip(p)
            return
          }
          // ⚠️ 走到这里说明「已装，但实装版本落后于目录」（宿主 dryRun 比的实装版本）——
          //    这是「更新」，不是「安装」。不能复用安装入口：安装走 marketInstall 的写盘分支，
          //    不带 from 版本、文案也说不出「从哪版到哪版」。所以转交给更新确认流程。
          flash.err = false
          flash.msg = r.message || ''
          // ⚠️ 带上目录版本：真写被供应链策略挡下时，宿主靠它拼出「`- xxx@0.3.24`」这句可照抄的指引；
          //    不带就只能显示字面量「目标版本」，用户不知道该往白名单里写哪个号（真实 bug）。
          //    同一格还供单据显示「版本将改为 vX」（见模板的 mkt-plan-sub）；
          //    npm 名带回去（同 install 分支）让宿主真写时能按包名回读核验
          plan.value = { action: 'update', npm: p.spec, name: p.name, message: r.message || '', spec: p.spec, version: r.to || p.version, npmName: p.npm || '', depVersion: hit?.depVersion || '', hostIncompatible: !!r.hostIncompatible, hostForced: !!r.hostForced }
        } else {
          plan.value = { action: 'install', npm: p.spec, name: p.name, message: r.message || '', needsBuild: !!p.needsBuild, version: r.to || p.version, npmName: p.npm || '', hostIncompatible: !!r.hostIncompatible, hostForced: !!r.hostForced }
        }
      })
      .catch((err) => {
        flash.err = true
        flash.msg = '生成安装计划失败：' + String(err?.message || err)
      })
      .then(() => {
        busy.value = false
      })
  }

  // 单据卡上的「仍要强制安装」—— 带着 force 把 dryRun 重跑一遍。
  //
  // ⚠️ 为什么不直接 `dshMarketConfirm()` 收工：宿主那两道闸（dryRun 拦、真写再拦）判的是同一件事，
  //    界面第一次拿到的返回体**没有** message（hostBlockedResult 走的是 error 分支），直接确认会让
  //    单据卡上「将要执行什么」那一句空着 —— 用户等于盲签。所以这里重跑一次 dryRun，
  //    拿到「结论相同 + 不再拦」的完整单据（含那条 ⚠️ 强装警告）再交给他点头。
  function dshMarketForcePlan() {
    if (busy.value) return
    // 目录条目按 plan 里的 spec 反查（见 dshMarketPlanPlugin 的注释）。找不到说明列表被重筛过 ——
    // 说一句再退场，不能静默 return（按钮点了没反应会被当成卡死）
    const p = planPlugin()
    if (!p) {
      flash.err = true
      flash.msg = '找不到这条目录条目（列表可能已被筛选/重载改过），请退出市场重新进入后再试。'
      return
    }
    // 精确安装走的是「用户查到的那一版」，不是目录 spec —— 有 targetVersion 就必须带回去，
    // 否则重跑出来的单据会从「装 v1.65.1」悄悄变成「按目录重装」，用户点的和他看到的对不上
    if (plan.value?.exact) return dshMarketPreviewInstallExact(p, true)
    return dshMarketPreviewInstall(p, true)
  }

  // 「重试一次」—— 只对宿主判为**瞬时失败**的那几类出现（P3）。
  //
  // ⚠️ 为什么是重跑 dryRun 而不是直接 `dshMarketConfirm()`：失败可能已经部分改盘
  //    （root-add 被 pnpm 拦下前 profile/package.json 未必一字节没动），旧 plan 的
  //    「将要执行什么」就过期了。重跑 dryRun 拿到的才是当前磁盘状态下的正确单据 ——
  //    既让用户再看一眼要做什么，也让宿主那两道闸（兼容性、供应链）重新过一遍。
  // ⚠️ 不做自动重试：自动重试已经在宿主侧（runPnpmWithCompat）做过一次了。这里再自动一次
  //    就成了「失败 → 静默重试 → 又失败 → 再静默重试」，用户只看到转圈更久，还是不知道要不要改配置。
  //    把最后这一次交给用户点，是刻意的 —— 重试按钮旁边会同时显示「是什么原因、要不要改配置」。
  function dshMarketRetryNow() {
    if (busy.value) return
    const p = planPlugin()
    if (!p) {
      // 与 dshMarketForcePlan 同口径：列表被重筛过就明说，不能静默 return
      flash.err = true
      flash.msg = '找不到这条目录条目（列表可能已被筛选/重载改过），请退出市场重新进入后再试。'
      return
    }
    // 精确安装（用户查到的那一版）必须带回 targetVersion，否则会从「装 v1.65.1」悄悄变成
    // 「按目录重装」—— 与 dshMarketForcePlan 同一处坑，这里刻意用同样的分派判据
    if (plan.value?.exact) return dshMarketPreviewInstallExact(p, !!plan.value?.hostForced)
    return dshMarketPreviewInstall(p, !!plan.value?.hostForced)
  }

  // 第一段：dryRun（停用 / 卸载）。remove=false 写 patch 的 disabled 行（包留在磁盘），
  // remove=true 才真的从 profile 里删包 —— 两者是同一条链路的不同分支，所以走同一个入口、
  // 由 remove 区分，避免两套并行逻辑漂移。
  //
  // ⚠️ 为什么「停用 / 卸载」两把钥匙都挂在目录条目上（2026-09-25 用户要求「这里也要有卸载按钮」，
  //    参考 dsh-market 的已装行卡片）：
  //    · 目录条目是用户浏览插件的**主场景** —— 他刚看到某条目写着「已装」，想卸就得回到下面那份
  //      「已装包」折叠清单里去找同名项。两处状态各算各的，中间还隔着一屏滚动，是白白的负担。
  //    · 已在「已装包」清单里的按钮保持不动（那里的作用是「目录里没有的包」的唯一出口，
  //      以及一次看全 38 个包的整体视角），这里是**同一个入口的第二个位置**，不是替代品。
  //    ⚠️ 卸载在目录条目上**只认 npm 包名，不要求 `p.specKind`**：宿主 marketUninstall 的
  //    remove 分支按 npm 名删包（spec 反查不到时用 realDepKey 从依赖表取回键名），
  //    而目录里近半条目的 install 字段形态是我们认不出的（specKind 为空）。
  //    早先这里把 `p.specKind` 当成了「能不能卸」的判据（那是**安装**能力），
  //    于是这类条目渲染成空白 —— 用户「看得见已装徽章、找不到卸载按钮」的原始 bug 就是这个。
  //    只有「更新」仍需要 specKind（更新 = 按目录 spec 重装一次）。
  function dshMarketPreviewUninstall(p: DshMarketPlugin, remove: boolean) {
    if (busy.value) return
    busy.value = true
    flash.msg = ''
    flash.err = false
    retry.value = null
    Promise.resolve(services.dsh.marketUninstall?.({ profile: dshPatchProfile, spec: p.spec, npm: p.npm, name: p.name, remove, dryRun: true }))
      .then((r) => {
        if (!r) {
          flash.err = true
          flash.msg = '宿主 API 不可用'
        } else if (!r.ok) {
          flash.err = true
          flash.msg = r.error || '无法生成卸载计划'
        } else if (!r.changed) {
          plan.value = null
          flash.msg = r.message || '无需改动。'
        } else {
          plan.value = { action: remove ? 'remove' : 'uninstall', npm: p.npm || p.spec, name: p.name, message: r.message || '', id: r.id }
        }
      })
      .catch((err) => {
        flash.err = true
        flash.msg = '生成卸载计划失败：' + String(err?.message || err)
      })
      .then(() => {
        busy.value = false
      })
  }

  // 第二段：真写。宿主内部「先建快照 → 跑 npm → 回读 package.json 核验」，任一步失败即中止
  function dshMarketConfirm() {
    const p = plan.value
    if (busy.value || !p) return
    const installing = p.action === 'install'
    const updating = p.action === 'update'
    busy.value = true
    // 开进度回显：这一等可能是几分钟（github/tarball 要 clone + 构建），必须让人看见在动
    tickStart()
    pending.value = p.npm
    flash.msg = ''
    flash.err = false
    // 一动手就把上一轮的「可重试」提示收掉：它属于**上一条**命令，留着会让人以为这次也不行
    retry.value = null
    // 安装与更新都走 spec（github/tarball 条目没有 npm 名）；卸载走 npm 键名（宿主自己也会反查兜底）。
    // ⚠️ 更新必须用 plan.spec：plan.npm 在 update 分支里存的也是 spec（目录给的安装原话），
    //    但显式读 spec 才不会在日后改动里被误会成「npm 包名」
    // ⚠️ 必须把「调用宿主」也包进 try：宿主 API 是**同步调用**（preload 与页面同一 window，
    //    不是 ipcRenderer.invoke），它内部若在返回 Promise 之前抛错，异常会在这一行直接冒出来，
    //    下面的 `.then` 链根本没机会挂上 —— 于是 dshMarketBusy 永远停在 true，按钮卡在
    //    「正在安装…」、计时器也永远不停（2026-09-25 实测：7 分 56 秒仍在「正在安装…」，
    //    日志里一条阶段旁白都没有，就是宿主在 note() 处抛了 TypeError）。
    //    Promise.resolve(fn()) 这种写法挡不住同步 throw，必须显式收进 Promise。
    const call = Promise.resolve().then(() => {
      if (installing) {
        return services.dsh.marketInstall?.({
          profile: dshPatchProfile,
          spec: p.npm,
          name: p.name,
          needsBuild: p.needsBuild,
          // ⚠️ 「装到指定版本」走的也是 install 通道，但多带 exact + targetVersion —— 宿主据此
          //    把 spec 拼成 `pkg@x.y.z`（见 dshMarketPreviewInstallExact 的注释）。
          //    exact 为假时这两个字段不影响宿主行为（它有 `o.exact === true` 的硬判断）
          exact: !!p.exact,
          targetVersion: p.targetVersion,
          npm: p.npmName,
          // ⚠️ 真写要**再带一次** force（2026-09-25）：宿主 dryRun 与真写是两次独立调用，
          //    两次都各自过一遍兼容闸。只给 dryRun 带 force，用户点头之后照样被拦在写入前 ——
          //    现象是「点了强制安装、也看到了单据，确认后却报不兼容」，比一开始就不给按钮更糟
          force: !!p.hostForced,
        })
      }
      if (updating) {
        // ⚠️ 带上 npm 名（2026-09-25）：宿主 marketUpdate 靠它比**实装版本**（dryRun / 真写用它
        //    判「实装 < 目录 → 该更新」并回传 from）；不带就只能退回比声明范围，
        //    而 `^1.48.0` 是容得下 1.49.0 的 —— 会出现「单据说能更新、真写说无需更新」的自相矛盾。
        //    （同一处缺口在安装链路已由 plan.npmName 补上，见 install 分支）
        return services.dsh.marketUpdate?.({ profile: dshPatchProfile, spec: p.spec || p.npm, npm: p.npmName, name: p.name, version: p.version, force: !!p.hostForced })
      }
      // 卸载把 dryRun 报回来的 id 一并带上：宿主优先按它写 patch（用户当前写的那个 id，
      // 可能是去掉 scope 的短名），反查只在没有 id 时才做
      return services.dsh.marketUninstall?.({ profile: dshPatchProfile, npm: p.npm, name: p.name, id: p.id, remove: p.action === 'remove' })
    })
    call
      .then((r) => {
        if (!r) {
          flash.err = true
          flash.msg = '宿主 API 不可用'
          return
        }
        if (!r.ok) {
          flash.err = true
          flash.msg = (r.error || '写入失败') + (r.snapshot ? `（快照 ${r.snapshot} 可回滚）` : '')
          // ⚠️ 「版本没变」也算失败：pnpm 退出码 0 但被 profile 的供应链策略（minimumReleaseAgeExclude）
          //    挡下、磁盘一个字没改。宿主回读发现后按失败上报，这里不再叠「已更新」的措辞。
          if ((r as DshMarketInstallResult).blocked) flash.msg = '未升级：' + flash.msg
          // ⚠️ 「版本反而变低」是另一个方向的静默失败：pnpm 报成功、版本也确实变了，但变**低**了
          //    （镜像滞后 / registry 把 @latest 解析成旧版本）。旧版可能缺安全修复，必须明确
          //    告知「建议回滚」而不是笼统的「写入失败」—— 宿主已把方向判好，这里只加点明主语。
          if ((r as DshMarketInstallResult).downgraded) flash.msg = '版本降级：' + flash.msg
          // ⚠️ 「版本没动」有两种完全不同的成因，给的下一步动作也相反：
          //    release-age = 目标版本太新、还没满最小发布年龄 → 等它满期，重试即可，**不必改配置**；
          //    其余（白名单没放行）→ 必须往白名单里加一行。
          //    宿主已按输出判断好方向，这里只负责把「该干什么」说清楚 —— 说反了用户会去改一个
          //    根本不起作用的键，然后以为插件坏了
          const sr = (r as DshMarketInstallResult).staleReason
          if (sr === 'release-age') {
            flash.msg += ' 原因是目标版本发布太新、还没到供应链策略要求的最小发布年龄 —— 等它满期后重试即可，不必改配置。'
          } else if (sr === 'allowlist') {
            flash.msg += ' 原因是供应链白名单没放行这一条 —— 见下方指引。'
          }
          // 「pnpm 报成功、版本也确实变了，但**低于**目标」：多半是镜像源滞后。
          // 高于目标不报（镜像抢先是好事），宿主只在低于目标时才置位
          const res0 = r as DshMarketInstallResult
          if (res0.mismatch) {
            flash.msg = `实装版本低于目标（期望 ${res0.expected || '?'}，实装 ${res0.version || '?'}）：` + flash.msg
          }
          // ⚠️ 「需构建」的条目**注定要失败一次**：这类插件靠 prepare 脚本在安装时构建，
          //    pnpm 默认拦截构建脚本，失败信息里会给出那把带 commit hash 的 allowBuilds key。
          //    宿主已从输出里把它抠出来，这里直接展示给用户，省掉「去日志里自己找」这一步
          const ab = (r as DshMarketInstallResult).allowBuilds
          if (ab) {
            allowBuilds.value = { spec: p.npm, name: p.name, key: ab.key, file: ab.file }
            flash.msg += ' 这属于 pnpm 的构建拦截（不是安装失败）—— 见下方指引。'
          }
          // ⚠️ 「可重试」与「要改配置」互斥（P3）：allowBuilds 是「必须先去改 pnpm 白名单」，
          //    给了重试按钮反而误导（重试一百次也还是一样的构建拦截）。宿主侧 allowBuilds 命中时
          //    retryable 本就有意义不明之处（分类器此时命中的是 unparseable-build-key，retryable=false），
          //    这里再加一道 `!ab` 保险，确保两个指引不会同时在屏幕上出现。
          // ⚠️ 宿主不兼容（hostForced 那条路的失败）也不给重试：它失败在「dsh 加载插件」这一步，
          //    不是 pnpm 的瞬时抖动，重试注定同样失败，出路是升 DSH 或回滚快照。
          const resR = r as DshMarketInstallResult
          if (resR.retryable === true && !ab && !resR.hostIncompatible) {
            retry.value = { name: p.name || p.npm, code: String(resR.failureCode || '') }
          }
          return
        }
        // 成功即清空上一轮的「可重试」提示，否则它会留在屏幕上，让用户以为这次也失败了
        retry.value = null
        allowBuilds.value = null
        // 三种成功的说法要分清，否则用户不知道「卸载」到底删没删包。
        // ⚠️ 装/卸返回的是两种不同结果类型（version 只有装那边有、id 只有禁用那边有），
        // 联合类型下直接取字段会报错 —— 这里按 planned 动作分别缩窄
        flash.err = false
        if (p.action === 'install') {
          const res = r as DshMarketInstallResult
          // ⚠️ exact（精确装到用户查到的那一版）也是「按版本重装」，结果卡必须画 `旧 → 新`：
          //    与 update 走同一个措辞，否则用户点了「装这一版」只看到「已安装 @1.65.1」，
          //    不知道是从 1.62.0 换上来的。`from` 由宿主回读实装版本给出（目录版本是滞后的，不能拿来当基准）
          flash.msg = res.from
            ? `已安装 ${p.name || p.npm}（v${res.from} → ${res.version ? 'v' + res.version : '?'}）${res.snapshot ? `（快照 ${res.snapshot}）` : ''}。`
            : `已安装 ${p.name || p.npm}${res.version ? ' @' + res.version : ''}${res.snapshot ? `（快照 ${res.snapshot}）` : ''}。`
        } else if (p.action === 'update') {
          const res = r as DshMarketInstallResult
          flash.msg = `已更新 ${p.name || p.npm}${res.from ? `（v${res.from} → ${res.version ? 'v' + res.version : '?'}）` : (res.version ? ' @' + res.version : '')}${res.snapshot ? `（快照 ${res.snapshot}）` : ''}。`
        } else if (p.action === 'remove') {
          flash.msg = `已从 profile 删掉 ${p.npm}${r.snapshot ? `（快照 ${r.snapshot}）` : ''}。`
          // 卸载会顺带清掉 patch 里属于它的残留条目（包没了，条目留着只会让 dsh 每次启动
          // 打一行 entry not found，用户看不见）。清理失败**不代表卸载失败** ——
          // 所以既不能把 err 置真，也不能默不作声：说清楚「删了几条 / 没清掉，去哪儿处理」。
          // ⚠️ 别写「到插件开关卡里删掉」：那张卡只有禁用 / 启用，**没有删除条目**的能力，
          //    指过去用户会找不到按钮。真实可操作的入口是「dsh 配置备份」回滚，或手改文件。
          const pc = (r as DshMarketUninstallResult).patchCleanup
          if (pc && !pc.ok) {
            flash.msg += ` 但 patch 里属于它的条目没清干净（${pc.ids.join('、')}）：${pc.error || '未知原因'}`
              + ' —— 不影响这次卸载；想处理干净可在「dsh 配置备份」里回滚到卸载前的快照后重试，或手动编辑 profiles 下的 cordis.patch.yml。'
          } else if (pc && pc.removed > 0) {
            flash.msg += `顺带清掉了 patch 里 ${pc.removed} 条残留。`
          }
        } else {
          const res = r as DshMarketUninstallResult
          flash.msg = `已在 patch 里禁用 ${res.id || p.npm}，包仍在磁盘上${r.snapshot ? `（快照 ${res.snapshot}）` : ''}。`
        }
        if (r.needsRestart) {
          flash.msg += 'dsh 需要重新加载才生效 —— 点上方「重启 dsh」，或稍后自行重启。'
        }
        // ⚠️ 强制安装**写进去了不等于能加载**（2026-09-25 加）：pnpm 只保证包装到磁盘，
        //    dsh 起插件时才会去核 peer/engines，那一刻失败的话它多半只往自己的日志里写一行，
        //    界面上什么都不显示 —— 用户会以为是这个插件本身坏了。
        //    所以成功文案要把「刚才是强行装的」重新点一次，并**明确指派复核动作**，
        //    不能让这句警告只活在动手前的单据上（那时用户正急着装，最不容易记住）。
        if (p.hostForced) {
          flash.msg += '⚠️ 这是忽略宿主兼容性检查强行装的：若 dsh 加载它失败，先回滚快照，'
            + '或把 DSH 升到插件要求的版本再装 —— 插件本身没问题，是当前宿主版本不满足它的声明。'
        }
      })
      .catch((err) => {
        flash.err = true
        flash.msg = '写入失败：' + String(err?.message || err)
      })
      .then(() => {
        // 先停表再清 plan：停表会把 ticking 置 false，进度区随 plan 一起消失
        tickStop()
        busy.value = false
        pending.value = ''
        plan.value = null
        // 磁盘真的变了，本地已装状态必须重读，否则界面上那一行还停留在装之前
        refreshStatus()
        // ⚠️ 快照列表也要重读（2026-09-25 用户报「展开后再次保存快照，列表没出现新的」）：
        //    市场这条链路里，快照是**宿主侧**在 marketInstall 内部建的（写前自动快照），
        //    前端事先根本不知道 —— 结果卡上写着「快照 20260925-093530 可回滚」，可快照区
        //    展开着的那份列表还是旧数据，用户看不到刚建的那份，只能收起再展开（甚至以为没建）。
        //    成功与失败**都要刷**：失败分支同样建了快照（失败文案里也带 `（快照 … 可回滚）`）。
        //    放在这个收尾 then 里，两条路径共用一个出口。
        backupRefresh()
      })
  }

  // 进行中的动作名（对话框标题与按钮都用它，避免「写入中…」这种不说明在做什么的话）
  function dshMarketActionLabel(): string {
    const a = plan.value?.action
    if (a === 'install') return '安装'
    if (a === 'update') return '更新'
    if (a === 'remove') return '彻底删除'
    return '禁用'
  }

  return {
    dshMarketPreviewInstallExact, dshMarketPreviewInstall, dshMarketForcePlan, dshMarketRetryNow,
    dshMarketPreviewUninstall, dshMarketConfirm, dshMarketActionLabel,
  }
}
