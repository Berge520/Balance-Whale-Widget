<script lang="ts" setup>
/*
 * 「开发者」Tab → dsh 全量导出卡（P2 第二刀第三张，从 App.vue 原位搬出）。
 *
 * 与「dsh 插件开关」里的快照卡是两件事：那张卡白名单备 3 个文件、为了回滚 patch，
 * 这张卡全量、为了搬运。状态（dshExport*）仍在 composables/useDsh，
 * 因为 dshExportSetCred / dshExportSetNoMod 会写 cfg，落盘链路归父级。
 */
import { msgCls, type Flash } from '../composables/useFlash'
import type { DshExportPreviewResult } from '../types/services'

defineProps<{
  cardOn: (tab: string, key: string) => boolean
  cardCls: (key: string) => Record<string, boolean>
  open: boolean
  toggle: () => void
  dshExportInfo: DshExportPreviewResult | null
  dshExportBusy: boolean
  dshExportFlash: Flash
  dshExportSummary: string
  dshExportLastPath: string
  dshExportCreate: () => void
  dshExportRefresh: () => void
  dshExportReveal: () => void
  dshExportSetCred: (on: boolean) => void
  dshExportSetNoMod: (on: boolean) => void
  dshExportSize: (n: number) => string
  // 两个勾选项直接读配置（与宿主同源），不在组件里另存副本
  cred: boolean
  noMod: boolean
}>()
</script>

<template>
  <section v-if="cardOn('dev', 'dshExport')" class="card dsh-card" :class="cardCls('dshExport')" data-search="dshExport">
    <div class="card-head">
      <h2 class="card-toggle" @click="toggle()">
        <span class="caret">{{ open ? '▾' : '▸' }}</span>dsh 全量导出
        <span v-if="!open" class="card-sum">
          <template v-if="dshExportSummary">{{ dshExportSummary }}</template>
          <template v-else>点击展开查看</template>
        </span>
      </h2>
    </div>
    <template v-if="open">
      <p class="hint">
        把整个 <code>$DSH_HOME</code> 打包为 <code>.zip</code>（含 <code>profiles/</code> 下的
        patch、插件、会话记录），用于<strong>换机</strong>或存档。
        包内附 <code>whale-dsh-export.json</code> 清单，写明导出时间、来源目录与跳过项。
      </p>
      <p class="hint">
        与「dsh 插件开关」里的<strong>快照</strong>不同：快照只备 3 个文件、用于还原 patch；
        这里是全量搬运，<strong>不解析包内容、不负责还原</strong>。
      </p>

      <p v-if="dshExportInfo && !dshExportInfo.ok" class="hint">
        {{ dshExportInfo.error || '读取失败，请稍后重试。' }}
      </p>

      <template v-else-if="dshExportInfo">
        <label class="field row">
          <span class="label">来源目录</span>
          <span class="ver" :title="dshExportInfo.dshHome">{{ dshExportInfo.dshHome }}</span>
        </label>
        <label class="field row">
          <span class="label">预计导出</span>
          <span class="ver">
            {{ dshExportInfo.entries || 0 }} 个文件 / {{ dshExportSize(dshExportInfo.bytes || 0) }}
            <template v-if="dshExportInfo.excluded">（另有 {{ dshExportInfo.excluded }} 项不进包）</template>
          </span>
        </label>

        <!-- dsh 运行中提示：会话文件是追加写的，边跑边导可能拿到半条记录。
             放在「预计导出」正下方 —— 用户看完条目数就会往下扫，这里是必读位置。
             三种状态分开说：在跑（黄）/ 端口被别的程序占（灰，性质不同）/ 判不出来（灰） -->
        <p v-if="dshExportInfo.running && dshExportInfo.running.running" class="hint hint-warn">
          ⚠️ dsh <strong>正在运行</strong><template v-if="dshExportInfo.running.pid">（pid {{ dshExportInfo.running.pid }}）</template>。
          建议先退出再导出：会话记录<strong>边写边存</strong>，运行中可能取到写了一半的记录，
          配置也可能处于修改中间态。<strong>不退出也能导，但不保证是某一时刻的完整快照。</strong>
        </p>
        <p v-else-if="dshExportInfo.running && dshExportInfo.running.other" class="hint">
          端口 {{ dshExportInfo.running.other }} 被其他程序占用（不是 dsh，不影响导出）。
        </p>
        <!-- running 为 null = 探测没拿到结果。不谎报「没在跑」，明说判不出来 -->
        <p v-else-if="dshExportInfo.running === null" class="hint">
          未能确认 dsh 是否在运行；若正开着，建议先退出再导出。
        </p>

        <label class="field row">
          <span class="label">包含凭据</span>
          <input type="checkbox" :checked="cred" @change="dshExportSetCred(($event.target as HTMLInputElement).checked)" />
          <span class="hint">
            默认不带。<code>.credentials.yaml</code> 等在包内是<strong>明文</strong>，
            仅迁移登录态时勾选；勾了勿外传或上传网盘。
          </span>
        </label>
        <label class="field row">
          <span class="label">跳过依赖</span>
          <input type="checkbox" :checked="noMod" @change="dshExportSetNoMod(($event.target as HTMLInputElement).checked)" />
          <span class="hint">
            默认跳过 <code>node_modules</code>（可重装，体积是配置的几十倍）；
            取消会显著增大体积与耗时。
          </span>
        </label>

        <!-- 未勾凭据但目录里确实有凭据文件时给出具体名字，
             泛泛说「会排除凭据」用户不知道指的是哪个文件 -->
        <p v-if="!cred && dshExportInfo.credFiles?.length" class="hint">
          将排除 {{ dshExportInfo.credFiles.length }} 个凭据文件：
          <code>{{ dshExportInfo.credFiles.slice(0, 3).join('、') }}</code>
          <template v-if="dshExportInfo.credFiles.length > 3">等</template>
        </p>

        <p v-if="dshExportInfo.truncated" class="hint">
          ⚠️ 文件数超过上限（{{ dshExportInfo.maxEntries }}），<strong>导出会被拒绝</strong>。
          请先清理 <code>$DSH_HOME</code> 下的会话记录。
        </p>

        <div class="btn-row">
          <button
            class="utils-btn utils-primary"
            :disabled="dshExportBusy || !dshExportInfo.entries || dshExportInfo.truncated"
            @click="dshExportCreate()"
          >{{ dshExportBusy ? '导出中…' : '导出为 zip…' }}</button>
          <button class="secondary utils-btn utils-secondary" :disabled="dshExportBusy" @click="dshExportRefresh()">重新统计</button>
        </div>

        <p v-if="dshExportFlash.msg" class="msg" :class="msgCls(dshExportFlash)">{{ dshExportFlash.msg }}</p>
        <!-- 导出成功才给「打开所在文件夹」：路径只在本次导出后有效，
             刷新/重进页面就该消失，避免指向一个早被移走的文件 -->
        <div v-if="dshExportLastPath" class="fold">
          <button class="link-btn utils-btn utils-secondary" :title="dshExportLastPath" @click="dshExportReveal()">
            打开所在文件夹
          </button>
        </div>
      </template>
    </template>
  </section>
</template>
