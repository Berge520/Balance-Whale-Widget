<script lang="ts" setup>
// ============================================================================
// 「GitHub 加速」卡里的「GitHub 加速日志」折叠区（含最近一次 IP 获取来源追踪）。
// 从 AccelView.vue 抽出：这一块模板近七十行、样式近两百行，而它只读两个只读数据源
// （操作日志环形缓冲 + 来源追踪快照），与卡内的开关 / IP 表 / 来源清单都不共享状态。
//
// 划界：展开态由父级 useGhAccelOps 持有（:open / @toggle）；哪条日志展开由父级
// ghOpOpen 持有（@toggle-op 上抛）；清空日志也要父级重算来源追踪，故同样上抛。
// ============================================================================
import type { GhAccelOpLog, GhAccelTrace } from '../types/services'

defineProps<{
  open: boolean
  // 全部日志（用于折叠标题上的条数）
  ops: GhAccelOpLog[]
  // 进行中的那条（步骤始终展开）
  running: GhAccelOpLog | null
  // 已结束的记录（新的在前）
  opsDone: GhAccelOpLog[]
  // 状态标签文案 / 步骤标记 / 来源列配色（父级 useGhAccelOps / useGhAccelStatus）
  stateText: (state: string) => string
  stepMark: (state: string) => string
  traceSrcCls: (source: string) => string
  // 哪几条日志被点开（键是操作 id）
  opOpen: Record<number, boolean>
  trace: GhAccelTrace | null
  // 来源优先级的一句话说明（「DoH > 社区源表 > 手填 > 内部兜底」）
  effectiveOrder: string
}>()

const emit = defineEmits<{
  (e: 'toggle'): void
  (e: 'toggle-op', id: number): void
  (e: 'clear-logs'): void
}>()
</script>

<template>
  <div class="fold">
    <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="open" @click="emit('toggle')">
      {{ open ? '收起 GitHub 加速日志' : 'GitHub 加速日志' + (ops.length ? '（' + ops.length + '）' : '') }}
    </button>
    <div v-if="open" class="guide">
      <p class="hint">
        每次「开启 / 关闭 / 检测连接 / 刷新 IP 表 / 校验可用性 / 重新写入 hosts」记一条，留最近 50 条，
        <strong>重开插件后清空</strong>。点一条可展开它的每一步。
      </p>
      <!-- 进行中的操作排最前，步骤始终展开（就几条，且此刻用户最关心在干什么） -->
      <div v-if="running" class="gh-op gh-op-running">
        <div class="gh-op-head">
          <span class="gh-op-state">进行中</span>
          <span class="gh-op-title">#{{ running.id }} {{ running.title }}</span>
        </div>
        <ul class="gh-op-steps">
          <li v-for="(s, i) in running.steps" :key="i" :class="'gh-step-' + s.state">
            <span class="gh-step-mark">{{ stepMark(s.state) }}</span>
            <span class="gh-step-text">{{ s.text }}</span>
            <span v-if="s.detail" class="gh-step-detail">{{ s.detail }}</span>
          </li>
        </ul>
      </div>
      <div v-for="op in opsDone" :key="op.id" class="gh-op" :class="'gh-op-' + op.state">
        <button class="gh-op-head" @click="emit('toggle-op', op.id)">
          <span class="gh-op-state">{{ stateText(op.state) }}</span>
          <span class="gh-op-title">#{{ op.id }} {{ op.title }}</span>
          <span class="gh-op-meta">{{ new Date(op.at).toLocaleTimeString() }} · {{ op.ms }}ms</span>
          <span class="gh-op-caret">{{ opOpen[op.id] ? '▾' : '▸' }}</span>
        </button>
        <p v-if="op.summary" class="gh-op-summary">{{ op.summary }}</p>
        <ul class="gh-op-steps" v-if="opOpen[op.id]">
          <li v-for="(s, i) in op.steps" :key="i" :class="'gh-step-' + s.state">
            <span class="gh-step-mark">{{ stepMark(s.state) }}</span>
            <span class="gh-step-text">{{ s.text }}</span>
            <span v-if="s.detail" class="gh-step-detail">{{ s.detail }}</span>
          </li>
        </ul>
      </div>
      <p v-if="!ops.length" class="hint">暂无记录：点「检测连接」或「刷新 IP 表」，这里会列出每步结果。</p>
      <div class="btn-row" v-if="ops.length">
        <button class="secondary utils-btn utils-secondary" @click="emit('clear-logs')">清除日志</button>
      </div>

      <!-- IP 来源追踪：回答「每个域名的 IP 通过什么方式、从哪里获取」 -->
      <p class="hint" style="margin-top:14px"><strong>最近一次 IP 获取来源</strong>（开启加速 / 刷新 IP 表 / 重新写入时更新）。优先级：<code>{{ effectiveOrder }}</code>。</p>
      <template v-if="trace && trace.at">
        <p class="hint">时间：<code>{{ new Date(trace.at).toLocaleString() }}</code></p>
        <p class="hint" v-if="trace.dohResolvers.length">
          DoH 实时解析入口：<code>{{ trace.dohResolvers.join('、') }}</code>
        </p>
        <p class="hint" v-if="trace.refreshUrl">刷新源：<code>{{ trace.refreshUrl }}</code></p>
        <!-- 主表：每个域名最终用了哪个 IP、从哪来。实时解析 & 内部兜底只在「来源」列里点名 -->
        <table class="gh-trace-table">
          <thead>
            <tr><th>域名</th><th>IP</th><th>来源</th></tr>
          </thead>
          <tbody>
            <tr v-for="(d, i) in Object.keys(trace.byDomain)" :key="i">
              <td class="gh-trace-domain">{{ d }}</td>
              <td><code>{{ trace.byDomain[d].ip }}</code></td>
              <td :class="traceSrcCls(trace.byDomain[d].source)">{{ trace.byDomain[d].source }}</td>
            </tr>
          </tbody>
        </table>
      </template>
      <p v-else class="hint">还没有获取记录：开启加速、刷新 IP 表或重新写入后，这里会列出每个域名最终使用的 IP 与来源。</p>
    </div>
  </div>
