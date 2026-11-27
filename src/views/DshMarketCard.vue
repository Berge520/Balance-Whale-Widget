<script lang="ts" setup>
/*
 * 「开发者」Tab → dsh 插件市场卡（P2 第二刀最后一张，从 App.vue 原位搬出）。
 *
 * 只搬模板、不搬状态：目录抓取 / 已装状态 / 兼容性探测 / 更新检查 / 安装计划全由
 * composables/dsh/useDshMarket 持有 —— 它们会联网、要读 dsh 运行状态，还跟「隔离」卡
 * 共用同一份宿主快照，所以是这一刀里 props 最多的一张。
 *
 * 组件内只留两样东西：
 *   1) 卡头开合 —— 状态在父级（devFolds），展开时父级还要补读一次已装状态与新鲜度；
 *   2) 进度日志的 DOM —— <pre> 是 v-if，收起 / 重挂都会换节点，用 watch 把节点回传给域里
 *      那支「有新输出就滚到底」的 watch。
 *
 * 原先模板里对状态的就地赋值（分类按钮、筛选开关、翻页、收起提示等）已收敛到
 * useDshMarket 的 dshMarketXxx 动作，模板只按名字调。
 */
import { ref, watch } from 'vue'
import type { DshHostCompatVerdict, DshMarketInstalledEntry, DshMarketPingEntry, DshMarketPlugin } from '../types/services'
import { msgCls, type Flash } from '../composables/useFlash'
// 「已装包」清单单独成组件（体积棘轮）：它纯本地、与目录无关，却有好几类行内状态
import DshMarketInstalled from './DshMarketInstalled.vue'
import type { DshMarketInstalledRow } from './DshMarketInstalled.vue'

// 下面这些形状都由 useDshMarket / 宿主推断而来，宿主类型里没有独立导出，故就地声明。
// 只写模板真正读到的字段，多写一份就等于多一处会漂移的契约。
type DshMarketCatalog = { ok?: boolean; error?: string; stale?: boolean; staleReason?: string; count?: number; plugins?: DshMarketPlugin[] } | null
// 字段与 useDshMarket 里 dshMarketPlan 的声明保持同形（哪条分支填哪些字段由域决定，故全可选）
type DshMarketPlanRow = {
  action: 'install' | 'uninstall' | 'remove' | 'update'
  npm: string
  name: string
  message: string
  id?: string
  needsBuild?: boolean
  spec?: string
  version?: string
  exact?: boolean
  targetVersion?: string
  npmName?: string
  depVersion?: string
  hostIncompatible?: boolean
  hostForced?: boolean
}
type DshMarketPlan = DshMarketPlanRow | null
type DshMarketRetry = { name: string; code: string } | null
type DshMarketAllowBuilds = { spec: string; name: string; key: string; file: string } | null
// type DshMarketInstalledRow 已随「已装包」清单迁到 DshMarketInstalled.vue
// 分类 chip：模板读的是 key / zh / en（dshMarketCategorySplit.top / .rest 的元素）
type DshMarketCategoryRow = { key: string; zh?: string; en?: string }
type DshMarketState = 'all' | 'installed' | 'notInstalled'
// 与 useDshMarket 里的 DshMarketSort 同值（域未导出该类型，故就地声明一份）
type DshMarketSort = 'stars' | 'downloads' | 'added' | 'name'
type DshMarketFoldKey = 'help' | 'filters' | 'source' | 'install'

