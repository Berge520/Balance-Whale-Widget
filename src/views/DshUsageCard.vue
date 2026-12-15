<script lang="ts" setup>
/*
 * 「开发者」Tab → dsh 用量统计卡（P2 第二刀第四张，从 App.vue 原位搬出）。
 *
 * 只搬模板、不搬状态：状态（dshUsage* / fmtDsh*）由 composables/useDsh 的扁平返回表持有，
 * 父级 refreshStaleDevCards 的过期重读也要同一个 dshUsageRefresh —— 同诊断卡的理由。
 * fmtTokens / codexDayLabel 从 src/utils/format.ts 就近取（单一来源，不再经 useDsh 代转）。
 */
import { ref } from 'vue'
import UsageChart from '../components/UsageChart.vue'
import { msgCls, type Flash } from '../composables/useFlash'
import { codexDayLabel, fmtTokens } from '../utils/format'
import type { DshUsageResult } from '../types/services'

type UsageDay = { date: string; tokens: number; cost: number | null; turns: number; costStatus?: string }

defineProps<{
  cardOn: (tab: string, key: string) => boolean
  cardCls: (key: string) => Record<string, boolean>
  open: boolean
  loaded: boolean
  toggle: () => void
  dshUsage: DshUsageResult | null
  dshUsageBusy: boolean
  dshUsageFlash: Flash
  dshUsageRefresh: () => void
  dshUsageClearCache: () => void
  dshUsageSourceText: string
  dshUsageDays: UsageDay[]
  dshUsageLabelEvery: number
  dshUsageBarHeight: (tokens?: number) => string
  // 与 UsageChart 的 models prop 同形（按模型聚合行，不是 WhaleModelRow）
  dshUsageModels: { name: string; tokens?: number; turns?: number; out?: number; cost?: number | null; costDisplay?: string }[]
  fmtDshCost: (v?: number | null, status?: string) => string
  fmtDshBalanceAmount: () => string
  fmtDshBalanceAt: () => string
  // 档位常量（7/14/30 的唯一来源）
  ranges: readonly number[]
}>()

// 「说明」折叠态没有父级读者，收在组件内（直接改父级 reactive 会被 vue/no-mutating-props 拦下）
const helpOpen = ref(false)

// 档位是 UsageChart 的 v-model:range，状态源在父级（useDsh 返回表的 dshUsageRange）。
// 组件不持有它，用同名 v-model 透传：改档位就是回写父级，父级再往下算 slice。
const range = defineModel<number>('range', { required: true })
</script>

