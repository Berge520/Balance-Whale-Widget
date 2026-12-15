/*
 * 设置页「用量与账本」里的三条写入路径：切用量模式 / 自定义单价增删改 / 账本保留天数。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 卡片本体（区间切换 / 图表 / 模型占比表单 / 校准）在 views/UsageView.vue，这里只留
 * 「父级要落盘并立即重拉」的那几个动作 —— 它们同时碰 cfg、patchCfg 与两个刷新入口。
 *
 * 外部触点全部注入：
 *   - cfg / patchCfg 由父级传入（域内不反向引用 App.vue）
 *   - refreshHistory / refreshTodayModels 是 useUsageHistory 域的两个入口
 *   - 三个同值常量留在 App.vue（check-shared.mjs 从那里抠取比对），这里只收值
 */
import type { WhaleTokenPrice } from '../types/services'

export function useTokenPriceActions(opts: {
  cfg: any
  patchCfg: (p: Record<string, any>) => unknown
  refreshHistory: () => void
  refreshTodayModels: () => void
  priceModelMax: number
  tokenPriceDefault: { hit: number; miss: number; out: number }
  historyKeep: { DEFAULT: number; MIN: number; MAX: number }
}) {
  const cfg = opts.cfg

  // 切用量模式：趋势图的今日柱取数来源会变（记账累计 ↔ 平台今日总量），立即重拉一次；
  // 模型占比只在令牌模式有意义，切过来时也要拉一次
  function onUsageModeChange(v: string) {
    // 从事件取值：子组件不改写 cfg（props），而 :value 单向绑定不会写回，
    // 早先这里读 cfg.usageMode 拿到的永远是旧值 —— 表现就是下拉选了没反应
    cfg.usageMode = v === 'token' ? 'token' : 'ledger'
    opts.patchCfg({ usageMode: cfg.usageMode })
    opts.refreshHistory()
    opts.refreshTodayModels()
  }

  // 自定义单价改动：模型占比是拿新价现算的，立即重拉；挂件侧今日已用等下次余额刷新（有 TTL 缓存）
  // p.index 有值 = 改的是「按模型覆盖」的第 index 行，否则是全局字段
  function onTokenPriceChange(p: { key: string; value: any; index?: number }) {
    if (typeof p.index === 'number') {
      const row = cfg.tokenPrice.models[p.index]
      if (row) (row as any)[p.key] = p.value
    } else {
      (cfg.tokenPrice as any)[p.key] = p.value
    }
    opts.patchCfg({ tokenPrice: plainTokenPrice() })
    opts.refreshTodayModels()
  }

  // 交给宿主前摊平成纯对象：cfg 是 reactive，数组元素是 Proxy，IPC 的结构化克隆搬不动
  function plainTokenPrice(): WhaleTokenPrice {
    const tp = cfg.tokenPrice
    return {
      on: tp.on,
      cur: tp.cur === 'USD' ? 'USD' : 'CNY',
      rate: tp.rate,
      hit: tp.hit,
      miss: tp.miss,
      out: tp.out,
      models: tp.models.map((m: any) => ({
        name: m.name, hit: m.hit, miss: m.miss, out: m.out,
        ...Object.fromEntries(['hit', 'miss', 'out'].flatMap((key) => (
          typeof m[key + 'Peak'] === 'number' && isFinite(m[key + 'Peak']) && m[key + 'Peak'] >= 0
            ? [[key + 'Peak', m[key + 'Peak']]] : []
        ))),
      })),
    }
  }

  // 「按模型覆盖」加一行：单价先给内置默认值，免得只填模型名的一行把该模型算成 0。
  // 这里不落存储 —— 模型名还是空的，宿主会把它丢掉；等填上名字触发 change 再保存
  function addPriceModel() {
    if (cfg.tokenPrice.models.length >= opts.priceModelMax) return
    cfg.tokenPrice.models.push({
      name: '',
      hit: opts.tokenPriceDefault.hit,
      miss: opts.tokenPriceDefault.miss,
      out: opts.tokenPriceDefault.out,
    })
  }

  function removePriceModel(i: number) {
    cfg.tokenPrice.models.splice(i, 1)
    // 删除本身已改完 cfg，这里只需落盘（不能再走 onTokenPriceChange：它会按 key 再写一次字段）
    opts.patchCfg({ tokenPrice: plainTokenPrice() })
    opts.refreshTodayModels()
  }

  // 账本历史保留天数改动：宿主按这个窗口裁剪与返回数据，改完要重新取一次。
  // 区间收敛（超出新窗口的区间收回到可选范围）随 usageRange / usageRangeTabs 一起搬进 UsageView，
  // 由子组件 watch(cfg.historyKeepDays) 自行处理，这里不再重复
  function onHistoryKeepChange(v0: number) {
    const n = Number(v0)
    const k = opts.historyKeep
    const v = isFinite(n) ? Math.round(Math.min(k.MAX, Math.max(k.MIN, n))) : k.DEFAULT
    cfg.historyKeepDays = v
    opts.patchCfg({ historyKeepDays: v })
    opts.refreshHistory()
  }

  return { onUsageModeChange, onTokenPriceChange, addPriceModel, removePriceModel, onHistoryKeepChange }
}
