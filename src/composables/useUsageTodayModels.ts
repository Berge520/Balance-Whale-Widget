/*
 * 「用量与账本」的今日模型占比（仅令牌模式）：拉取、加载态、模型名标注与占比换算。
 *
 * 为什么单独成文件：UsageView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只读平台用量接口（getTodayModels），不改账本；时间格式化由父级注入。
 *
 * 外部触点全部注入：域内不反向引用 UsageView。
 */
import { computed, ref } from 'vue'
import type { ModelUsageRow, WhaleServices } from '../types/services'

export function useUsageTodayModels(opts: {
  getCfg: () => any
  getServices: () => Partial<WhaleServices>
  hhmm: (ts: number) => string
}) {
  // 今日模型占比（仅令牌模式）：模型明细只有平台用量接口会给，记账模式拿不到，页面不显示
  const todayModels = ref<ModelUsageRow[]>([])
  const modelsLoading = ref(false)
  const modelsErr = ref('')
  const modelsAt = ref(0)
  // 占比条配色：与趋势柱的蓝色系区分开，方便一眼分辨不同模型
  const MODEL_COLORS = ['#5b7fd4', '#7fb0e8', '#57c2b0', '#e0a45c', '#b185d8', '#e07b8e']
  const modelsSum = computed(() => todayModels.value.reduce((a, r) => a + (Number(r.amount) || 0), 0))
  const modelsTimeText = computed(() => {
    if (!modelsAt.value) return ''
    return opts.hhmm(modelsAt.value)
  })
  // 模型显示名：平台用量接口回的是模型 id（如 deepseek-v4-flash），原样铺在占比条上不好读。
  // 只做「友好标注」，不合并数据、不改金额；原始 id 放 title 里悬浮可见。
  const MODEL_LABELS: Record<string, string> = {
    'deepseek-chat': 'DeepSeek Chat',
    'deepseek-reasoner': 'DeepSeek Reasoner',
    'deepseek-v4-flash': 'DeepSeek V4 Flash',
    'deepseek-v4-flash-vision-exp': 'DeepSeek V4 Flash 视觉版（实验）',
    'deepseek-v4-pro': 'DeepSeek V4 Pro',
  }
  function modelLabel(m: string) {
    if (!m) return '未知模型'
    return MODEL_LABELS[m.toLowerCase()] || m
  }
  function modelPct(amount: number) {
    return modelsSum.value > 0 ? Math.round((amount / modelsSum.value) * 100) : 0
  }
  // 拉取今日各模型金额：一次联网请求，只在令牌模式且本页可见时调用。
  // 父级在窗口聚焦 / 挂载后也直接调它（见 App.vue onWindowActive），故用 defineExpose 暴露。
  async function refreshTodayModels() {
    if (opts.getCfg().usageMode !== 'token') {
      todayModels.value = []
      modelsErr.value = ''
      return
    }
    modelsLoading.value = true
    try {
      const r = await opts.getServices().getTodayModels?.()
      if (r && r.ok) {
        todayModels.value = Array.isArray(r.models) ? r.models : []
        modelsErr.value = ''
        modelsAt.value = Date.now()
      } else {
        todayModels.value = []
        modelsErr.value = (r && r.error) || '宿主 API 不可用'
      }
    } catch (err: any) {
      todayModels.value = []
      modelsErr.value = String(err?.message || err)
    } finally {
      modelsLoading.value = false
    }
  }

  return {
    todayModels, modelsLoading, modelsErr, MODEL_COLORS,
    modelsSum, modelsTimeText, modelLabel, modelPct, refreshTodayModels,
  }
}
