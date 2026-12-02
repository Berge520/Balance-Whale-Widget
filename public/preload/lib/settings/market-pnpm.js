/*
 * settings 域模块：pnpm 调用的统一包装（失败分类 + 窄口径一次性重试）与 store 语境读取。
 *
 * 从 settings/market-compat.js 原样搬出（方法体与注释未改，只换了宿主文件）。
 * 为什么单独成文件：market-compat.js 已顶到 700 行体积棘轮上限，而这一片与
 * 「宿主兼容 / 更新检测」没有任何调用关系，是最干净的切割点。
 *
 * 依赖只向上：`../pnpm-compat` / `../pnpm-store` / `../log` 叶子；`dshBackup` 由装配层注入
 * （域模块不直接 require dsh 一族，避开求值开销）。本模块不 require market-compat / 装配层。
 */
const path = require('path')
const pnpmCompat = require('../pnpm-compat')
const pnpmStore = require('../pnpm-store')
const { log } = require('../log')
const { validProfile } = require('../util')

module.exports = ({ dshBackup }) => {
  // ── pnpm 失败分类 + 窄口径一次性重试（P2，见 lib/pnpm-compat.js）──
  //
  // ⚠️ 为什么要把「分类结论」带进安装/更新的返回体：三个调用点（安装 / 更新 / 卸载）过去只回
  //    「退出码 N + 详见日志」，用户得自己去日志里认 `ERR_PNPM_*`。分类之后，界面能直接说清
  //    「是什么原因、下一步做什么」，这才是这次改动的全部目的。
  //
  // ⚠️ 自动重试的边界（重要，别扩）：
  //    · 只重试 pnpm-compat 白名单里的两类（网络抖动 / 超时），外加「workspace 已存在时的 root-add」；
  //    · **绝不**自动放行 release-age（上游也明确拒绝）、**绝不**自动写 allowBuilds / 改白名单 / 改 registry 超时；
  //    · **绝不**用 `install --no-frozen-lockfile` 之类的全量 install 当补救（30 分钟硬超时会把界面钉死）；
  //    · 只重试**一次** —— 第二次还失败就如实报错，不把它变成无限重试把界面卡住。
  //    重试前的「是否真的有 pnpm-workspace.yaml」必须**读盘**确认：无条件补 `-w` 会撞
  //    ERR_PNPM_NOT_A_WORKSPACE（没有 workspace 时 `-w` 反而让 pnpm 报错）。
  // ⚠️ 定位口径必须与 blockedByPolicy / dsh 的 profileDir 一致（都走 dshHome → profiles/<p>）。
  //    这里**不用 dsh.profileDir**：它没在 dsh.js 的 module.exports 里导出，经 Proxy 取到的是
  //    undefined，调用会抛 TypeError 被 catch 吃成 false —— 表现为「root-add 的 -w 补参永不触发」
  //    这种静默失效。dshBackup.dshHome() 已导出且与 dsh 内部同一口径。
  // profile 目录（所有「读 profile 文件」的判据共用）。
  function profileDirOf(profile) {
    try {
      const home = dshBackup.dshHome()
      const pf = validProfile(profile)
      return home && pf ? path.join(home, 'profiles', pf) : ''
    } catch (err) {
      return ''
    }
  }

  function hasPnpmWorkspace(profile) {
    return pnpmStore.hasWorkspace(profileDirOf(profile))
  }

  // store 语境只在失败时读（两条小文件）；成功路径不做多余 IO
  function storeContext(profile) {
    return { store: pnpmStore.contextOf(profileDirOf(profile)) }
  }

  // 跑一次插件操作，认不出 / 不值得重试时原样返回；值得时**带修正参数重试一次**。
  //
  // run 的签名：run(extraArgs) → Promise<{ code, ok, out, err }>。
  //   extraArgs 是「这次重试额外要加的参数」，首跑传 []；重试时由本函数按码给出：
  //     · root-add 且 workspace 存在 → ['-w']
  //     · 网络抖动 / 超时 → []（同 argv 重试，靠 pnpm 自身重连即可）
  //
  // 返回 { r, cls, retried }：
  //   r     —— 最终那次 run() 的结果（首跑成功就是首跑那次的）
  //   cls   —— 最终结果的分类（成功时为 { code: null, retryable: false, ... }）
  //   retried —— 是否真的发生了第二次调用（界面据此可显示「已自动重试」）
  function runPnpmWithCompat(profile, run) {
    return run([]).then((first) => {
      if (first && first.ok) return { r: first, cls: pnpmCompat.classifyPnpmFailure('', 0), retried: false }
      const cls = pnpmCompat.classifyPnpmFailure(
        (first && (first.out || first.err)) || '', first && first.code, storeContext(profile))
      const canRetry = pnpmCompat.shouldAutoRetryOnce(cls, { hasWorkspaceFile: hasPnpmWorkspace(profile) })
      if (!canRetry) return { r: first, cls: cls, retried: false }
      const extra = cls.code === 'root-add' ? ['-w'] : []
      // ⚠️ 重试前留痕：用户在看「正在安装…」时，日志里要能看出「这是第二次」，
      //    否则两次 pnpm 输出连着打会让人以为是同一次刷了两遍
      log('[whale][dsh-market] pnpm 失败（' + cls.code + '），按分类自动重试一次')
      return run(extra).then((second) => {
        const cls2 = second && second.ok
          ? pnpmCompat.classifyPnpmFailure('', 0)
          : pnpmCompat.classifyPnpmFailure(
            (second && (second.out || second.err)) || '', second && second.code, storeContext(profile))
        return { r: second, cls: cls2, retried: true }
      })
    })
  }

  // 把分类结论拼成给用户看的一段话。认不出时返 ''（调用方回落到原来的「详见日志」文案）。
  function compatText(cls) {
    const c = cls && typeof cls === 'object' ? cls : {}
    if (!c.code) return ''
    const parts = []
    if (c.reason) parts.push(c.reason)
    if (c.hint) parts.push('建议：' + c.hint)
    return parts.join('\n')
  }

  return { hasPnpmWorkspace, runPnpmWithCompat, compatText }
}
