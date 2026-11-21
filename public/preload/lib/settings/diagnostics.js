/*
 * settings 域模块：dsh 只读诊断与配置转储（设置页「dsh」卡片的两组按钮）。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4 · P1 宿主切面），方法体一字未改。
 *
 * 四个方法：diagnoseDsh / clearDshDiagnoseCache / dumpDshConfig / clearDshDumpCache。
 *
 * 依赖：`diagnostics` 与 `dsh-dump` 都属 dsh 一族（300KB+，dsh-dump 还会连带把 dsh 核心拖进来），
 * 按 §13.4 的约定**由装配层当位置参数注入惰性代理**，域模块内不得出现 `require('../dsh-*')` /
 * `require('../diagnostics')`。另两个叶子 `log` / `constants` 域内顶层 require 即可。
 *
 * 两条硬约束，搬文件时别丢：
 *   ① 两个 Promise 入口**必须保证一定会 settle** —— 它们由设置页渲染进程调用，回调不回来时
 *      前端 `finally` 不执行，按钮永远停在「诊断中… / 读取中…」。兜底闸门 15s（诊断）/ 20s（转储，
 *      内部两次 spawn 最坏 8s + 8s）。
 *   ② 缓存判定走纯函数 `diagnostics.cacheHit`，别把条件手写回两处（历史上设置页把 force 写死成
 *      true 就绕过缓存、谁也没察觉）；转储的 `profile` 变了也必须作废缓存。
 */
const { DSH_PORT_DEFAULT } = require('../constants')
const { logErr } = require('../log')

