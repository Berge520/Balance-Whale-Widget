/*
 * 设置页「多厂商模型（余额 / 额度）」的运行时快照与刷新入口。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 卡片本体（行内表单 / 展开态 / 删除确认 / 测试 / 增删改）在 views/ModelsView.vue；
 * 这里只留跨卡共享的部分：快照 models、配置清单 modelConfigs、主显示 id modelsMainId、
 * 模板与上限 modelTpls / modelMax，以及它们的取数入口（挂载 / 窗口聚焦 / 保存删除后父级都要刷新）。
 *
 * 外部触点全部注入：宿主能力按三个函数形状注入，不传整个 services。
 */
import { ref } from 'vue'
import type { WhaleModel, WhaleModelRow, WhaleModelTemplate } from '../types/services'

export function useModelsSnapshot(opts: {
  getModels?: () => any
  getModelsConfig?: () => any
  getModelTemplates?: () => any
}) {
  // 列表第一行是内置 DeepSeek（余额走原有链路，不可编辑/删除），其余来自 config.models。
  // 余额与额度是宿主的运行时快照（whale:models），不进配置也不进备份，所以每次都要现取。
  const models = ref<WhaleModelRow[]>([])
  const modelConfigs = ref<WhaleModel[]>([])
  const modelsMainId = ref('deepseek')
  const modelTpls = ref<Record<string, WhaleModelTemplate>>({})
  const modelMax = ref(10)

  function reloadModels() {
    const r = opts.getModels?.()
    if (r && Array.isArray(r.list)) {
      models.value = r.list
      modelsMainId.value = r.mainModelId || 'deepseek'
    }
    modelConfigs.value = opts.getModelsConfig?.() || []
  }

  // ModelsView 内部已调 services.setMainModel 并回传宿主结果，这里只同步共享的 modelsMainId
  function onModelsMainChange(id: string) {
    modelsMainId.value = id || 'deepseek'
  }

  function loadModelTemplates() {
    const r = opts.getModelTemplates?.()
    if (!r) return
    modelTpls.value = r.templates || {}
    modelMax.value = Number(r.max) || 10
  }

  return { models, modelConfigs, modelsMainId, modelTpls, modelMax, reloadModels, onModelsMainChange, loadModelTemplates }
}