</template>

<style scoped>
/* 说明容器：与全局 .guide 只差这两条 —— 里面混排来源表 / 长 URL，
   作为窄卡片内容时要能收缩并按需断长串（原先是 AccelView 的 .gh-accel .guide 覆写，
   随折叠区一起搬来，值未改） */
.guide {
  min-width: 0;
  overflow-wrap: anywhere;
}
/* ── 一次操作一条 ── */
.gh-op {
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 8px 10px;
  margin-bottom: 8px;
}
/* 进行中：左侧加一条强调色，和已结束的记录区分开 */
.gh-op-running {
  border-color: var(--ok);
  background: color-mix(in srgb, var(--ok) 6%, transparent);
}
/* 标题行现在是个按钮（点开看步骤）：抹掉浏览器默认样式，保持原来的一行布局 */
.gh-op-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
  width: 100%;
  box-sizing: border-box;
  padding: 0;
  border: none;
  background: none;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.gh-op-head:hover .gh-op-title {
  color: var(--accent);
}
.gh-op-running .gh-op-head {
  cursor: default;
}
/* 展开指示器固定在行尾，收起 ▸ / 展开 ▾ */
.gh-op-caret {
  margin-left: auto;
  color: var(--fg-faint);
  font-size: 11px;
}
.gh-op-state {
  flex: none;
  padding: 1px 6px;
  border-radius: 5px;
  font-size: 11px;
  background: rgba(127, 127, 127, 0.16);
  color: var(--fg-dim);
}
.gh-op-ok .gh-op-state {
  background: rgba(47, 162, 76, 0.16);
  color: var(--ok);
}
.gh-op-fail .gh-op-state {
  background: rgba(224, 67, 63, 0.16);
  color: var(--err);
}
.gh-op-cancel .gh-op-state {
  background: rgba(192, 125, 26, 0.16);
  color: var(--warn);
}
.gh-op-running .gh-op-state {
  background: rgba(47, 162, 76, 0.16);
  color: var(--ok);
}
.gh-op-title {
  font-size: 12px;
  color: var(--fg);
  /* 标题含操作名（最长「刷新 IP 表（按来源优先级取 DoH 实时解析 + 社区源并探测）」）：
     窄窗里要能在「状态」标签与右侧时间之间换行收缩，否则把 meta 顶出卡片 */
  flex: 0 1 auto;
  min-width: 0;
  overflow-wrap: anywhere;
}
.gh-op-meta {
  margin-left: auto;
  font-size: 11px;
  color: var(--fg-faint);
  /* 时间 + 耗时不可再压缩，但也不该把标题挤没：不参与收缩，超宽时整行靠 flex-wrap 落到下一行 */
  flex: none;
}
.gh-op-summary {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--fg-dim);
  overflow-wrap: anywhere;
}
.gh-op-steps {
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
}
.gh-op-steps li {
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--fg-dim);
}
.gh-step-mark {
  flex: none;
  width: 1em;
  text-align: center;
}
.gh-step-text {
  /* 步骤文案里带域名 / 源 URL，长串（如 raw.hellogithub.com）在窄窗里必须能断行。
     break-all 会把「刷新」这类正常词语也拆开，且不支持新版 anywhere；用 anywhere：
     只在实在放不下时才拆长串，正常文字仍按词换行。
     flex-shrink 也不能省 —— 默认 min-width:auto 会顶住不缩，把 detail 挤出容器 */
  flex: 0 1 auto;
  min-width: 0;
  overflow-wrap: anywhere;
}
.gh-step-detail {
  color: var(--fg-faint);
  font-size: 11px;
  /* detail 最长的一条是「…给的 IP 探测不通，旧值 N.N.N.N 复验也不通，未写入」这类
     整句中文 + IP：默认按词换行时中文才有断点，句中的长串仍可能顶穿，故同样允许 anywhere。
     它是 li 里最后一个 flex 子项，不给 min-width:0 的话会按 max-content 撑宽 */
  flex: 0 1 auto;
  min-width: 0;
  overflow-wrap: anywhere;
}
.gh-step-done .gh-step-mark {
  color: var(--ok);
}
.gh-step-fail .gh-step-mark,
.gh-step-fail .gh-step-detail {
  color: var(--err);
}
.gh-step-skip .gh-step-mark {
  color: var(--fg-faint);
}
.gh-step-running .gh-step-mark {
  color: var(--accent);
}

