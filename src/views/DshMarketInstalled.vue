<script lang="ts" setup>
/*
 * dsh 插件市场 → 「已装包」清单（从 DshMarketCard.vue 拆出，体积棘轮 700 行）。
 *
 * 为什么单独成组件：这份清单是**纯本地**的（读 profile/package.json + patch），与联网、
 * 与目录加载都无关，却常驻在市场卡最上方 —— 它自己的 4 类行内状态（依赖声明 / patch 启停 /
 * 无 patch 条目 / 目录里找不到的原因）就占了市场卡正文的十分之一。
 *
 * 只渲染、不持状态：行数据、摘要、忙碌标记、卸载动作全由 useDshMarket 注入。
 */
import type { DshMarketPlugin } from '../types/services'

// 行形状由宿主 dshMarketInstalledList 推导；只写模板真正读到的字段
export type DshMarketInstalledRow = {
  key: string
  hit?: { inDeps?: boolean; inPatch?: boolean; disabled?: boolean; depVersion?: string }
}

defineProps<{
  count: string
  fold: boolean
  list: DshMarketInstalledRow[]
  // 「目录里找不到这条包」的原因文案（查表，不逐行现算）
  noteMap: Record<string, string>
  busy: boolean
  statusBusy: boolean
  // 本地已装状态是否读到了：没读到就不摊列表，改提示重试
  hasStatus: boolean
  toggle: () => void
  refresh: () => void
  // 停用（留包）/ 彻底删除都先出计划再确认，故统一走预览入口
  preview: (p: DshMarketPlugin, force: boolean) => void
}>()
</script>

<template>
  <div class="fold">
    <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="!fold" @click="toggle()">已装包（{{ count }}）</button>
    <!-- 刷新入口跟着「已装包」一起常显：读取失败时状态为 null，原先只挂在市场区的那个按钮根本不渲染 -->
    <button class="link-btn utils-btn utils-secondary" style="margin-left: 8px" :disabled="statusBusy" @click="refresh()">{{ statusBusy ? '读取中…' : '刷新已装状态' }}</button>
    <div v-if="hasStatus && !fold && list.length" class="patch-list">
      <p class="hint">
        从 <code>profile/package.json</code> 与 patch 直读的<strong>真实已装状态</strong>，
        与目录是否加载无关。<strong>「停用」只写 patch（包留磁盘）</strong>；
        <strong>「彻底删除」</strong>才 <code>pnpm remove</code>。
        两者都<strong>先出计划再确认</strong>，写入前自动建快照。
      </p>
      <div v-for="row in list" :key="row.key" class="patch-item" :class="{ 'patch-off': row.hit?.disabled === true }">
        <span class="patch-id" :title="row.key">{{ row.key }}</span>
        <span v-if="row.hit?.inDeps" class="patch-tag" :title="'声明范围：' + (row.hit?.depVersion || '（读不到）')">
          依赖{{ row.hit?.depVersion ? ' ' + row.hit.depVersion : '' }}
        </span>
        <span v-if="row.hit?.inPatch" class="patch-state" :class="row.hit?.disabled ? 'state-off' : 'state-on'">
          {{ row.hit?.disabled ? '已禁用' : '启用中' }}
        </span>
        <span v-else class="patch-tag" title="patch 里没有这一条，只能删包，不能只停用">无 patch 条目</span>
        <!-- 目录里找不到这条包时把「为什么没有更新按钮」说出来（见 noteMap）。
             查表而非调用函数：逐行现算是 O(目录 × 已装) 量级，展开即卡死 -->
        <span v-if="noteMap[row.key]" class="patch-note">{{ noteMap[row.key] }}</span>
        <!-- 禁用：只在 patch 里已有该条目时才给。宿主 dshPatchToggle 要求 id 已存在，
             做不到「新加」；强行给必然报「patch 里没有这条」（与插件开关卡同一约束）。
             包不在 patch 里时想禁，得先让它在 patch 里出现 —— 那属于「插件开关」卡的活。 -->
        <!-- 停用 / 启用：蓝色次操作，与目录条目、以及其它卡片同名同色 -->
        <button
          v-if="row.hit?.inPatch"
          class="secondary patch-btn utils-btn utils-secondary"
          :disabled="busy || row.hit?.disabled"
          @click="preview({ spec: '', npm: row.key, name: row.key } as DshMarketPlugin, false)"
        >{{ row.hit?.disabled ? '启用（留包）' : '停用（留包）' }}</button>
        <!-- 彻底删除：只在包真的在 dependencies 里才给（与目录条目同判据）——
             包不在依赖里时 pnpm remove 没东西可删，白跑一趟。
             用 utils-danger 危险档，与目录条目的「卸载」同一个色 -->
        <button
          v-if="row.hit?.inDeps"
          class="patch-btn utils-btn utils-danger"
          :disabled="busy"
          title="从 profile 彻底删掉这个包（pnpm remove），只删该包名，不做依赖反查"
          @click="preview({ spec: '', npm: row.key, name: row.key } as DshMarketPlugin, true)"
        >彻底删除</button>
      </div>
    </div>
    <p v-else-if="!fold" class="hint">还没读到已装包：本地 profile 可能尚未生成，或读取失败。点「刷新已装状态」重试。</p>
  </div>
</template>