const props = defineProps<{
  cardOn: (tab: string, key: string) => boolean
  cardCls: (key: string) => Record<string, boolean>
  // 卡头开合：状态在父级，展开时父级顺带做「已装状态 / 新鲜度」补读
  open: boolean
  toggle: () => void
  cfg: any
  patchCfg: (p: Record<string, any>) => void
  openDoc: (url: string) => void
  // 域常量（与 useDshMarket 同源；模板只用这三样，其余常量留在域里）
  DSH_MARKET_PAGE: number
  DSH_MARKET_REGISTRIES: { id: string; url: string; label: string }[]
  DSH_MARKET_TAIL_LINES: number
  // ── 以下全部来自 useDshMarket 的返回表 ──
  dshMarket: DshMarketCatalog
  dshMarketSummary: string
  // 模板只读 .file（「写入位置」），其余字段本卡不用
  dshMarketStatus: { file?: string } | null
  dshMarketStatusBusy: boolean
  dshMarketRefreshStatus: () => void
  dshMarketRevealed: boolean
  dshMarketReveal: () => void
  dshMarketLoaded: boolean
  dshMarketFlash: Flash
  dshMarketBusy: boolean
  dshMarketSourceText: string
  dshMarketSourceShort: string
  dshMarketPing: DshMarketPingEntry[]
  dshMarketPingBusy: boolean
  dshMarketPingOf: (url: string) => DshMarketPingEntry | undefined
  dshMarketPingRun: () => void
  dshMarketUseFastest: () => void
  dshMarketLoad: (force?: boolean) => void
  dshMarketAllowBuilds: DshMarketAllowBuilds
  dshMarketDismissBuilds: () => void
  dshMarketRetry: DshMarketRetry
  dshMarketDismissRetry: () => void
  dshMarketRetryNow: () => void
  dshMarketInstalledFold: boolean
  dshMarketToggleInstalledFold: () => void
  dshMarketInstalledList: DshMarketInstalledRow[]
  dshMarketInstalledSummary: string
  // 只透传给 DshMarketInstalled（「目录里找不到这条包」的原因文案）
  dshMarketInstalledNoteMap: Record<string, string>
  dshMarketPreviewUninstall: (p: DshMarketPlugin, force: boolean) => void
  dshMarketFolds: Record<DshMarketFoldKey, boolean>
  dshMarketToggleFold: (k: DshMarketFoldKey) => void
  dshMarketKeyword: string
  dshMarketCategory: string
  dshMarketCategorySplit: {
  top: DshMarketCategoryRow[]
  rest: DshMarketCategoryRow[]
  restCount: number
  }
  // 模板里是 `dshMarketCategoryText(p.category)` 调用，入参分类 key
  dshMarketCategoryText: (key: string) => string
  // 模板里是 `dshMarketCategoryCount[c.key]` —— 是「分类 → 条数」映射，不是单个数
  dshMarketCategoryCount: Record<string, number>
  dshMarketCatExpand: boolean
  dshMarketToggleCatExpand: () => void
  dshMarketPickCategory: (key: string) => void
  dshMarketSetKeyword: (v: string) => void
  dshMarketState: DshMarketState
  dshMarketSetState: (s: DshMarketState) => void
  dshMarketOnlyUpdate: boolean
  dshMarketToggleOnlyUpdate: () => void
  dshMarketOnlyCompat: boolean
  dshMarketToggleOnlyCompat: () => void
  dshMarketCompatCount: number
  // 排序轴是联合类型（域里 DshMarketSort），类型跟着域走
  dshMarketSort: DshMarketSort
  dshMarketSortDesc: boolean
  dshMarketSortLabel: string
  dshMarketSortTip: (label: string) => string
  dshMarketPickSort: (k: DshMarketSort) => void
  // 当前页条目
  dshMarketPageList: DshMarketPlugin[]
  // 页码序列（数字或省略号占位）
  dshMarketPageItems: (number | '...')[]
  // 筛选后的全量结果（只用来判空）
  dshMarketList: DshMarketPlugin[]
  dshMarketPageNo: number
  dshMarketPageCount: number
  dshMarketPageTo: (n: number) => void
  dshMarketUpdateCount: number
  dshMarketUpdateTip: (p: DshMarketPlugin) => string
  dshMarketHasUpdate: (p: DshMarketPlugin) => boolean
  dshMarketCheckLatestPage: () => void
  dshMarketLatestBusy: boolean
  dshMarketLatestTargets: DshMarketPlugin[]
  dshMarketLatestText: (p: DshMarketPlugin) => string
  dshMarketLatestTip: (p: DshMarketPlugin) => string
  dshMarketLatestSummary: () => string
  dshMarketLatestStales: DshMarketPlugin[]
  dshMarketLatestOf: (p: DshMarketPlugin) => { version?: string; error?: string } | null
  // 兼容性：结论对象由 useDshHostCompat（B 层）注入，本卡只读。
  // 三件套的入参是**整个结论对象**（模板传 dshMarketCompatOf(p)!），不是状态串
  dshMarketCompatClass: (v: DshHostCompatVerdict) => string
  dshMarketCompatTagText: (v: DshHostCompatVerdict) => string
  dshMarketCompatTip: (v: DshHostCompatVerdict) => string
  dshMarketCompatOf: (p: DshMarketPlugin) => DshHostCompatVerdict | null
  // 「检查兼容」只对能剥出裸 npm 包名的条目开放；查中状态也按条目判
  dshMarketCompatable: (p: DshMarketPlugin) => boolean
  dshMarketCompatChecking: (p: DshMarketPlugin) => boolean
  dshMarketCheckCompat: (p: DshMarketPlugin) => void
  dshMarketPlan: DshMarketPlan
  dshMarketPlanCancel: () => void
  dshMarketTicking: boolean
  dshMarketElapsedText: () => string
  dshMarketActionLabel: () => string
  dshMarketPhaseText: () => string
  dshMarketLastCmd: string
  dshMarketLogTail: string
  // 行级「处理中」标记：模板拿它跟 p.spec 比
  dshMarketPending: string
  setDshMarketLogEl: (el: HTMLElement | null) => void
  dshMarketForcePlan: () => void
  dshMarketConfirm: () => void
  dshMarketPreviewInstall: (p: DshMarketPlugin) => void
  dshMarketPreviewInstallExact: (p: DshMarketPlugin) => void
  dshMarketExactable: (p: DshMarketPlugin) => boolean
  dshMarketVersionText: (p: DshMarketPlugin) => string
  dshMarketOfficialText: (p: DshMarketPlugin) => string
  dshMarketPinText: (p: DshMarketPlugin) => string
  dshMarketPlainDep: (p: DshMarketPlugin) => boolean
  dshMarketPlainDepTip: (p: DshMarketPlugin) => string
  dshMarketBaseVer: (p: DshMarketPlugin) => string
  dshMarketHitAt: (p: DshMarketPlugin) => DshMarketInstalledEntry | null
  dshRestartNow: () => void
  // 父级派生 / 宿主配置（就地读写，不另存副本）
  dshPatchProfile: string
}>()

// 进度日志 DOM 回传给域里的自动滚底 watch
const logEl = ref<HTMLElement | null>(null)
watch(logEl, (el) => props.setDshMarketLogEl(el), { immediate: true })
</script>