/* ── 最近一次 IP 获取来源（表） ── */
.gh-trace-table {
  /* 固定布局 + 表格自身不撑宽容器：默认 auto 布局会按「最宽单元格的 max-content」算列宽，
     而来源列现在有「社区源表 · raw.hellogithub.com「这类长串，auto 布局下整表必然横向溢出，
     把卡片顶破。fixed 让列宽只按下面的百分比分，内容再按各自换行规则折行。
     显式 width: 100% 之外还要 table-layout 固定，缺一不可 */
  width: 100%;
  table-layout: fixed;
  margin-top: 8px;
  border-collapse: collapse;
  font-size: 12px;
}
.gh-trace-table th,
.gh-trace-table td {
  padding: 4px 6px;
  border-bottom: 1px solid var(--line);
  text-align: left;
  vertical-align: top;
  /* 长域名 / 长来源一律允许断行，不允许把列撑宽（fixed 布局下超长串若不能断，会直接溢出单元格） */
  overflow-wrap: anywhere;
}
.gh-trace-table th {
  color: var(--fg-faint);
  font-weight: 500;
}
/* 三列按「域名窄 / IP 定宽 / 来源占余下」分配：来源列最长（「DoH 实时解析 · Cloudflare」），
   给它最多空间，域名与 IP 各自够用即可 */
.gh-trace-table th:nth-child(1),
.gh-trace-table td:nth-child(1) {
  width: 30%;
}
.gh-trace-table th:nth-child(2),
.gh-trace-table td:nth-child(2) {
  width: 26%;
}
.gh-trace-domain {
  color: var(--fg);
  word-break: break-all;
}
/* 来源列原为 white-space: nowrap（一行不换），是横向溢出的主因：
   最长的一条是「社区源表 · raw.hellogithub.com」以及未写入时的整句说明，
   在窄卡片里 nowrap 必然顶破容器。改为正常换行 + anywhere 断长串 */
.gh-trace-table td:last-child {
  white-space: normal;
  overflow-wrap: anywhere;
}
.gh-trace-table td.gh-src-good {
  color: var(--ok);
}
.gh-trace-table td.gh-src-warn {
  color: var(--warn);
}
</style>
