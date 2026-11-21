// 「查询可用版本」的状态与收尾 —— 从 useDsh.ts 搬出（2026-11-20 第十五批）。
//
// 范围：查询结论四态（dshQueryFailed / dshVersionsQueried / dshVersionsCode）+ 发起与收尾
// （dshQueryVersions 的令牌 / 四档探测 / 12s 超时）。
//
// 为什么单独成域：这四枚状态是快照域（回流写 code / queried）、主控卡（读 queried / failed 决定
// 按钮文案与自动刷新闸门）、版本域（读 failed 决定「查询失败 / 未查询」）三方的公共依赖，
// 谁先建谁后建都踩 TDZ。本域**不依赖任何兄弟域**（只拿快照对象、轮询立即刷新、提示位与哨兵文案），
// 所以能建在链路最**前**，建好即把状态注入快照域 / 界面态域 / 版本域，
// 把原先「靠后声明 + 三处后置注入」的时序纠缠一次性解开。
//
// ⚠️ 不反向 require ../useDsh：依赖一律注入；返回名保持原样，父域扁平返回表据此转出。
import { ref } from 'vue'
import { type Flash } from '../useFlash'

export function useDshVersionQuery(opts: {
  dsh: any
  services: { dsh: { listVersions?: () => unknown } }
  dshFlash: Flash
  // 立刻拉一次快照（不走 4s 轮询）：查询结果就是靠它回流的
  dshStatus: () => void
  // 「正在查询可用版本…」哨兵：与界面态子域同源，收尾只清这一条
  DSH_QUERY_MSG: string
}) {
  const { dsh, services, dshFlash, dshStatus, DSH_QUERY_MSG } = opts

  // 上次查询失败（留一个「重试」入口；成功后即清）
  const dshQueryFailed = ref(false)
  // 「已经查过」有三个来源：本次查到、本次查失败、重载插件前查过（宿主随快照带回）。
  // 记不住就会出现「按钮永远重查」或「查过却说没查」。查过标记由宿主随快照带回（versionsQueried），
  // 页面不再自己写 dbStorage —— 那是派生缓存，写进同步库正是审核要求整改的点
  // （旧键 whale:dshVersionsQueried 会在插件启动时被一次性清理）
  const dshVersionsQueried = ref(false)
  // 版本查询的结论码，宿主随快照回溯：'' 无结论 | 'hit' 本次查询拿到版本 | 'empty' 查到但没版本
  const dshVersionsCode = ref('')

  // ⚠️ 不能用「清空提示」来标记本轮结束：dshFlash 是启动/重启/更新共用的提示位。
  // 收尾只认宿主快照里的结论码（latest / empty / 超时）
  let dshQueryToken = 0 // 本轮令牌，防止上一轮的兜底定时器清掉下一轮刚设的提示
  function dshQueryVersions() {
    try {
      // 先清失败态再发请求：宿主每次都重新打一遍 npm view，上次的失败结论对本次无效
      dshQueryFailed.value = false
      const token = ++dshQueryToken
      services.dsh.listVersions?.()
      const probe = () => {
        dshStatus()
        if (token !== dshQueryToken) return
        if (dsh.versions && dsh.versions.latest) {
          dshVersionsQueried.value = true
          // 查到版本就是本轮收尾：把「正在查询可用版本…」收掉，否则它一直挂在卡底。
          // 只在「还是我发的那条」时清，避免抹掉用户期间其他操作（启动 / 更新等）的回执
          if (dshFlash.msg === DSH_QUERY_MSG) dshFlash.msg = ''
          // 说明的取数不在这里补：宿主侧已挂在 listVersions 结束时，
          // 设置页拿不到版本列表、判不了区间是否取全，重复触发只会多打一趟网络
          return
        }
        // 查到「没有可用版本」也是有效结论：不再自动重查，但保留「重试」入口
        if (dshVersionsCode.value === 'empty') {
          dshQueryFailed.value = true
          if (dshFlash.msg === DSH_QUERY_MSG) dshFlash.msg = ''
          return
        }
        if (dshFlash.msg === DSH_QUERY_MSG && Date.now() - t0 > 12000) {
          dshQueryFailed.value = true // 留一个「重试」入口，按钮不再自动隐藏
          dshFlash.err = true
          dshFlash.msg = '查询超时：未取到可用版本，请检查网络或 npm 注册源后重试。'
          dshQueryToken++
        }
      }
      // 超时判定从发请求之后开始计时：宿主是同步返回快照、随后才 spawn npm，
      // 提示文案要等下一次轮询（≤4s）才挂上，不能把这段等待算进 12s
      const t0 = Date.now()
      dshFlash.err = false
      dshFlash.msg = DSH_QUERY_MSG
      for (const ms of [2000, 5000, 9000]) window.setTimeout(probe, ms)
      window.setTimeout(probe, 12000)
    } catch (err: any) {
      dshQueryFailed.value = true
      dshFlash.err = true
      dshFlash.msg = '查询失败：' + String(err?.message || err)
    }
  }

  return { dshQueryFailed, dshVersionsQueried, dshVersionsCode, dshQueryVersions }
}
