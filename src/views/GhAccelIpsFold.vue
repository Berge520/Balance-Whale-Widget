<script lang="ts" setup>
// ============================================================================
// 「GitHub 加速」卡里的「编辑 IP 表」折叠区。
// 从 AccelView.vue 抽出：模板三十余行、样式五十余行，只读写一张草稿表，
// 与卡内开关 / 日志 / 来源清单都不共享状态。
//
// 划界：草稿表本体仍归父级 useGhAccelIpTable（`useGhAccelActions` 要读它判「表是否改过」），
// 故本组件只读，输入改动经 @edit-row 上抛 —— 子组件不改 props 里的行对象。
// ============================================================================
interface IpRow {
  domain: string
  ip: string
}

defineProps<{
  open: boolean
  // 草稿表（父级 useGhAccelIpTable 持有）
  rows: IpRow[]
  // 校验进行中（按钮禁用 + 呼吸态）
  verifying: boolean
  // 最近一次校验结论（null = 还没校验过）
  verify: { checkedAt: number; bad: unknown[] } | null
  // 进行中的动作文案（'verify' → 「校验中…」）
  pendingText: (key: string) => string
  // 单行状态（ok / bad / stale / ''）与它的中文标签
  stateOf: (domain: string, ip: string) => string
  stateText: (state: string) => string
}>()

const emit = defineEmits<{
  (e: 'toggle'): void
  // 输入改动：父级写回草稿表（本组件不改 props 里的行对象）
  (e: 'edit-row', index: number, field: 'domain' | 'ip', value: string): void
  (e: 'remove-row', index: number): void
  (e: 'add-row'): void
  (e: 'save'): void
  (e: 'verify'): void
  (e: 'drop-bad'): void
}>()
</script>

<template>
  <div class="fold">
    <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="open" @click="emit('toggle')">
      {{ open ? '收起 IP 表编辑' : '编辑 IP 表' }}
    </button>
    <div v-if="open" class="guide">
      <p class="hint">一行一个域名 + IP，域名留空或 IP 非法会在保存时丢弃；编辑完点「保存 IP 表」。</p>
      <div v-for="(row, i) in rows" :key="i" class="gh-ip-row">
        <input class="gh-ip-domain" :value="row.domain" placeholder="域名，如 github.com" spellcheck="false"
               @input="emit('edit-row', i, 'domain', ($event.target as HTMLInputElement).value)" />
        <input class="gh-ip-ip" :value="row.ip" placeholder="IPv4，如 140.82.112.3" spellcheck="false"
               @input="emit('edit-row', i, 'ip', ($event.target as HTMLInputElement).value)" />
        <span class="gh-ip-state" :class="'gh-ip-' + stateOf(row.domain, row.ip)">{{ stateText(stateOf(row.domain, row.ip)) }}</span>
        <button class="link-btn utils-btn utils-secondary" @click="emit('remove-row', i)">删除</button>
      </div>
      <div class="btn-row">
        <button class="secondary utils-btn utils-secondary" @click="emit('add-row')">＋ 添加域名</button>
        <button class="secondary utils-btn utils-secondary" @click="emit('save')">保存 IP 表</button>
        <button class="secondary utils-btn utils-secondary" :class="{ 'btn-busy': pendingText('verify') }" :disabled="verifying" @click="emit('verify')">
          {{ pendingText('verify') || '校验可用性' }}
        </button>
        <button
          v-if="verify && verify.bad.length"
          class="secondary utils-btn utils-secondary"
          @click="emit('drop-bad')"
        >清除 {{ verify.bad.length }} 条不可用</button>
      </div>
      <p class="hint" v-if="verify">
        校验于 {{ new Date(verify.checkedAt).toLocaleTimeString() }}：<span class="gh-ip-ok">可用</span> /
        <span class="gh-ip-bad">不可用</span>（连不上该域名的正确边缘，清掉后开启时会自动改用其它来源）/
        <span class="gh-ip-stale">探测失败但仍是当前 DNS 解析结果</span>（多为瞬时抖动，建议保留）。
      </p>
    </div>
  </div>
</template>

<style scoped>
/* 说明容器：与全局 .guide 只差这两条 —— 里面有长域名 / 长 IP，窄卡片里要能收缩断行
   （原先是 AccelView 的 .gh-accel .guide 覆写，值未改） */
.guide {
  min-width: 0;
  overflow-wrap: anywhere;
}
/* IP 表编辑行（域名 + IP 两个输入框并排） */
.gh-ip-row {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-top: 8px;
}
.gh-ip-row input {
  flex: 1;
  padding: 5px 8px;
  border: 1px solid rgba(127, 127, 127, 0.25);
  border-radius: 6px;
  background: rgba(127, 127, 127, 0.08);
  color: var(--fg);
  font-size: 12px;
}
.gh-ip-row .gh-ip-ip {
  flex: 0 0 150px;
}
.gh-ip-state {
  flex: none;
  width: 42px;
  font-size: 11px;
  color: var(--fg-faint);
}
.gh-ip-state.gh-ip-ok {
  color: var(--ok);
}
.gh-ip-state.gh-ip-bad {
  color: var(--err);
}
.gh-ip-state.gh-ip-stale {
  color: var(--warn);
}
.gh-ip-ok {
  color: var(--ok);
}
.gh-ip-bad {
  color: var(--err);
}
.gh-ip-stale {
  color: var(--warn);
}
.gh-ip-row .link-btn {
  margin-top: 0;
}
</style>