<template>
    <section v-if="cardOn('dev', 'dshMarket')" class="card dsh-card" :class="cardCls('dshMarket')" data-search="dshMarket">
      <div class="card-head">
        <h2 class="card-toggle" @click="toggle()">
          <span class="caret">{{ open ? '▾' : '▸' }}</span>dsh 插件市场
          <!-- 收起态摘要：与其余卡同构 —— 只在「本会话已展开读过」后才显示，否则不预读、直接提示点开 -->
          <span v-if="!open" class="card-sum">{{ dshMarketSummary }}</span>
        </h2>
      </div>
      <template v-if="open">
      <!-- 入口态：「进入市场」点过后，按钮与介绍退场，联网警示必须留下（后面就是真正出站的按钮）。 -->
      <template v-if="!dshMarketRevealed">
        <p class="hint">浏览 dsh 插件目录（4000+ 条），搜到后<strong>直接装进 profile</strong>。</p>
        <p class="hint">⚠️ <strong>本卡会联网</strong>（其余卡片展开时只读本地，联网动作都要你点按钮）。默认不发请求：展开只读一次已装状态，点「进入市场」才出站。</p>
        <div class="btn-row">
          <button class="utils-btn utils-primary" @click="dshMarketReveal()">进入市场</button>
        </div>
      </template>
      <p v-else class="hint">⚠️ <strong>本卡会联网</strong>（其余卡片展开时只读本地）：点「加载目录」才出站，之前只读本地已装状态。</p>

      <!-- 已装包清单：「卸载」的兜底入口。放在「进入市场」之前 —— 它纯本地，多数人根本不进市场；
           且必须独立于目录列表：已装但不在目录里 / install 字段认不出的包，列表里永远找不到行。 -->
      <DshMarketInstalled :count="dshMarketInstalledSummary" :fold="dshMarketInstalledFold" :list="dshMarketInstalledList"
        :note-map="dshMarketInstalledNoteMap" :busy="dshMarketBusy" :status-busy="dshMarketStatusBusy"
        :has-status="!!dshMarketStatus" :toggle="dshMarketToggleInstalledFold" :refresh="dshMarketRefreshStatus"
        :preview="dshMarketPreviewUninstall" />

      <template v-if="dshMarketRevealed">
      <!-- 下面三块折叠：来源设置 / 安装说明 / 筛选排序 —— 说明与设置放一起，默认只留主操作。 -->
      <div class="fold">
        <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="dshMarketFolds.source" @click="dshMarketToggleFold('source')">
          {{ dshMarketFolds.source ? '收起来源设置' : '来源设置' }}（{{ dshMarketSourceShort }}）
        </button>
        <div v-if="dshMarketFolds.source" class="guide">
          <p class="hint">⚡ <strong>多源并发竞速，先到先用</strong>，其余立即取消。官方源 4.37MB 实测 52–99 秒（常连不上），npm 镜像 1.09MB、0.2–0.7 秒，<strong>内容同源</strong>，故官方源默认关闭；勾上只多占一条连接。下方单选只改偏好、<strong>不触发抓取</strong>；先「测速」再「用最快的」可选出当前最快源。</p>
          <div class="mkt-src">
            <label class="mkt-src-row">
              <input type="radio" :value="''" :checked="cfg.dshMarketRegistry === ''" @change="patchCfg({ dshMarketRegistry: '' })">
              <span>默认（宿主内置，当前为延迟最低的一条）</span>
            </label>
            <label v-for="r in DSH_MARKET_REGISTRIES" :key="r.id" class="mkt-src-row">
              <input type="radio" :value="r.url" :checked="cfg.dshMarketRegistry === r.url" @change="patchCfg({ dshMarketRegistry: r.url })">
              <span>{{ r.label }}</span>
              <span v-if="dshMarketPingOf(r.url)" class="mkt-src-ms" :class="{ 'mkt-src-bad': !dshMarketPingOf(r.url)?.ok }">
                {{ dshMarketPingOf(r.url)?.ok ? (dshMarketPingOf(r.url)?.ms + ' ms') : '测不通' }}
              </span>
            </label>
            <label class="mkt-src-row">
              <input type="checkbox" :checked="!!cfg.dshMarketOfficial" @change="patchCfg({ dshMarketOfficial: ($event.target as HTMLInputElement).checked })">
              <span>同时让官方源参赛（慢，但来源最权威）</span>
            </label>
            <div class="btn-row mkt-src-btns">
              <button class="utils-btn utils-secondary" :disabled="dshMarketPingBusy" @click="dshMarketPingRun()">{{ dshMarketPingBusy ? '测速中…' : '测速' }}</button>
              <button class="utils-btn utils-secondary" :disabled="dshMarketPingBusy || !dshMarketPing.some(x => x.ok)" @click="dshMarketUseFastest()">用最快的</button>
            </div>
          </div>
        </div>
      </div>
      <!-- 安装机制收进折叠：它是「为什么可以信它」的解释，不是操作步骤，但关系到敢不敢点安装。 -->
      <div class="fold">
        <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="dshMarketFolds.install" @click="dshMarketToggleFold('install')">
          {{ dshMarketFolds.install ? '收起安装说明' : '安装说明' }}（快照 + 回读校验；装完需重启 dsh）
        </button>
        <div v-if="dshMarketFolds.install" class="guide">
          <p class="hint">⚠️ 安装走 <code>pnpm add --dir &lt;profiles/{{ dshPatchProfile }}&gt;</code> 写入 profile 的 <code>package.json</code>。<strong>写入前强制建快照，装完回读校验</strong>（dsh 对写坏的配置不报错，不能只信 pnpm 退出码）。</p>
          <p class="hint">⚠️ 装完 / 停用后 <strong>需重启 dsh 才生效</strong>；不会自动重启（会中断正在跑的会话），请点「重启 dsh」。</p>
        </div>
      </div>
      <div class="btn-row">
        <button class="utils-btn utils-primary" :disabled="dshMarketBusy" @click="dshMarketLoad(false)">{{ dshMarketBusy ? '加载中…' : (dshMarket ? '刷新目录' : '加载目录') }}</button>
        <button class="secondary utils-btn utils-secondary" :disabled="dshMarketBusy" @click="dshMarketLoad(true)">强制重抓</button>
        <button class="secondary utils-btn utils-secondary" @click="dshRestartNow()">重启 dsh</button>
      </div>
      <p v-if="dshMarketFlash.msg" class="msg" :class="msgCls(dshMarketFlash)">{{ dshMarketFlash.msg }}</p>

      <!-- 瞬时失败（宿主已自动重试一次仍失败）给一次手动再试；与下面的 allowBuilds 引导互斥、不要改配置。 -->
      <template v-if="dshMarketRetry">
        <p class="hint">这次失败像<strong>瞬时问题</strong>（网络抖动或拉取超时），不是配置错误，已自动重试一次仍未成功。稍等后直接再试即可，无需改配置。</p>
        <div class="btn-row">
          <button class="utils-btn utils-primary" :disabled="dshMarketBusy" @click="dshMarketRetryNow()">{{ dshMarketBusy ? '处理中…' : '重试一次' }}</button>
          <button class="secondary utils-btn utils-secondary" :disabled="dshMarketBusy" @click="dshMarketDismissRetry()">知道了</button>
        </div>
      </template>

      <!-- pnpm 拦下 prepare 构建（本卡出现过一次 allowBuilds 失败才显示）。
           ⚠️ 不能自动帮用户写：key 带 commit hash、只有报错时出现，且 allowBuilds 是 pnpm 的**安全机制**
              （阻止来源不明的包安装时跑脚本），替用户静默放行等于废掉它。故只摆原文与位置，写由用户决定。 -->
      <template v-if="dshMarketAllowBuilds">
        <p class="hint">⚠️ <strong>pnpm 拦下了构建脚本</strong>：<code>{{ dshMarketAllowBuilds.name || dshMarketAllowBuilds.spec }}</code> 靠 <code>prepare</code> 在安装时构建，pnpm 默认不放行。这不是失败，是安全机制，显式允许后再装一次。</p>
        <p class="hint">把这行加进 <code>{{ dshMarketAllowBuilds.file }}</code> 的 <code>allowBuilds:</code> 下（缩进与已有条目一致），保存后重装：</p>
        <p class="hint"><code>{{ dshMarketAllowBuilds.key }}: true</code></p>
        <p class="hint">⚠️ 放行后该包安装时<strong>可执行任意脚本</strong>，先确认来源可信。key 带 commit hash，<strong>装前无法预知</strong>，这类插件注定先失败一次。</p>
        <div class="btn-row">
          <button class="secondary utils-btn utils-secondary" @click="dshMarketDismissBuilds()">知道了</button>
        </div>
      </template>

      <label v-if="dshMarket && dshMarket.ok" class="field row">
        <span class="label">数据来源</span>
        <span class="ver">{{ dshMarketSourceText }}</span>
      </label>
      <label v-if="dshMarketStatus" class="field row">
        <span class="label">写入位置</span>
        <span class="ver" :title="dshMarketStatus.file">{{ dshMarketStatus.file }}</span>
      </label>

      <!-- 还没加载：给一句话，不摊空列表（空列表会被误读成「目录里没有插件」） -->
      <p v-if="!dshMarketLoaded" class="hint">点「加载目录」抓取插件清单（默认 npm 镜像，约 1MB；首次约 1 秒，60 秒内复用缓存）。</p>

      <template v-else-if="dshMarket && !dshMarket.ok">
        <p class="hint">{{ dshMarket.error || '目录加载失败，请稍后重试。' }}</p>
      </template>

      <template v-else-if="dshMarket && dshMarket.ok">
        <!-- 离线降级：内容不是刚抓的，必须挡在最前面 —— 用户会照 stars/downloads 做判断 -->
        <p v-if="dshMarket.stale" class="hint">⚠️ 在线来源都取不到（{{ dshMarket.staleReason || '未知原因' }}），显示的是<strong>上次抓到的目录副本</strong>，可能已过期。</p>

        <!-- 筛选器收进折叠：浏览的主体是列表，三个筛选控件常驻会把列表挤下去 -->
        <div class="fold">
          <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="dshMarketFolds.filters" @click="dshMarketToggleFold('filters')">
            {{ dshMarketFolds.filters ? '收起筛选' : '筛选与排序' }}
          </button>
          <div v-if="dshMarketFolds.filters" class="guide">
            <label class="field row">
              <span class="label">关键词</span>
              <input :value="dshMarketKeyword" type="text" maxlength="60"
                placeholder="空格分词，如「翻译 离线」；-词 排除，如「翻译 -离线」"
                @input="dshMarketSetKeyword(($event.target as HTMLInputElement).value)">
            </label>
            <!-- 分类 chip 行（原 <select> 看不出各类条数）：只精选常用类常显、其余折叠 —— 平铺 24 个会占三行
                 把「范围 / 排序」挤出首屏；折叠段里的选中项提到常显段（否则筛选项会消失、找不到取消入口），
                 排布见 dshMarketCategorySplit。折叠开关只在真有折起来的分类时出现 -->
            <div class="iso-axis">
              <span class="iso-axis-label">分类</span>
              <button class="iso-axis-btn" :class="{ 'iso-axis-on': dshMarketCategory === '' }" @click="dshMarketPickCategory('')">全部（{{ dshMarket.count || dshMarket.plugins?.length || 0 }}）</button>
              <button v-for="c in dshMarketCategorySplit.top" :key="c.key" class="iso-axis-btn"
                :class="{ 'iso-axis-on': dshMarketCategory === c.key }"
                :disabled="!(dshMarketCategoryCount[c.key] || 0) && dshMarketCategory !== c.key"
                :title="dshMarketCategoryCount[c.key] ? c.key : c.key + '（目录里没有此类插件）'"
                @click="dshMarketPickCategory(c.key)">{{ c.zh || c.en || c.key }}（{{ dshMarketCategoryCount[c.key] || 0 }}）</button>
              <!-- ⚠️ 计数用 restCount 而不是 rest.length：rest 含「选中项之外的有计数类」，展开后选中项归到常显段，
                   用它会让「N 个」在展开一瞬间变样；restCount 是折叠前算好的常数 -->
              <button v-if="dshMarketCategorySplit.rest.length" class="iso-axis-btn iso-cat-toggle"
                :title="dshMarketCatExpand ? '收起不常用的分类' : '展开其余 ' + dshMarketCategorySplit.restCount + ' 个分类（按条数由多到少）'"
                :aria-expanded="dshMarketCatExpand ? 'true' : 'false'" @click="dshMarketToggleCatExpand()">
                <span class="iso-cat-caret">{{ dshMarketCatExpand ? '▴' : '▾' }}</span>
                {{ dshMarketCatExpand ? '收起' : dshMarketCategorySplit.restCount + ' 个' }}
              </button>
            </div>
            <!-- 折起来那段单独一行。⚠️【必须按条数重排】，不能直接用 rest 顺序：rest = usable.slice(补进来的名额) + empty，
                 原样渲染会让这段在展开时跳到前面。v-if 而非 v-show —— 收起时不该留在 DOM 里被 Tab 走到 -->
            <div v-if="dshMarketCatExpand" class="iso-axis">
              <span class="iso-axis-label">其余</span>
              <button v-for="c in [...dshMarketCategorySplit.rest].sort((a, b) => (dshMarketCategoryCount[b.key] || 0) - (dshMarketCategoryCount[a.key] || 0))"
                :key="c.key" class="iso-axis-btn"
                :class="{ 'iso-axis-on': dshMarketCategory === c.key }"
                :disabled="!(dshMarketCategoryCount[c.key] || 0) && dshMarketCategory !== c.key"
                :title="dshMarketCategoryCount[c.key] ? c.key : c.key + '（目录里没有此类插件）'"
                @click="dshMarketPickCategory(c.key)">{{ c.zh || c.en || c.key }}（{{ dshMarketCategoryCount[c.key] || 0 }}）</button>
            </div>
            <div class="iso-axis">
              <span class="iso-axis-label">范围</span>
              <button class="iso-axis-btn" :class="{ 'iso-axis-on': dshMarketState === 'all' }" @click="dshMarketSetState('all')">全部</button>
              <button class="iso-axis-btn" :class="{ 'iso-axis-on': dshMarketState === 'installed' }" @click="dshMarketSetState('installed')">已装</button>
              <button class="iso-axis-btn" :class="{ 'iso-axis-on': dshMarketState === 'notInstalled' }" @click="dshMarketSetState('notInstalled')">未装</button>
              <!-- 「只看可更新」/「只看 DSH 兼容」单开开关、不并进「范围」三选一：互斥关系不成立（可更新必然已装；
                   兼容性与装没装无关），并进去会出现语义矛盾的选项 -->
              <button class="iso-axis-btn" :class="{ 'iso-axis-on': dshMarketOnlyUpdate }" :disabled="!dshMarketUpdateCount"
                :title="dshMarketUpdateCount ? '只看已装且有新版的' : '当前没有可更新的插件'"
                @click="dshMarketToggleOnlyUpdate()">只看可更新{{ dshMarketUpdateCount ? '（' + dshMarketUpdateCount + '）' : '' }}</button>
              <button class="iso-axis-btn" :class="{ 'iso-axis-on': dshMarketOnlyCompat }" :disabled="!dshMarketCompatCount"
                :title="dshMarketCompatCount ? '只看已确证与当前 DSH 兼容的' : '还没有已确证兼容的插件（当前页查完才计数）'"
                @click="dshMarketToggleOnlyCompat()">只看 DSH 兼容{{ dshMarketCompatCount ? '（' + dshMarketCompatCount + '）' : '' }}</button>
            </div>
            <div class="iso-axis">
              <span class="iso-axis-label">排序</span>
              <!-- 排序轴单选，但**再点当前轴会反向**，故不是单选按钮语义，而是「点当前项 = 切方向」的三态按钮 -->
              <button class="iso-axis-btn" :class="{ 'iso-axis-on': dshMarketSort === 'downloads' }" :title="dshMarketSortTip('下载量')" @click="dshMarketPickSort('downloads')">下载量</button>
              <button class="iso-axis-btn" :class="{ 'iso-axis-on': dshMarketSort === 'stars' }" :title="dshMarketSortTip('星标')" @click="dshMarketPickSort('stars')">星标</button>
              <button class="iso-axis-btn" :class="{ 'iso-axis-on': dshMarketSort === 'added' }" :title="dshMarketSortTip('最新收录')" @click="dshMarketPickSort('added')">最新收录</button>
              <button class="iso-axis-btn" :class="{ 'iso-axis-on': dshMarketSort === 'name' }" :title="dshMarketSortTip('名称')" @click="dshMarketPickSort('name')">名称</button>
              <!-- 方向只读出来、不给独立开关 —— 否则会出现「降序」但一个轴都没选中的空档状态 -->
              <span class="iso-axis-label">方向：{{ dshMarketSortDesc ? '降序' : '升序' }}</span>
            </div>
            <p v-if="!dshMarketStatus" class="hint">还没读到本地已装状态，「已装 / 未装」暂不过滤（读不到就不冒充未安装）。</p>
          </div>
        </div>

        <!-- 空态：说清「筛掉的原因」并带上全量条数 —— 只说「没有符合条件」会让人怀疑是目录没加载好 -->
        <p v-if="!dshMarketList.length" class="hint">没有符合条件的插件（目录共 {{ dshMarket.count || dshMarket.plugins?.length || 0 }} 条）。换个关键词，或将「分类 / 范围」放宽到「全部」。</p>

        <template v-else>
          <!-- ── 回源查「官方最新版」（顶部按钮，查**当前分页**）──
               ⚠️ 为什么要有它：本卡所有版本号都出自**每日快照**的目录，「已是最新」本身可能已过期
                  （实测目录停 9/24 记 1.61.0，registry 已是 1.65.1），要确证只能回源问一次。
               ⚠️ 为什么是按钮：一页 80 条，自动查等于一开卡片打 80 个请求，与「默认零网络」矛盾。 -->
          <div class="mkt-latest-bar">
            <!-- ⚠️ 与卡片顶部「刷新目录 / 强制重抓 / 刷新已装状态」同一套 secondary 档，不用 link-btn：
                 早先用 link-btn 想「不抢主按钮」，但与辅助按钮并排时高宽内边距都对不上，用户实测反馈
                 「样式和别的进行统一」；层级语义交给位置（单独一行、在列表上方）与文案 -->
            <button class="secondary utils-btn utils-secondary" :disabled="dshMarketLatestBusy || !dshMarketLatestTargets.length"
              :title="dshMarketLatestTargets.length
                ? '回源 npm registry 查当前页 ' + dshMarketLatestTargets.length + ' 个插件（会联网，几十个请求）'
                : '当前页没有可查的条目（只有 npm 来源的插件能回源查版本）'"
              @click="dshMarketCheckLatestPage">{{ dshMarketLatestBusy ? '查询中…' : '查官方最新版' }}</button>
            <!-- ⚠️ 把「查的是谁」写死：用户实测问过「查的是已装插件的还是列表显示的」——查的是**当前分页条目** -->
            <span class="mkt-latest-scope">本页 {{ dshMarketLatestTargets.length }} 个可查（仅 npm 来源）· 会联网</span>
            <span v-if="dshMarketLatestSummary()" class="mkt-latest-sum">{{ dshMarketLatestSummary() }}</span>
          </div>
          <!-- 只列「官方版本比基准版本新」的（1.65.1 查出来才有意义）。
               ⚠️ 基准是**实装版本优先**（dshMarketBaseVer）：显示「已装 vX → 官方 vY」，不拿目录版本当基准
                  （实测实装 1.62.0 / 目录 1.61.0，用目录会让人以为要从 1.61 升）。
               ⚠️ 「装这一版」只给 npm 来源（dshMarketExactable）：卡片原有「更新」按目录 spec 重装，会被
                  pnpm-lock 锁回旧版；非 npm 来源给了按钮也必然失败，故只报版本差异。 -->
          <div v-if="dshMarketLatestStales.length" class="mkt-latest-list">
            <div v-for="p in dshMarketLatestStales" :key="'stale-' + p.spec" class="mkt-latest-row">
              <span class="mkt-latest-name" :title="p.spec">{{ p.name }}</span>
              <span class="mkt-latest-ver" :title="dshMarketLatestTip(p)">已装 v{{ dshMarketBaseVer(p) || '?' }} → 官方 <b>{{ dshMarketLatestText(p) }}</b></span>
              <span class="mkt-spacer"></span>
              <button v-if="dshMarketExactable(p)" class="secondary utils-btn utils-secondary" :disabled="dshMarketBusy"
                :title="'按 ' + (p.npm || p.spec) + '@' + dshMarketLatestOf(p)?.version + ' 精确安装（会改写 pnpm-lock，与「更新」按钮不同）'"
                @click="dshMarketPreviewInstallExact(p)">装这一版</button>
              <span v-else class="mkt-latest-note" title="该条目不是纯 npm 来源（spec 里带子路径等），无法按 `包名@版本` 精确安装">非 npm 来源，请用「更新」</span>
            </div>
          </div>
          <!-- 外面这层只负责给滚动条留槽位（见 .mkt-scroll）：滚动发生在里面的 .mkt-list，
               槽位留在外面，条目就不会被滚动条压住 -->
          <div class="mkt-scroll">
          <div class="mkt-list">
            <div v-for="p in dshMarketPageList" :key="p.spec + '|' + p.name" class="mkt-item">
              <div class="mkt-head">
                <span class="mkt-name" :title="p.owner ? '作者：' + p.owner : ''">{{ p.name }}</span>
                <span v-if="dshMarketHitAt(p)" class="patch-tag">已装</span>
                <!-- 「可更新」只在**确定**有新版时出（state==='update'）；目录没给版本的条目是 'unknown'，不能标 -->
                <span v-if="dshMarketHasUpdate(p)" class="patch-tag tag-update" :title="dshMarketUpdateTip(p)">可更新</span>
                <!-- 纯依赖（不是 dsh 插件）标出来，回答「明明落后为什么没有『可更新』」—— 市场更新通道装不了它 -->
                <span v-if="dshMarketPlainDep(p)" class="patch-tag" :title="dshMarketPlainDepTip(p)">普通依赖·不可更新</span>
                <span v-if="dshMarketHitAt(p)?.disabled" class="patch-state state-off">已禁用</span>
                <span v-else-if="dshMarketHitAt(p)?.inDeps && !dshMarketHitAt(p)?.inPatch" class="patch-state state-unknown">包在磁盘，未写 patch</span>
                <!-- ⚠️ 「需构建」（有按钮：装一次、按引导加 allowBuilds 再装一次）与「不认识」（连按钮都不给）必须分开 -->
                <span v-if="p.needsBuild" class="patch-tag" title="该来源靠 prepare 在安装时构建，pnpm 默认拦截">需构建</span>
                <span v-if="!p.specKind" class="patch-tag">目录未给可识别的安装方式</span>
                <!-- DSH 宿主兼容性：**只显示查过的结论**，没查过只给「检查兼容」按钮，不预置颜色 -->
                <span v-if="dshMarketCompatOf(p)" class="patch-tag"
                  :class="dshMarketCompatClass(dshMarketCompatOf(p)!)"
                  :title="dshMarketCompatTip(dshMarketCompatOf(p)!)">{{ dshMarketCompatTagText(dshMarketCompatOf(p)!) }}</span>
                <span class="mkt-pin">{{ dshMarketPinText(p) }}</span>
              </div>
              <p v-if="p.descZh || p.descEn" class="mkt-desc">{{ p.descZh || p.descEn }}</p>
              <div class="mkt-foot">
                <span class="mkt-cat">{{ dshMarketCategoryText(p.category) }}</span>
                <span class="mkt-npm">{{ p.spec || p.npm || '（目录没给安装方式）' }}</span>
                <!-- 已装版本 → 目录版本：只在比得出来时出（目录没版本的 latest 为空，写「? → ?」是噪音）。
                     ⚠️ 左侧是 node_modules 里的**实装版本**（裸 0.5.11），不是声明范围 —— 旧口径渲染出 `v^0.5.11` 这种
                     不成文的写法；读不到实装版本才退回范围原文、此时不带 v。
                     ⚠️ v-if 判的是**渲染结果**：dshMarketVersionText 在两者相等时返回空串，只判 latest 会留一个空 .mkt-ver。
                     ⚠️ 有官方 registry 结论时改说官方那条（比目录新、更接近用户想装的），否则一行两个「→」看不出信谁。 -->
                <span v-if="dshMarketOfficialText(p)" class="mkt-ver mkt-ver-official" :title="'官方 npm 上已有更新版本：' + dshMarketOfficialText(p)">{{ dshMarketOfficialText(p) }}</span>
                <span v-else-if="dshMarketVersionText(p)" class="mkt-ver" :title="dshMarketUpdateTip(p)">{{ dshMarketVersionText(p) }}</span>
                <span class="mkt-spacer"></span>
                <!-- 「检查兼容」：只有能剥出裸 npm 包名的条目才给（其余在 npm 上没有 manifest）；查过一次就收起按钮 -->
                <button v-if="dshMarketCompatable(p) && !dshMarketCompatOf(p)" class="link-btn utils-btn utils-secondary"
                  :disabled="dshMarketCompatChecking(p)" title="从 npm 拉 manifest，检查其声明的 DSH 版本范围是否包含当前 DSH"
                  @click="dshMarketCheckCompat(p)">{{ dshMarketCompatChecking(p) ? '检查中…' : '检查兼容' }}</button>
                <!-- 停用 / 启用：蓝色次操作（可逆，包还在磁盘） -->
                <button v-if="dshMarketHitAt(p)?.inDeps || dshMarketHitAt(p)?.inPatch" class="secondary patch-btn utils-btn utils-secondary"
                  :disabled="dshMarketBusy" @click="dshMarketPreviewUninstall(p, false)">{{ dshMarketHitAt(p)?.disabled ? '启用（留包）' : '停用（留包）' }}</button>
                <!-- 卸载（真删包）走 utils-danger 危险档：与「彻底删除」「快照删除」同一视觉语言，不可逆只有一种颜色 -->
                <button v-if="dshMarketHitAt(p)?.inDeps || dshMarketHitAt(p)?.inPatch" class="patch-btn utils-btn utils-danger"
                  :disabled="dshMarketBusy" @click="dshMarketPreviewUninstall(p, true)">卸载</button>
                <button v-if="p.specKind && !dshMarketHitAt(p)?.inDeps && !dshMarketHitAt(p)?.inPatch" class="secondary patch-btn utils-btn utils-secondary"
                  :disabled="dshMarketBusy" @click="dshMarketPreviewInstall(p)">{{ dshMarketPending === p.spec ? '处理中…' : (p.needsBuild ? '安装（需构建）' : '安装') }}</button>
                <a v-if="p.page || p.url" class="link-btn utils-btn utils-secondary" href="#" @click.prevent="openDoc(p.page || p.url)">主页</a>
                <!-- 目录没给主页时用安装 spec 反推出的仓库地址兜底（指向同一仓库时不再重复） -->
                <a v-else-if="p.sourceWeb" class="link-btn utils-btn utils-secondary" href="#" :title="p.sourceWeb" @click.prevent="openDoc(p.sourceWeb)">源码</a>
              </div>
            </div>
          </div>
          </div>

          <!-- 页码分页放在滚动区**外面** —— 放进列表末尾会被长列表推走，翻页要滚到底 -->
          <div v-if="dshMarketPageCount > 1" class="mkt-pager">
            <button class="mkt-page-btn utils-btn utils-secondary" :disabled="dshMarketPageNo <= 1" @click="dshMarketPageTo(dshMarketPageNo - 1)">上一页</button>
            <!-- 省略号是不可点的占位（'...'），与页码共用一个按钮样式表 -->
            <template v-for="(it, idx) in dshMarketPageItems" :key="it + '-' + idx">
              <span v-if="it === '...'" class="mkt-page-gap">…</span>
              <button v-else class="mkt-page-btn utils-btn" :class="it === dshMarketPageNo ? 'mkt-page-on' : 'utils-secondary'" @click="dshMarketPageTo(it)">{{ it }}</button>
            </template>
            <button class="mkt-page-btn utils-btn utils-secondary" :disabled="dshMarketPageNo >= dshMarketPageCount" @click="dshMarketPageTo(dshMarketPageNo + 1)">下一页</button>
          </div>

          <!-- 计数 + 当前页 + **当前排序轴与方向**：筛选区收起后只剩列表，顺序看着像随机的 -->
          <p class="hint mkt-rest">共 {{ dshMarketList.length }} 条符合条件，第 {{ dshMarketPageNo }} / {{ dshMarketPageCount }} 页（每页 {{ DSH_MARKET_PAGE }} 条）。排序：{{ dshMarketSortLabel }} {{ dshMarketSortDesc ? '降序' : '升序' }}。</p>
        </template>

        <!-- 待确认的安装/卸载计划：与「插件开关」卡同一套手势 —— 先摆出来再写。
             ⚠️ 这是一张「有名字、有版本、有后果、有动作」的单据，不是提示语（2026-09-25 改版）：原先两行 hint
                把包名 + 整句 message 塞进 <code>，用户反馈看不清。现在包名/版本成块、后果成列表、按钮贴底。 -->
        <template v-if="dshMarketPlan">
          <div class="mkt-plan" :class="{ err: dshMarketPlan.action === 'remove' }">
            <p class="mkt-plan-head">
              <span class="mkt-plan-badge">{{ dshMarketPlan.action === 'install' ? '安装' : dshMarketPlan.action === 'remove' ? '彻底删除' : '禁用' }}</span>
              <strong class="mkt-plan-name">{{ dshMarketPlan.npm }}</strong>
            </p>
            <p class="mkt-plan-sub">
              {{ dshMarketPlan.name || '（未提供显示名）' }}
              <!-- exact：把「从哪一版到哪一版」摆在最显眼处 —— 点「装这一版」最关心这一条 -->
              <template v-if="dshMarketPlan.exact && dshMarketPlan.targetVersion">
                · 精确到 <b>v{{ dshMarketPlan.targetVersion }}</b>
                <span class="mkt-plan-arrow" aria-hidden="true">·</span>
                <span class="mkt-plan-note">不改别的包</span>
              </template>
              <!-- ⚠️ 非 exact 的安装 / 更新**必须把「要改成哪一版」写成具体数字**（2026-09-25 用户反馈「能不能更明确点」）：
                   下面只说「改写版本范围」，拿不到版本就不提、不写「v?」。安装只在「同包已装」时才说「改为」。 -->
              <template v-else-if="dshMarketPlan.version && (dshMarketPlan.action === 'install' || dshMarketPlan.action === 'update')">
                · <span class="mkt-plan-note">{{ dshMarketPlan.action === 'update' ? '版本将改为' : '将写入版本' }}</span>
                <b>v{{ dshMarketPlan.version }}</b>
              </template>
              <span v-else class="mkt-plan-note">· 按目录提供的版本重装</span>
            </p>
            <!-- ⚠️ 宿主不兼容警示条：**唯一**能让用户看见「它要求 DSH x、我宿主是 y」的地方 —— 宿主 error 文案在
                 flash 里会被下次操作刷掉，这张单据会一直摆到用户点头或取消。强装前 / 强装后必须分开写。 -->
            <div v-if="dshMarketPlan.hostIncompatible" class="mkt-plan-warn">
              <p class="mkt-plan-warn-head">
                <span aria-hidden="true">⚠️</span>
                {{ dshMarketPlan.hostForced ? '你正在强行安装一个宿主不兼容的插件' : '这个插件与当前 DSH 不兼容' }}
              </p>
              <p v-if="dshMarketPlan.hostIncompatible && !dshMarketPlan.hostForced" class="mkt-plan-warn-body">它声明的 DSH 版本范围容不下当前宿主（要求见上方提示）。pnpm 安装不会报错，但 dsh 加载插件时才核这条声明 —— 失败通常只写进 dsh 日志、界面不显示，看起来像插件本身坏了。</p>
              <p v-else class="mkt-plan-warn-body">写入会照常完成。若之后加载失败或行为异常，<strong>先回滚快照</strong>；想真正用上它，需把 DSH 升到要求的版本再装。</p>
              <p class="mkt-plan-warn-body">动手前自动建快照，失败可回滚 —— 但「装上用不了」这件事，快照救不了。</p>
            </div>
            <!-- ⚠️ `white-space: pre-line` 保留宿主 message 的换行：尾部挂着 `⚠️ 该来源靠 prepare 脚本构建…` 独立一段 -->
            <p v-if="dshMarketPlan.message" class="mkt-plan-msg">{{ dshMarketPlan.message }}</p>
            <!-- 「会改什么」：⚠️ 每条都按动作分支，不能一股脑列全 —— 把「包留磁盘」写给安装看就是误导，单据的价值全在说准 -->
            <ul class="mkt-plan-effects">
              <template v-if="dshMarketPlan.action === 'install'">
                <li>改写 profile <code>{{ dshPatchProfile }}</code> 的 <code>package.json</code>：<code>{{ dshMarketPlan.npmName || dshMarketPlan.npm }}</code> 的版本范围<template v-if="dshMarketPlan.depVersion">（现在 <code>{{ dshMarketPlan.depVersion }}</code>）</template><template v-if="dshMarketPlan.version">，指明要 <b>v{{ dshMarketPlan.version }}</b></template></li>
                <li>连带更新 <code>pnpm-lock.yaml</code>（旧版本被替换）</li>
                <li v-if="dshMarketPlan.needsBuild">该来源靠 <code>prepare</code> 构建，pnpm 默认会拦一次</li>
                <li>动手前自动建快照，失败可回滚</li>
              </template>
              <template v-else-if="dshMarketPlan.action === 'update'">
                <!-- update 原先落进下面的 else 分支，被写成「只往 patch 里写 disabled: true」（那讲的是禁用），是真实错误 -->
                <li>改写 profile <code>{{ dshPatchProfile }}</code> 的 <code>package.json</code> 里的版本范围<template v-if="dshMarketPlan.npmName">（<code>{{ dshMarketPlan.npmName }}</code>）</template><template v-if="dshMarketPlan.depVersion">：现在 <code>{{ dshMarketPlan.depVersion }}</code></template><template v-if="dshMarketPlan.version">，重装后指的是 <b>v{{ dshMarketPlan.version }}</b></template></li>
                <li>连带更新 <code>pnpm-lock.yaml</code>（「更新」与「装这一版」都会改写 lock）</li>
                <li>动手前自动建快照，失败可回滚</li>
              </template>
              <template v-else-if="dshMarketPlan.action === 'remove'">
                <li>从 profile <code>{{ dshPatchProfile }}</code> 的 <code>package.json</code> 里删掉这个依赖</li>
                <li>连带从 <code>pnpm-lock.yaml</code> 与磁盘上移除包本体</li>
                <li>动手前自动建快照，失败可回滚</li>
              </template>
              <template v-else>
                <li>只往 patch 里写一条 <code>disabled: true</code></li>
                <li>包与依赖原样留在磁盘上，不碰 <code>package.json</code> / <code>pnpm-lock.yaml</code></li>
                <li>动手前自动建快照，失败可回滚</li>
              </template>
            </ul>
            <!-- 进度区：npm 要跑完才返回，github/tarball 还要 clone + 构建，可能几分钟。给出「在做什么 + 已等多久 +
                 命令 + 实时输出」，让等待可见（此前只有静止的「写入中…」）。
                 ⚠️ 命令与输出**始终占位**（没有就打说明），不整块 v-if 掉：用户反馈「不知道执行了什么」，
                    元素时有时无会让人怀疑是不是没在跑。 -->
            <div v-if="dshMarketTicking" class="mkt-progress">
              <p class="mkt-progress-head">
                <span class="mkt-spin" aria-hidden="true"></span>
                正在{{ dshMarketActionLabel() }}…已等 {{ dshMarketElapsedText() }}
              </p>
              <p class="hint mkt-progress-phase">{{ dshMarketPhaseText() }}</p>
              <p class="mkt-progress-cmd">
                <span class="mkt-progress-k">执行的命令</span>
                <code v-if="dshMarketLastCmd">{{ dshMarketLastCmd }}</code>
                <span v-else class="hint">尚未产生：宿主还没到起 pnpm 那一步（见下方「实时输出」）</span>
              </p>
              <p class="mkt-progress-k">实时输出</p>
              <pre v-if="dshMarketLogTail" ref="dshMarketLogEl" class="mkt-progress-log">{{ dshMarketLogTail }}</pre>
              <pre v-else class="mkt-progress-log mkt-progress-log-empty">（暂无输出。带构建的来源需先 clone 再 prepare，首次较慢）</pre>
              <p class="hint">完整日志见上方「运行详情」→「查看 dsh 日志」（此处只显示最后 {{ DSH_MARKET_TAIL_LINES }} 行）。关页不会中断 pnpm（由宿主托管），但会看不到结果。</p>
            </div>
            <div class="btn-row mkt-plan-actions">
              <!-- ⚠️ 宿主不兼容时确认键原样保留（用户可能就想强装），只在它**前面**加一个说清后果的入口；
                   不把确认键改成「强制安装」—— 那样点下去像普通安装。强装态下这个按钮消失（再点只是重跑 dryRun）。 -->
              <button v-if="dshMarketPlan.hostIncompatible && !dshMarketPlan.hostForced" class="secondary utils-btn utils-secondary" :disabled="dshMarketBusy" @click="dshMarketForcePlan()">仍要强制{{ dshMarketPlan.action === 'update' ? '更新' : '安装' }}…</button>
              <!-- ⚠️ 确认用 primary 而不是 danger（2026-09-25 改）：装插件是**常规操作**，整张卡标红会让人以为要删东西 -->
              <button class="utils-btn utils-primary" :disabled="dshMarketBusy" @click="dshMarketConfirm()">{{ dshMarketBusy ? `正在${dshMarketActionLabel()}…` : (dshMarketPlan.action === 'install' ? '确认安装（先建快照）' : '确认执行（先建快照）') }}</button>
              <button class="secondary utils-btn utils-secondary" :disabled="dshMarketBusy" @click="dshMarketPlanCancel()">取消</button>
            </div>
          </div>
        </template>

        <div class="fold">
          <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="dshMarketFolds.help" @click="dshMarketToggleFold('help')">{{ dshMarketFolds.help ? '收起说明' : '说明' }}</button>
          <div v-if="dshMarketFolds.help" class="guide">
            <p class="guide-use"><strong>目录从哪来：</strong>默认走 npm 镜像（<code>registry.npmmirror.com</code> 的 <code>dsh-plugin-catalog</code>，与官方同源，仅 1.09MB）。勾「官方源」会让 <code>awesome-dsh-plugin.com/plugins.json</code>（4.37MB）参赛。多源<strong>并发竞速、先到先用</strong>；全挂则用本地副本并标「可能已过期」。自定义 URL 优先于镜像。</p>
            <p class="guide-use"><strong>为什么默认不联网：</strong>本 Tab 其余卡展开时只读本地，联网动作都要你点按钮（dsh 的安装 / 查版本 / 版本说明）。这张卡则是展开后点「进入市场」→「加载目录」才抓取；来源单选只改偏好。</p>
            <p class="guide-use"><strong>安装用什么 spec：</strong>用目录条目的 <code>install</code> 字段（目录作者原话）剥出 spec 安装，<strong>不按 <code>npm</code> 字段拼</strong>：4183 条里 2033 条（48.6%）<code>npm</code> 为 null，实为 <code>github:owner/repo</code> 或远端 <code>.tgz</code>，只认 npm 名等于判死近一半。三种形态：裸包名、<code>github:owner/repo</code>、<code>https://…/x.tgz</code>；认不出时<strong>不给安装按钮</strong>。</p>
            <p class="guide-use"><strong>「需构建」是什么：</strong>github / tarball 来源靠 <code>prepare</code> 在安装时构建，pnpm 默认拦截（防止不明来源的包执行代码）。报错给出带 commit hash 的 key，需写进 profile 的 <code>pnpm-workspace.yaml</code> → <code>allowBuilds</code>。<strong>装前拿不到 key</strong>，注定先失败一次；<strong>不会替你放行</strong>，那等于废掉该机制。</p>
            <p class="guide-use"><strong>停用 vs 卸载：</strong>「停用」只往 patch 写 <code>disabled: true</code>，包留磁盘，随时改回；「卸载 / 彻底删除」跑 <code>npm uninstall</code>。<strong>只删你点的这个包名</strong>，不做依赖反查，以免连带删掉共用依赖。</p>
            <p class="guide-use"><strong>停用为什么用短名：</strong>patch 条目 id 常是去掉 <code>@scope/</code> 的短名，目录给的是完整包名。用完整名追加等于新加一条指向不存在插件的条目，dsh <strong>不报错</strong>，只静默失效。故先用完整名对，对不上再用短名兜。</p>
            <p class="guide-use"><strong>缓存两层：</strong>内存 60 秒（挡反复刷新）+ 本地存储做离线兜底。「强制重抓」绕开内存缓存重新请求；改来源后也会自动重抓。</p>
          </div>
        </div>
      </template>

      </template>
      </template>
    </section>
</template>
