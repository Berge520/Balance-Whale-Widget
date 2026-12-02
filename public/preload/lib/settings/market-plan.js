/*
 * settings 域模块：dsh 插件市场「安装预检（dryRun）单据」的组装。
 *
 * 从 market-write.js 拆出（体积棘轮）：只组装「准备执行什么 / 是否已是最新 / 兼容性结论」，
 * **不写盘、不起进程、不建快照**。依赖与 market-write 同源，由它在工厂求值期按位置注入；
 * 域内不 require 同层工厂，也不 require 上级 dsh。
 */
const { validProfile } = require('../util')

module.exports = ({ dsh, dshMarket, enforceHostCompat, hostBlockedResult, realizedOf, hostCompatView }) => {
  // o = 原始 opts；base = market-write 已归一好的安装上下文
  function planInstall(o, base) {
    const profile = base.profile
    const spec = base.spec
    const npm = base.npm
    const label = base.label
    const needsBuild = base.needsBuild
    const catalogVersion = base.catalogVersion
    const exact = base.exact
    const targetVersion = base.targetVersion
    const runSpec = base.runSpec
    // 只进提示文案，但同样收敛到白名单口径，避免脏 profile 原样回显给用户
    const pf = validProfile(profile) || 'web'

    return enforceHostCompat(Object.assign({}, o, { spec: spec })).then((hc) => {
      if (hc.blocked) {
        return hostBlockedResult(hc, { profile: profile, spec: spec, name: label, action: 'install', version: catalogVersion })
      }
      const deps = dsh.installedDeps(profile)
      const hit = dshMarket.matchInstalledBySpec(deps, spec) || (npm ? dshMarket.matchDepByNpm(deps, npm) : null)
      // ⚠️ 光判「装没装」不够 —— 这正是本函数早先的一个真实 bug：声明范围 `^1.48.0` 是**容得下**
      //    `1.49.0` 的，用户看着目录里有新版去点「安装」，却被告知「已装 …无需重复安装」。
      //    所以这里还要比**实装版本**（读自 node_modules 的裸 x.y.z）：实装 < 目录版本 → 该走更新。
      //    口径与 marketCheckUpdates 的 updateState 完全一致（那边也是「优先比实装，拿不到退回范围」），
      //    两边不一致会出现「列表标着可更新、点进去却说已装」这种自相矛盾。
      const realized = realizedOf(profile, hit, spec)
      // ⚠️ **exact 的「要不要装」不能问目录，要问用户指定的那一版**（2026-09-25 修，真实 bug）：
      //    用户点「装这一版」要的是 registry 的 v1.65.1，而目录快照记的可能是 v1.61.0。
      //    若照旧拿 catalogVersion 去比，`1.62.0(实装) vs 1.61.0(目录)` 判成「已是最新」→
      //    changed=false → 界面回「已装 dsh-market（1.62.0），无需重复安装」，按钮点了没反应。
      //    这是把「目录这一维度」的结论错用到了「registry 那一维度」的问题上。
      //    故这里单算：拿 realized / depVersion 与 **targetVersion** 比，相等才叫不必装。
      let changed = false
      if (!hit) {
        changed = true
      } else if (exact) {
        const mine = String(realized || hit.depVersion || '')
        // 版本读不出来 → 宁可真装一次（pnpm 装同一版本是幂等的，白等一次好过按钮点了没反应）
        changed = !mine || dshMarket.cmpVer(mine, targetVersion) !== 0
      } else {
        const st = dshMarket.updateState(hit.depVersion, catalogVersion, realized)
        changed = st.state === 'update'
      }
      return {
        ok: true,
        dryRun: true,
        profile: profile,
        spec: spec,
        npm: npm,
        name: label,
        needsBuild: needsBuild,
        changed: changed,
        action: changed ? 'install' : 'already',
        hostCompat: hostCompatView(hc),
        // ⚠️ 强制安装时把「不兼容」这个结论**照样带出去**（2026-09-25 加）：
        //    force 只让 hc.blocked 变 false，结论本身没变。界面要拿它画警示条与徽标 ——
        //    否则用户点了「强制安装」后看到的是一张普普通通的确认单，
        //    完全看不出自己正在做一件「装上大概率加载不了」的事。
        hostIncompatible: hc.status === 'incompatible',
        hostForced: hc.forced === true,
        // 已装且不比目录旧 → 才是真的不必重跑 pnpm（同一包重装是幂等的，但会白等一次网络）
        message: changed
          ? (!hit
            ? '将执行 pnpm add --dir <profiles/' + pf + '> ' + runSpec
            : '已装 ' + (realized || hit.depVersion || '') + '，'
              + (exact
                // exact 分支的「目标」是用户查到的 registry 版本，不是目录版本 —— 说错会让人以为要看目录
                ? '将精确重装到 v' + targetVersion + '（`' + runSpec + '`）'
                : '目录提供 v' + catalogVersion + ' —— 将重装覆盖到 v' + catalogVersion)
              + '（会改写 profile/package.json 里的版本范围）')
          + (needsBuild ? '\n⚠️ 该来源靠 prepare 脚本构建，pnpm 默认拦截构建 —— 第一次大概率会失败并要求写入 allowBuilds，按提示再装一次即可' : '')
          + (hc.status === 'incompatible'
            ? '\n⚠️ 已忽略宿主兼容性检查（强制安装）：该插件要求 DSH ' + (hc.requirement || '（范围读不到）')
              + '，当前宿主是 ' + (hc.host || '未知') + ' —— 装上很可能无法加载。'
            : '')
          // 走到这里必是命中已装：exact 说清「已经是这一版」，常规说清「已经是目录最新」
          : '已装 ' + label + '（' + (realized || hit.depVersion || '') + '），'
            + (exact
              ? '已经是 v' + targetVersion + '，无需重复安装'
              // 实装版本与目录版本都拿得到才说得清「已是最新」；拿不到就别下这个结论
              : (realized && catalogVersion ? '已是目录里的最新版 v' + catalogVersion : '无需重复安装')),
      }
    })
  }

  return { planInstall }
}
