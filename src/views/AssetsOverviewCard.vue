<script lang="ts" setup>
// ============================================================================
// 「资源」Tab 的「资源概览」卡：整卡从 AssetsView.vue 抽出（概览汇总 / 数据目录 / 素材包）。
// 抽出的原因同 MediaCard / AssetsSkinsCard：AssetsView 顶在体积棘轮上，而这张卡的模板
// 一百余行（两个折叠区 + 素材包勾选与二次确认）。
//
// 划界：
//   · 卡片根节点的显隐 / 置顶 class 由父级 v-if / :class 挂在组件标签上；
//     折叠态由父级 useAssetsFolds 持有，按 :open 传入、@toggle 上抛。
//   · 素材包状态（assetsPack / assetsPicks / assetsConfirm）与目录路径都在父级，
//     本组件只读并把动作转发 —— 勾选框改的是父级状态，故走 @toggle-pick 而不是改 prop。
// ============================================================================
import { msgCls, type Flash } from '../composables/useFlash'
import { fmtBytes } from '../utils/format'
import type { AssetsPreviewResult } from '../types/services'

defineProps<{
  open: boolean
  // 概览汇总（父级 useAssetsStats 算好；收起态那一行与展开态的「导入素材」行共用）
  skinCount: number
  bubbleCount: number
  soundCount: number
  totalBytes: number
  unusedCount: number
  hasAnyAssets: boolean
  // —— 数据目录（父级 useAssetsDataDirs） ——
  dataDirs: { skins: string; sounds: string; bubbles: string; media: string } | null
  dataDirsOpen: boolean
  flash: Flash
  // —— 素材包（父级 useAssetsPack） ——
  assetsFoldOpen: boolean
  assetsBusy: boolean
  hasAssets: boolean
  assetsPack: AssetsPreviewResult | null
  assetsPicks: { skins: boolean; bubbles: boolean; sounds: boolean }
  assetsConfirm: boolean
  assetsAnyItem: boolean
  assetsSkinNames: string
  assetsBubbleNames: string
  assetsSoundNames: string
  packLine: (n: number | undefined, unit: string, detail: string) => string
}>()

const emit = defineEmits<{
  (e: 'toggle'): void
  (e: 'clear-unused'): void
  (e: 'clear-assets'): void
  (e: 'toggle-data-dirs'): void
  (e: 'open-data-dir', key: 'skins' | 'sounds' | 'bubbles' | 'media'): void
  (e: 'toggle-assets-fold'): void
  (e: 'export-assets'): void
  (e: 'pick-assets'): void
  (e: 'apply-assets'): void
  (e: 'cancel-assets'): void
  // 素材包三项勾选：状态归父级，这里只报「哪一项被点了」
  (e: 'toggle-pick', key: 'skins' | 'bubbles' | 'sounds'): void
}>()
</script>

