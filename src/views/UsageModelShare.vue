<script lang="ts" setup>
// ============================================================================
// 「用量与账本」卡里的「今日模型占比」块（仅平台令牌模式下出现）。
// 从 UsageView.vue 抽出：名称 / 条 / 百分比 / 金额四列对齐的一小段列表，
// 样式却占六十余行（与卡内其它区不共享任何 class）。
//
// 数据全部由父级的 useUsageTodayModels 提供，本组件只负责画；渲染条件（令牌模式）
// 由父级 v-if 控制。
// ============================================================================
import type { ModelUsageRow } from '../types/services'

defineProps<{
  // 今日各模型的用量行（新的在前，父级已排好）
  rows: ModelUsageRow[]
  loading: boolean
  err: string
  // 合计金额与「更新于」文案（父级按同一份清单算）
  sum: number
  timeText: string
  // 模型名缩写 / 占比百分比 / 配色轮盘（父级 useUsageTodayModels）
  labelOf: (m: string) => string
  pctOf: (amount: number) => number
  colors: string[]
  fmtMoney: (v: number) => string
}>()
</script>

<template>
  <div class="model-share">
    <div class="model-share-head">
      <span class="model-share-title">今日模型占比</span>
      <span class="hint model-share-sub">
        <template v-if="loading">读取中…</template>
        <template v-else-if="err">读取失败：{{ err }}</template>
        <template v-else-if="!rows.length">今日暂无用量记录</template>
        <template v-else>共 {{ fmtMoney(sum) }} · 更新于 {{ timeText }}</template>
      </span>
    </div>
    <div v-for="(row, i) in rows" :key="row.model || 'unknown'" class="model-row">
      <span class="model-name" :title="row.model || '未知模型'">{{ labelOf(row.model) }}</span>
      <div class="model-track">
        <div class="model-fill"
             :style="{ width: pctOf(row.amount) + '%', background: colors[i % colors.length] }"></div>
      </div>
      <span class="model-pct">{{ pctOf(row.amount) }}%</span>
      <span class="model-cost">{{ fmtMoney(row.amount) }}</span>
    </div>
  </div>
</template>

<style scoped>
/* 今日模型占比（令牌模式）：名称 / 条 / 百分比 / 金额四列对齐 */
.model-share {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed var(--line);
}
.model-share-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 6px;
}
.model-share-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--fg);
}
.model-share-sub {
  margin: 0;
}
.model-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 2px 0;
}
.model-name {
  flex: 0 0 130px;
  font-size: 12px;
  color: var(--fg-dim);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.model-track {
  flex: 1;
  min-width: 0;
  height: 10px;
  background: var(--track);
  border-radius: 5px;
  overflow: hidden;
}
.model-fill {
  height: 100%;
  border-radius: 5px;
  transition: width 0.3s ease;
}
.model-pct {
  flex: 0 0 34px;
  font-size: 11px;
  color: var(--fg-dim);
  text-align: right;
}
.model-cost {
  flex: 0 0 78px;
  font-size: 11px;
  color: var(--fg);
  text-align: right;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