<template>
  <!-- [dsh] dsh 本地用量统计：读 ~/.dsh 下 dsh-usage 的账本与会话投影缓存，纯本地、不联网 -->
  <section v-if="cardOn('dev', 'dshUsage')" class="card dsh-card" :class="cardCls('dshUsage')" data-search="dshUsage">
    <div class="card-head">
      <h2 class="card-toggle" @click="toggle()">
        <span class="caret">{{ open ? '▾' : '▸' }}</span>dsh 用量统计
        <!-- 收起态摘要：只在「本会话已展开读过」后才显示，否则不预读、直接提示点开 -->
        <span v-if="!open" class="card-sum">
          <template v-if="loaded && dshUsage && dshUsage.ok">今日 {{ fmtTokens(dshUsage.todayTokens) }} tokens · 本月 {{ fmtTokens(dshUsage.monthTokens) }}</template>
          <template v-else>点击展开查看</template>
        </span>
      </h2>
    </div>
    <template v-if="open">
    <p class="hint">
      读 dsh 写在 <code>~/.dsh</code>（或 <code>$DSH_HOME</code>）下的用量数据，
      <strong>纯本地、无需 API Key、不联网</strong>。优先用 dsh-usage 的按天账本，
      未落盘时回落到会话投影缓存。
    </p>
    <div class="btn-row">
      <!-- 首次展开已自动读过一次，按钮主要当「刷新」用 -->
      <button class="utils-btn utils-primary" :disabled="dshUsageBusy" @click="dshUsageRefresh">{{ dshUsageBusy ? '读取中…' : (dshUsage ? '刷新' : '读取统计') }}</button>
      <button v-if="dshUsage" class="secondary utils-btn utils-secondary" :disabled="dshUsageBusy" @click="dshUsageClearCache">清除缓存并重扫</button>
    </div>
    <p v-if="dshUsageFlash.msg" class="msg" :class="msgCls(dshUsageFlash)">{{ dshUsageFlash.msg }}</p>

    <template v-if="dshUsage && dshUsage.ok">
      <label class="field row">
        <span class="label">数据目录</span>
        <span class="cmdline">{{ dshUsage.home }}</span>
      </label>
      <label class="field row">
        <span class="label">数据来源</span>
        <span class="ver">{{ dshUsageSourceText }}</span>
      </label>
      <label class="field row">
        <span class="label">会话</span>
        <span class="ver">{{ dshUsage.sessions }} 个（{{ dshUsage.activeSessions }} 个有用量）</span>
      </label>

      <!-- 今日 / 本月 / 累计 / 轮次 / 余额五个口径：原先各占一行、数值与单位挤在同一段文字里，
           扫读时要逐字读才知道哪个是哪个。改成等宽指标格：数字大一号、单位在下，
           列宽由 grid 均分，各格对齐成一条基线，一眼能横向比较。
           余额并进这里是因为它本来单独占一行 .field，而「dsh-usage 抓到的余额」这个标签
           拖到卡片被挤散（见 .stat-cell 注释），值和日期都受了影响。 -->
      <div class="stat-grid">
        <div class="stat-cell" title="今日消耗的 token 数（含输入 / 缓存命中 / 输出 / 推理）">
          <span class="stat-num">{{ fmtTokens(dshUsage.todayTokens) }}</span>
          <span class="stat-label">今日</span>
          <span class="stat-sub">{{ fmtDshCost(dshUsage.costToday, dshUsage.costTodayStatus) }}</span>
        </div>
        <div class="stat-cell" title="本月消耗的 token 数">
          <span class="stat-num">{{ fmtTokens(dshUsage.monthTokens) }}</span>
          <span class="stat-label">本月</span>
          <span class="stat-sub">{{ fmtDshCost(dshUsage.costMonth, dshUsage.costMonthStatus) }}</span>
        </div>
        <div class="stat-cell" title="有记录以来的累计 token 数">
          <span class="stat-num">{{ fmtTokens(dshUsage.totalTokens) }}</span>
          <span class="stat-label">累计</span>
          <span class="stat-sub">{{ fmtDshCost(dshUsage.costTotal, dshUsage.costStatus) }}</span>
        </div>
        <div class="stat-cell">
          <span class="stat-num">{{ dshUsage.turns || 0 }}</span>
          <span class="stat-label">{{ dshUsage.turnsLabel || '轮' }}</span>
          <span class="stat-sub">账本口径见说明</span>
        </div>
        <div v-if="dshUsage.balance" class="stat-cell" title="dsh-usage 抓的余额快照，可与挂件余额互证">
          <span class="stat-num">{{ fmtDshBalanceAmount() }}</span>
          <span class="stat-label">dsh 抓到的余额</span>
          <span class="stat-sub">{{ fmtDshBalanceAt() || '快照' }}</span>
        </div>
      </div>

      <!-- 累计的 token 构成：四个分项本来塞在「累计」那一行的括号里，长度逼近两行且
           与总数混排。挪进独立一行的小格 —— 它们只在读细账时才看，不该挡住「今日 / 本月」。 -->
      <div class="stat-break">
        <span class="stat-chip"><em>输入</em>{{ fmtTokens(dshUsage.inTokens) }}</span>
        <span class="stat-chip"><em>缓存命中</em>{{ fmtTokens(dshUsage.cachedTokens) }}</span>
        <span class="stat-chip"><em>输出</em>{{ fmtTokens(dshUsage.outTokens) }}</span>
        <span class="stat-chip"><em>推理</em>{{ fmtTokens(dshUsage.reasonTokens) }}</span>
      </div>

      <p v-if="dshUsage.note" class="hint">{{ dshUsage.note }}</p>

      <!-- 图表 + 各模型用量由共用组件渲染：与 Codex 卡那两块逐字相同，
           抽出来避免改一处漏一处（详见 UsageChart.vue 顶部注释） -->
      <UsageChart
        v-model:range="range"
        :ranges="ranges"
        :days="dshUsageDays"
        :label-every="dshUsageLabelEvery"
        :bar-height="dshUsageBarHeight"
        :day-label="codexDayLabel"
        :models="dshUsageModels"
        :turns-label="dshUsage.turnsLabel || '轮'"
        :show-cost="true"
        :fmt-cost="fmtDshCost"
      />

      <div class="fold">
        <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="helpOpen" @click="helpOpen = !helpOpen">{{ helpOpen ? '收起说明' : '说明' }}</button>
        <div v-if="helpOpen" class="guide">
          <p class="guide-use"><strong>数据来源：</strong>优先读 <code>dsh-usage/usage-ledger.json</code>（按天账本，可画趋势）；无数据时回落到 <code>storages/session_projcache/sessions/*.json</code>，按「会话创建日」把全部用量记在一天。两者不叠加，避免重复计算。</p>
          <p class="guide-use"><strong>花费：</strong>只统计账本里明确记录 <code>cost</code> 的用量（人民币）。未记录成本的用量标「未计价」，只算 token、不显示成 0 元；部分记录缺成本时标「部分未计价」。</p>
          <p class="guide-use"><strong>轮次：</strong>账本统计 LLM 调用次数，会话缓存统计对话轮次，单位不同，已在上方标出。</p>
          <p class="guide-use"><strong>缓存：</strong>按缓存文件的 size/mtime 判断变化，只重新解析变过的。缓存仅含聚合数与文件指纹，<strong>不含凭据</strong>。</p>
          <p class="guide-use"><strong>读不到数据：</strong>账本由 dsh-usage / cost-meter 这类插件写入，装好并跑过几轮对话后才有数据；也可点「清除缓存并重扫」强制重读。</p>
        </div>
      </div>
    </template>
    </template>
  </section>
</template>