<template>
  <section class="card" data-search="assetsOverview">
    <div class="card-head">
      <!-- 整卡可折叠（默认收起）：与「形象」「音效」「气泡图」三张卡同一套「私有折叠 + 搜索命中强制展开」。
           概览本身只有一行汇总（张数 / 体积），日常扫一眼就够，详细介绍与「数据目录 / 素材包」两个折叠都收起来 -->
      <button class="fold-title" type="button" :aria-expanded="open" @click="emit('toggle')">
        <span class="fold-caret">{{ open ? '▾' : '▸' }}</span>
        资源概览
      </button>
      <div class="head-actions">
        <button class="export-btn utils-btn utils-outline" type="button" :disabled="!unusedCount" @click="emit('clear-unused')">
          清除未使用{{ unusedCount ? `（${unusedCount}）` : '' }}
        </button>
        <button class="export-btn utils-btn utils-outline" type="button" :disabled="!hasAnyAssets" @click="emit('clear-assets')">清除全部素材</button>
      </div>
    </div>
    <!-- 收起态挂一行汇总：卡头的「清除未使用（N）」只报数量，这行把「共多少张 / 多大」补齐，不铺开也不丢信息 -->
    <p v-if="!open" class="hint">
      形象 {{ skinCount }} 张 · 气泡图 {{ bubbleCount }} 张 · 音效 {{ soundCount }} 段 · 合计 {{ fmtBytes(totalBytes) }}
    </p>
    <template v-if="open">
      <label class="field row">
        <span class="label">导入素材</span>
        <span class="asset-meta">
          形象 {{ skinCount }} 张 · 气泡图 {{ bubbleCount }} 张 · 音效 {{ soundCount }} 段 · 合计 {{ fmtBytes(totalBytes) }}
        </span>
      </label>
      <p class="hint">
        「清除未使用」只删当前用不到的素材（未用形象、提醒音、背景 / 片头），在用的保留；
        「清除全部素材」删光导入素材、形象 / 音色回退内置，均不影响其它设置。
      </p>

      <div class="fold">
        <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="dataDirsOpen" @click="emit('toggle-data-dirs')">
          {{ dataDirsOpen ? '收起数据目录' : '数据目录（导入 / 下载的素材存在哪）' }}
        </button>
        <div v-if="dataDirsOpen" class="guide">
          <p class="guide-use">
            导入的形象、气泡图与下载回来的共享素材都<strong>复制</strong>进插件的用户数据目录，不引用你选的原文件。
            换机器 / 清理前想直接看看有哪些文件，可以在这里打开对应目录：
          </p>
          <div class="field row" v-if="dataDirs">
            <span class="label">形象</span>
            <code class="dir-path" :title="dataDirs.skins">{{ dataDirs.skins }}</code>
            <button class="export-btn utils-btn utils-outline" type="button" @click="emit('open-data-dir', 'skins')">打开</button>
          </div>
          <div class="field row" v-if="dataDirs">
            <span class="label">音效</span>
            <code class="dir-path" :title="dataDirs.sounds">{{ dataDirs.sounds }}</code>
            <button class="export-btn utils-btn utils-outline" type="button" @click="emit('open-data-dir', 'sounds')">打开</button>
          </div>
          <div class="field row" v-if="dataDirs">
            <span class="label">气泡图</span>
            <code class="dir-path" :title="dataDirs.bubbles">{{ dataDirs.bubbles }}</code>
            <button class="export-btn utils-btn utils-outline" type="button" @click="emit('open-data-dir', 'bubbles')">打开</button>
          </div>
          <div class="field row" v-if="dataDirs && dataDirs.media">
            <span class="label">背景/片头</span>
            <code class="dir-path" :title="dataDirs.media">{{ dataDirs.media }}</code>
            <button class="export-btn utils-btn utils-outline" type="button" @click="emit('open-data-dir', 'media')">打开</button>
          </div>
          <p v-if="dataDirsOpen && !dataDirs" class="hint">宿主未提供数据目录信息。</p>
          <p v-if="flash.msg" class="msg" :class="msgCls(flash)">{{ flash.msg }}</p>
        </div>
      </div>

      <div class="fold">
        <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="assetsFoldOpen" @click="emit('toggle-assets-fold')">
          {{ assetsFoldOpen ? '收起素材包' : '素材包（换机器一次带走）' }}
        </button>
        <div v-if="assetsFoldOpen" class="guide">
          <p class="guide-use">
            <strong>导出：</strong>把导入的形象、气泡图与音效打包成一个 <code>.whaleassets</code> 文件。
            <strong>导入：</strong>形象与气泡图是<strong>补充</strong>（每张都新增，不动现有画廊与在用的那张），
            音效按<strong>槽位覆盖</strong>（同名槽位换成本包里的那段）。内置形象与内置音色不在包里，换机器后本来就有。
          </p>
          <div class="btn-row">
            <button class="secondary utils-btn utils-secondary" :disabled="assetsBusy || !hasAssets" @click="emit('export-assets')">导出素材包…</button>
            <button class="secondary utils-btn utils-secondary" :disabled="assetsBusy" @click="emit('pick-assets')">导入素材包…</button>
            <button v-if="assetsPack" class="secondary utils-btn utils-secondary" @click="emit('cancel-assets')">取消导入</button>
          </div>

          <div v-if="assetsPack">
            <p class="guide-use">
              已选文件：<code>{{ assetsPack.path }}</code><br />
              导出时间：{{ assetsPack.exportedAt || '未知' }} · 插件版本：{{ assetsPack.appVersion || '未知' }}
            </p>
            <label class="field row check">
              <span class="label">形象 <em>{{ packLine(assetsPack.has?.skins, '张', assetsSkinNames) }}</em></span>
              <input type="checkbox" :checked="assetsPicks.skins" :disabled="!assetsPack.has?.skins" @change="emit('toggle-pick', 'skins')" />
            </label>
            <label class="field row check">
              <span class="label">气泡图 <em>{{ packLine(assetsPack.has?.bubbles, '张', assetsBubbleNames) }}</em></span>
              <input type="checkbox" :checked="assetsPicks.bubbles" :disabled="!assetsPack.has?.bubbles" @change="emit('toggle-pick', 'bubbles')" />
            </label>
            <label class="field row check">
              <span class="label">音效 <em>{{ packLine(assetsPack.has?.sounds, '段', assetsSoundNames) }}</em></span>
              <input type="checkbox" :checked="assetsPicks.sounds" :disabled="!assetsPack.has?.sounds" @change="emit('toggle-pick', 'sounds')" />
            </label>
            <div class="btn-row">
              <button class="danger utils-btn utils-danger" :disabled="assetsBusy || !assetsAnyItem" @click="emit('apply-assets')">
                {{ assetsConfirm ? '确认导入？同名音效槽位会被覆盖' : '导入选中项' }}
              </button>
              <button v-if="assetsConfirm" class="secondary utils-btn utils-secondary" @click="emit('cancel-assets')">取消</button>
            </div>
          </div>
          <p v-if="flash.msg" class="msg" :class="msgCls(flash)">{{ flash.msg }}</p>
        </div>
      </div>
    </template>
  </section>
</template>
