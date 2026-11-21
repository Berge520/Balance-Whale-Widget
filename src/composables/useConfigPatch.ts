/*
 * 设置页所有配置写入的唯一入口（`patchCfg`）与它的失败回执（`saveFail` / `retrySaveCfg`）。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只做「调宿主写盘 + 失败重试一次 + 失败条」，与具体配置字段无关，故被所有卡片共用。
 *
 * 外部触点全部注入：域内不反向引用 App.vue。
 * `applyConfig` 必须是惰性箭头 —— 它在本域之后构造，直接取值会踩 TDZ。
 */
import { reactive } from 'vue'

export function useConfigPatch(opts: {
  services: () => any
  applyConfig: (c: any) => void
}) {
  // 保存失败必须「当场、看得见」地告诉用户。宿主 store.patchConfig 在写盘失败时会抛
  // （见 store.js 里那句「写失败必须让调用方知道」），但设置页此前所有 patchCfg 调用都直接
  // 丢掉返回值 / 不接异常 —— 存储写满时用户照样看到开关翻转、重启后又变回去，只能当成「功能坏了」。
  //
  // 为什么做成「整条常驻 + 可点重试」而不是 3 秒就消失的一行字：
  //   · 存储写满/被拒绝是**持续**状态，不会自愈；提示闪一下就没了等于没提示
  //   · 用户此刻做的改动是**已知没落盘**的，得给一个一键再试的入口（重试的仍是最后这次改动，
  //     不重放历史，否则「先改 A 失败、再改 B 成功」会莫名其妙把 A 又写一遍）
  //   · 文案要说清「没保存上」而不是笼统的「操作失败」—— 用户要判断的是「我刚才那下算不算数」
  const saveFail = reactive({ msg: '', patch: null as Record<string, any> | null, retrying: false })

  // 设置页所有配置写入的唯一入口。返回是否落盘成功（调用方基本不看 —— 失败回执在本函数内统一处理）。
  //
  // 为什么失败要重试一次：dbStorage 的写失败偶发（并发写、瞬时配额），一次就放弃会让用户
  // 白改一遍。重试仍失败才置失败条 —— 这时基本可以确定是持续状态（存储满 / 被拒绝）。
  //
  // 为什么失败后要 applyConfig 回读：patchCfg 的调用方几乎都是「先改本地 cfg、再落盘」，
  // 落盘失败时本地已经显示成新值了。不回读的话界面会一直显示「假的新值」（开关翻着、
  // 实际存储还是旧值），用户看着像是生效了。
  function patchCfg(p: Record<string, any>): boolean {
    let lastErr: any = null
    for (let i = 0; i < 2; i++) {
      try {
        opts.services().saveConfig?.(p)
        return true
      } catch (err) {
        lastErr = err
      }
    }
    saveFail.patch = p
    saveFail.msg = '有一处设置没保存上（' + String((lastErr as Error)?.message || lastErr) + '）。'
      + '界面上的值可能已回退（存储空间不足或被占用时会这样）。'
    // 失败回滚成已落盘的真实值（理由见函数头注释）
    opts.applyConfig(opts.services().getConfig?.())
    return false
  }

  // 失败条上的「重试」：只重放最后这一次改动（不重放历史，理由见 saveFail 的注释）。
  // 成功就收掉提示条；仍失败则保留换新文案（patchCfg 会覆盖），免得用户以为「点了没反应」。
  function retrySaveCfg() {
    if (!saveFail.patch || saveFail.retrying) return
    const p = saveFail.patch
    saveFail.retrying = true
    // 给按钮一个「正在试」的可见状态再动手：写盘是同步的，直接调用会把这段时间吞掉，
    // 用户点完看不到任何动静会以为按钮坏了、连点几下
    window.setTimeout(() => {
      saveFail.retrying = false
      if (patchCfg(p)) { saveFail.msg = ''; saveFail.patch = null }
    }, 0)
  }

  return { saveFail, patchCfg, retrySaveCfg }
}
