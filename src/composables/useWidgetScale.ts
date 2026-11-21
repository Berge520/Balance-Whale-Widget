// 挂件大小（缩放档位）——P2 设置页去枢纽化，第二十批领域。
// 从 App.vue 搬出：三枚同值常量（MIN_SCALE / MAX_SCALE / SCALE_STEPS）、档位↔倍率换算
// （scaleToNum / numToScale / snapScale），以及数字框 / 滑块的实时与落盘两个动作
// （onScaleNumLive / onScaleCommit）。
//
// ⚠️ MIN_SCALE / MAX_SCALE / SCALE_STEPS 是三份同值副本之一（宿主 constants.js、挂件页
// floating-page.js、本文件），由 scripts/check-shared.mjs 校验 —— **搬动它们时必须同步改
// check-shared.mjs 的抠取路径**，否则构建闸门直接红。
//
// 拖动中为什么不推实时缩放给挂件（原注释，一字未改）：原先发 __live，滑块所在窗口就是
// 被缩放的对象，拖动中改窗口尺寸会让窗口边动边缩、thumb 追着手抖，快速滑动每帧一次 setBounds
// 更是直接闪 —— 拖动期只更新读数与 cfg.scaleNum（纯 DOM），松手/失焦(onScaleCommit)才落盘并让挂件改窗口。

export const MIN_SCALE = 0.6
export const MAX_SCALE = 2.5
// 大小档位：1–SCALE_STEPS 线性映射到 MIN_SCALE–MAX_SCALE（档位 k 的倍率 = numToScale(k)）。
// 这是**全链路唯一刻度** —— 设置页滑块与数字框、浮动页菜单滑块、宿主落库归一都用它，
// 且必须与 public/preload/lib/constants.js 的 SCALE_STEPS 同值（check-shared.mjs 校验）。
// 原为 1–20 档，档位 20（=2.5 倍）太大，收到 15 —— 步长 (2.5-0.6)/14 ≈ 0.1357，
// 第 15 档即 MAX_SCALE（2.5 倍），即缩小的是「相邻两档的跨度」而非上限。
export const SCALE_STEPS = 15
// 档位 ↔ 倍率换算。分母是 SCALE_STEPS - 1：15 档时步长 (2.5-0.6)/14 ≈ 0.1357
export function scaleToNum(s: number) {
  return Math.round((s - MIN_SCALE) / ((MAX_SCALE - MIN_SCALE) / (SCALE_STEPS - 1))) + 1
}
export function numToScale(n: number) {
  const v = Math.max(1, Math.min(SCALE_STEPS, Math.round(n)))
  return MIN_SCALE + (v - 1) * ((MAX_SCALE - MIN_SCALE) / (SCALE_STEPS - 1))
}
// 把任意倍率吸附到最近的整数档倍率：旧存储里的 1.3/1.6 这类非整档值启动时归一到档位
export function snapScale(s: number) {
  return numToScale(scaleToNum(Number(s)))
}

export function useWidgetScale(opts: {
  // cfg 与 patchCfg 都在父级声明得比本域构造点晚，直接传会撞 TDZ，故一律走 getter
  cfg: () => any
  patchCfg: (p: Record<string, unknown>) => void
}) {
  // 大小输入：LookView 用 :value 绑定（不直接改 cfg），把数值 emit 上来，这里落 cfg。
  function onScaleNumLive(v: number) {
    const n = Math.max(1, Math.min(SCALE_STEPS, Math.round(Number(v) || 1)))
    opts.cfg().scaleNum = n
    opts.cfg().scale = numToScale(n)
  }
  function onScaleCommit() {
    // 松手/失焦：一次性持久化并同步给挂件
    const n = Math.max(1, Math.min(SCALE_STEPS, Math.round(Number(opts.cfg().scaleNum) || 1)))
    opts.cfg().scaleNum = n
    opts.cfg().scale = numToScale(n)
    // 走 patchCfg 而不是直连 saveConfig：倍率同样是用户改动，保存失败必须回执
    // （早先这里裸调，写盘失败时挂件尺寸已按新值改过、存储却没记住，重启就「莫名变回原大小」）
    opts.patchCfg({ scale: opts.cfg().scale })
  }
  return { onScaleNumLive, onScaleCommit }
}