module.exports = function createDiagnosticsDomain({ diagnostics, dshDump }) {
  return {
    // ── dsh 只读诊断编排（lib/diagnostics.js 的宿主入口）──
    // 顺序：命中缓存直接回 → 读环境 → 串行探测端口 → 跑五项检查 → 写缓存。
    // 探测端口必须串行（probePort 内部是全局单例 + busy 标志，与状态卡共用，D15）；
    // 探测失败不阻断其余项 —— detectPort 永不 reject，只会给 { failed, reason }。
    diagnoseDsh(opts) {
      const o = opts && typeof opts === 'object' ? opts : {}
      const force = o.force === true
      const hit = diagnostics.readCache()
      // 判定走纯函数（diagnostics.cacheHit）：这里以前把条件手写在两处，
      // 结果设置页按钮把 force 写死成 true 就绕过了缓存，谁也没察觉
      if (diagnostics.cacheHit(hit, diagnostics.DIAGNOSE_TTL_MS, Date.now(), { force })) {
        // cached:true 让设置页知道「这是旧结果，需要重跑可点强制重跑」
        return Promise.resolve(Object.assign({}, hit, { cached: true }))
      }
      return new Promise((resolve) => {
        // 兜底闸门：detectPort 自带 8s 超时，这里再加一道，确保任何异常路径下 Promise 都会 settle，
        // 不让设置页卡在「诊断中…」。正常路径会先 resolve，settled 后兜底变成空操作
        let settled = false
        const done = (payload) => {
          if (settled) return
          settled = true
          clearTimeout(guard)
          resolve(payload)
        }
        const guard = setTimeout(() => {
          logErr('[whale][diagnostics] 诊断超时兜底（探测回调未回来）', '')
          done({ ok: false, at: Date.now(), cached: false, pass: 0, bad: 0, results: [], env: null, error: '诊断超时，请重试' })
        }, 15000)
        // readEnv 是本轮唯一的同步重活（走 dsh.snapshot()），留在探测回调之外，
        // 免得探测慢的时候把这段同步耗时叠加到用户感知的卡顿上
        let env
        try {
          env = diagnostics.readEnv()
        } catch (err) {
          logErr('[whale][diagnostics] 读环境失败', (err && err.message) || '')
          done({ ok: false, at: Date.now(), cached: false, pass: 0, bad: 0, results: [], env: null, error: (err && err.message) || '读环境失败' })
          return
        }
        // 端口可配：诊断的目标端口必须与 dsh 实际在用的端口一致，否则 C5 会去查一个
        // 根本没在用的端口（永远报「空闲」）。env.port 取自 dsh.snapshot()，就是当前生效值
        const port = Number.isFinite(env.port) ? env.port : DSH_PORT_DEFAULT
        diagnostics.detectPort((portState) => {
          const ctx = diagnostics.buildContext({
            home: env.home,
            nodeVersion: env.nodeVersion,
            dshVersion: env.dshVersion,
            dshSource: env.dshSource,
            profile: env.profile,
            port: port,
            portState: portState,
          })
          let results
          try {
            results = diagnostics.runChecks(ctx)
          } catch (err) {
            // runChecks 内部已逐项 catch，走到这里说明是遍历本身出了问题（例如 CHECKS 被改坏）。
            // 不能让设置页永远转圈，也要留痕
            logErr('[whale][diagnostics] 诊断整体失败', (err && err.message) || '')
            done({ ok: false, at: Date.now(), cached: false, pass: 0, bad: 0, results: [], env: env, error: (err && err.message) || '诊断失败' })
            return
          }
          const ordered = diagnostics.orderResults(results)
          const sum = diagnostics.summarize(ordered)
          const payload = {
            ok: diagnostics.overallOk(ordered),
            at: Date.now(),
            cached: false,
            pass: sum.pass,
            bad: sum.bad,
            results: ordered,
            env: env,
          }
          diagnostics.writeCache(payload)
          done(payload)
        })
      })
    },

    clearDshDiagnoseCache() {
      diagnostics.clearDshDiagnoseCache()
    },

    // ── dsh 配置转储（lib/dsh-dump.js 的宿主入口）──
    // 顺序：命中缓存直接回 → 跑一次 --dump-config → 再跑 --dump-default-config → 解析归层 + diff → 写缓存。
    //
    // ⚠️ 与 diagnoseDsh 同一个坑：本函数由设置页渲染进程调用，**必须返回 Promise 且必须 settle**。
    // 这里比诊断更危险 —— 它要 spawn 子进程，最坏 8s + 8s = 16s，所以兜底闸门给到 20s
    // （比内部两道超时之和再多 4s 余量）。少了这道闸门，子进程 hang 住时设置页会永远转圈。
    dumpDshConfig(opts) {
      const o = opts && typeof opts === 'object' ? opts : {}
      const force = o.force === true
      const profile = String(o.profile || 'web')
      const hit = dshDump.readCache()
      // 与诊断同一个坑：profile 变了也必须作废缓存（否则切 profile 后读到上一个 profile 的树）
      if (diagnostics.cacheHit(hit, dshDump.DUMP_TTL_MS, Date.now(), { force, profile })) {
        return Promise.resolve(Object.assign({}, hit, { cached: true }))
      }
      return new Promise((resolve) => {
        let settled = false
        const done = (payload) => {
          if (settled) return
          settled = true
          clearTimeout(guard)
          resolve(payload)
        }
        const guard = setTimeout(() => {
          logErr('[whale][dsh-dump] 转储超时兜底（子进程回调未回来）', '')
          done({ ok: false, at: Date.now(), cached: false, profile: profile, error: '转储超时，请重试' })
        }, 20000)
        dshDump.collectDshDump({ profile: profile }, (err, payload) => {
          if (err) {
            logErr('[whale][dsh-dump] 转储失败', (err && err.message) || '')
            done({ ok: false, at: Date.now(), cached: false, profile: profile, error: (err && err.message) || String(err) })
            return
          }
          // 失败结果不写缓存：缓存了会让用户点「重新转储」也拿不到新结果
          if (payload && payload.ok) dshDump.writeCache(payload)
          done(Object.assign({}, payload, { cached: false }))
        })
      })
    },

    clearDshDumpCache() {
      dshDump.clearDshDumpCache()
    },
  }
}
