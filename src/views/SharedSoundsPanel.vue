<script lang="ts" setup>
// ============================================================================
// 「可下载音效」段（共享音效库）：从「音效」卡里拆出的下段整块。
//
// 为什么单独成组件：这段自带一整套独立状态（已下载·未下载分组 / 关键词与三档筛选 /
// 行展开 / 试听中 / 忙态 / 段级折叠），与上位「我的音效」六槽位只共享三样东西 ——
// 共享库清单本身、消息槽 soundFlash、删除二次确认 —— 其余全不相干。整段搬走把体积从
// AssetsView 挪出来，界面结构不变：它渲染在音效卡内部，不是独立卡片，
// 所以根节点不是 <section class="card">、也没有 data-search 锚点。
//
// 划分口径：
//   - 清单仍由父级持有（refreshSharedSounds 是 defineExpose 出去给 App.vue 调的），
//     本组件只读 props.list，下载 / 删除后 emit('refresh') 让父级重拉；
//     父级另有两个消费方要这份清单：assetTotalBytes（占用统计）与 unusedSoundRoles（闲置判定）；
//   - 下载进度快照（父级轮询、形象卡下载也用它）继续留在父级，这里只做展示；
//   - 二次确认（needDeleteConfirm）全组共用同一时刻只能有一个确认键，留在父级，这里经 props 调用；
//   - 「下载剩余 N 段」按钮在**卡头**（父级渲染），所以清单与批量下载动作走 defineExpose，
//     由父级点卡头按钮时调用。
// ============================================================================
import { computed, ref, watch } from 'vue'
import SoundRow from '../components/SoundRow.vue'
import DownloadBox from '../components/DownloadBox.vue'
import type {
  DownloadProgress, SharedSoundItem, SharedSoundList, SoundRole, WhaleServices,
} from '../types/services'
import type { Flash } from '../composables/useFlash'
// 六槽位常量与「资源」卡共用一份（P2 第六十四批归口），别再在本文件里补第二份副本
import {
  SOUND_ROLES, SOUND_ROLE_LABEL, ALERT_SOUND_ROLES, ALERT_SOUND_WHEN, isAlertRole,
} from '../composables/useSoundRoleConsts'
import { failText, fmtBytes } from '../utils/format'

const props = withDefaults(defineProps<{
  list: SharedSoundList | null
  services: Partial<WhaleServices>
  // 消息槽：与上位槽位操作共用同一份（父级持有），本段只写它
  flash: Flash
  // 二次确认：返回 true = 已进入确认态、本次不执行；返回 false = 用户已二次点下。
  // 返回值额外带上 peeking（当前处于确认态的 key），行内按钮据此切「删 / 确认删」文案
  needDeleteConfirm: { (key: string): boolean; peeking: string | null }
  // 统一收尾：写 roles → 宿主落盘 → 重拉清单 → 挂「按压 / 释放」时顺手把音色切成自定义
  applyRoles: (it: SharedSoundItem, roles: SoundRole[], okMsg: string) => Promise<void>
  // 试听：读共享段数据 → 交给父级同一条音频通道播放（与槽位试听互斥）
  // 单项读数据这步在本段做不了（要 services），故整条走父级注入
  playShared: (file: string, done: () => void) => void
  // 停止试听：与槽位试听共用父级同一条音频通道（父级停它时也会通过 done 回调复位本段状态）
  stopPreview: () => void
  // 段级折叠（卡级折叠之下的第二层）：开关与状态都归父级 —— 卡头「下载剩余 N 段」触发下载前
  // 要替用户把本段展开（进度 / 消息都在段内，收起时点了看不见反馈）
  open?: boolean
  // 清单一条都没拉到（宿主没回清单）：段内不出标题，父级改为在卡里提示「展开本卡会自动重拉」
  emptyHint?: string
  // 下载进度快照（父级轮询，形象卡 / 音效卡共用）
  progress?: DownloadProgress | null
  percent?: number | null
  amount?: string
  // 自定义下载源：形象与音效共用同一个前缀配置，两处读写同一个字段。
  // 开关为真 ≡ 前缀非空（宿主按「前缀 + 相对路径」拼地址，空前缀等于没开）
  srcPrefix?: string
  srcPrefixMax?: number
  // 下载会访问的第三方域名（父级从宿主 downloadHosts() 取，按候选链顺序）：
  // 事前告知用户「连了谁」，避免下载开始后才发现有自己不接受的域名
  dlHosts?: string[]
}>(), {
  open: false,
  emptyHint: '',
  progress: null,
  percent: null,
  amount: '',
  srcPrefix: '',
  srcPrefixMax: 200,
  dlHosts: () => [],
})

const emit = defineEmits<{
  (e: 'patch', patch: Record<string, unknown>): void
  (e: 'toggle'): void
  // 宿主侧改了共享库 → 父级重拉清单（refreshSharedSounds），本组件只 watch 结果
  (e: 'refresh'): void
  // 池段勾了哪些实播槽位：父级拿去算闲置与占用
  (e: 'meta', meta: Record<string, string[]>): void
  // 单个槽位（六槽位）内容变了：父级据此让宿主重推挂件
  (e: 'refresh-sounds'): void
  // 下载开始：父级要启动进度轮询（dlTickStart）
  (e: 'dl-start'): void
  // 取消当前下载（进度盒里的按钮）
  (e: 'cancel-download'): void
}>()

// 开关态由前缀派生：宿主按「前缀 + 相对路径」拼地址，空前缀等于没开，所以不另立一个布尔 prop
const srcOn = computed(() => !!props.srcPrefix)

// 用户自填前缀的 host（1.18.0 审核建议整改第 2 条）：前缀会被直接拼在真源前发请求，
// 等于「素材下载请求会发给这个第三方地址」。这里把 host 单独提出来写进界面，
// 让用户在**填之前**就看见请求会落到哪个主机，而不是只能看到一个完整 URL。
// 解析失败（还没填完 / 不是合法 URL）回空串，界面退回通用提示
const srcHost = computed(() => {
  const s = String(props.srcPrefix || '').trim()
  if (!s) return ''
  try { return new URL(s).host } catch (err) { return '' }
})

// props 是 reactive 对象，取出的引用与父级同一份 —— 写它等于写父级持有的那份消息槽
const flash = props.flash

const busy = ref(false)
const items = computed<SharedSoundItem[]>(() => props.list?.items || [])
const installedItems = computed(() => items.value.filter((it) => it.installed))
const installedCount = computed(() => installedItems.value.length)
const pendingItems = computed(() => items.value.filter((it) => !it.installed))
const pendingOpen = ref(false)
// 45 段铺开时「已下载」那半截要滚很久才找得到某一段；这两个控件把它收窄：
// 关键词按文件名筛，筛选档在「全部 / 已参加播放 / 一段都没挂」之间切。
// 只作用于「已下载」组 —— 「未下载」组的用途是逐段补下载，筛它没有意义。
const query = ref('')
const filter = ref<'all' | 'pinned' | 'unpinned'>('all')
function filterSoundItems(list: SharedSoundItem[]): SharedSoundItem[] {
  const q = query.value.trim().toLowerCase()
  return list.filter((it) => {
    if (filter.value === 'pinned' && !it.roles.length) return false
    if (filter.value === 'unpinned' && it.roles.length) return false
    if (q && String(it.name || '').toLowerCase().indexOf(q) < 0) return false
    return true
  })
}
const installedShown = computed(() => filterSoundItems(installedItems.value))
const previewingId = ref<string | null>(null)
// 「哪一行展开了槽位 chip」（空串 = 都没展开）。6 个 chip 常驻会制造 45 行的噪音，
// 收进行内展开后同一时刻只开一行，扫列表时整列文件名 + 试听 / 删对得齐。
const rowOpen = ref('')

// 清单刷新后把勾选态回传父级（闲置判定用）。清单由父级持有，本段每次收到新清单就上报一次：
// 段内下载 / 删除后 emit('refresh') → 父级重拉 → 清单变化 → 这里上报，
// 与父级自己重拉时也走同一条路（父级在 refreshSharedSounds 里另有一份同口径的派生，重复无害）。
function reportMeta() {
  const meta: Record<string, string[]> = {}
  for (const k of SOUND_ROLES) meta[k] = []
  for (const it of items.value) {
    for (const k of it.roles || []) if (meta[k]) meta[k].push(it.file)
  }
  emit('meta', meta)
}
// 清单一变就上报：父级自己重拉（刷新素材 / 下载后）与段内 emit('refresh') 的路径都汇到这里，
// 走到时立即同步一次，之后父级再更新清单还会再进一次
watch(() => props.list, reportMeta, { immediate: true, deep: true })

// 一键下载：把共享库里还没下来的逐段补回来（与形象卡头的「下载剩余 N 张」同构）。
// 逐个串行、每段成功后立刻重拉清单（进度条与「已下载」分组实时跟上）。
async function doDownloadAll() {
  if (busy.value) return
  flash.msg = ''
  flash.err = false
  busy.value = true
  emit('dl-start')
  try {
    const todo = items.value.filter((it) => !it.installed)
    const failed: string[] = []
    let done = 0
    for (const it of todo) {
      const r = await props.services.downloadSharedSound?.(it.id, props.srcPrefix || '')
      // 用户点了取消：立刻停掉整批，别接着下下一段（提示已下多少，不当失败报红）
      if (r && r.cancelled) {
        flash.msg = `已取消下载（本次已下载 ${done} 段）`
        flash.err = false
        return
      }
      if (!r || !r.ok) failed.push(it.name + '：' + ((r && r.error) || '下载失败'))
      else done++
      emit('refresh')
      emit('refresh-sounds')
    }
    const okCount = todo.length - failed.length
    if (failed.length) {
      flash.msg = `已下载 ${okCount} 段，${failed.length} 段失败 —— ${failText(failed)}`
      flash.err = true
      return
    }
    flash.msg = todo.length ? `已下载 ${todo.length} 段音效（存进「共享音效库」，可到上面槽位选用）` : '共享音效已是最新，无需重复下载'
    flash.err = false
  } finally {
    busy.value = false
  }
}
async function doDownloadOne(it: SharedSoundItem) {
  if (busy.value || it.installed) return
  flash.msg = ''
  flash.err = false
  busy.value = true
  emit('dl-start')
  try {
    const r = await props.services.downloadSharedSound?.(it.id, props.srcPrefix || '')
    emit('refresh-sounds')
    emit('refresh')
    if (r && r.cancelled) {
      flash.msg = '已取消下载'
      flash.err = false
      return
    }
    if (!r || !r.ok) {
      flash.msg = (r && r.error) || '下载失败，请稍后重试'
      flash.err = true
      return
    }
    flash.msg = `已下载「${r.name || it.name}」`
    flash.err = false
  } finally {
    busy.value = false
  }
}
function doRemove(it: SharedSoundItem) {
  if (props.needDeleteConfirm('shared:' + it.id)) return
  flash.msg = ''
  flash.err = false
  const r = props.services.removeSharedSound?.(it.file || '')
  if (!r || !r.ok) {
    flash.msg = (r && r.error) || '删除失败'
    flash.err = true
    return
  }
  emit('refresh')
  emit('refresh-sounds')
  if (previewingId.value === it.id) props.stopPreview()
  flash.msg = `已删除「${it.name}」`
    + (it.roles.length ? `（它原本参加的${it.roles.map((x) => SOUND_ROLE_LABEL[x] || x).join(' / ')}也一并退出播放）` : '')
}
// 切换「这段共享音效参加某个槽位的播放」（勾选 / 取消勾选）。
// 一眼看上去像纯前端 toggle，但每次都要落盘并让宿主重推给挂件，故交给父级的统一收尾（applySharedRoles）。
async function toggleRole(it: SharedSoundItem, role: SoundRole, on: boolean) {
  const next = on ? it.roles.concat(role) : it.roles.filter((x) => x !== role)
  await props.applyRoles(it, next, on
    ? `「${it.name}」已参加${SOUND_ROLE_LABEL[role] || role}的播放`
    : `「${it.name}」已退出${SOUND_ROLE_LABEL[role] || role}的播放`)
}
function doPreview(it: SharedSoundItem) {
  flash.msg = ''
  flash.err = false
  if (previewingId.value === it.id) { props.stopPreview(); return }
  previewingId.value = it.id
  props.playShared(it.file, () => { previewingId.value = null })
}
defineExpose({ doDownloadAll, refreshMeta: reportMeta })
</script>

<template>
  <template v-if="items.length">
    <button class="group-title dl-title" type="button"
            :title="open ? '收起下载区' : '展开下载区，看共享音效库还有哪些段可下'"
            :aria-expanded="open"
            @click="emit('toggle')">
      <span class="dl-caret">{{ open ? '▾' : '▸' }}</span>
      可下载音效 <em>（上游分享、不随插件分发；已下载 {{ installedCount }} / {{ items.length }}，点行可勾选启用槽位）</em>
      <span class="dl-action">{{ open ? '收起' : '展开' }}</span>
    </button>
    <div v-if="open" class="dl-body">
      <DownloadBox v-if="progress && progress.pack === 'shared-sounds'"
                   :progress="progress" :percent="percent" :amount="amount"
                   @cancel="emit('cancel-download')" />
      <!-- 列表按「是否已下载」分两组：两组的控件不同（未下载行没有试听 / 槽位勾选 / 删），
           分组后同组内控件结构一致，列能对齐。未下载组默认收进 .fold 里，
           免得 45 行未下载项把「已下载」这半截推到屏外。 -->
      <div class="shs-list">
        <template v-if="installedItems.length">
          <p class="skin-sub-title">已下载 <em>（{{ installedItems.length }} 段，点行可勾选槽位、试听或删除）</em></p>
          <!-- 45 行铺开时找一段要滚很久；搜索 + 三档筛选把「已下载」这半截收窄。
               筛选只作用于本组（未下载组是逐段补下载用的，筛它没意义） -->
          <div class="shs-filter">
            <input type="text" spellcheck="false" autocomplete="off"
                   placeholder="按音效名过滤…"
                   :value="query"
                   @input="query = ($event.target as HTMLInputElement).value" />
            <button class="role-chip utils-btn" type="button"
                    :class="filter === 'all' ? 'utils-primary' : 'utils-outline'"
                    @click="filter = 'all'">全部</button>
            <button class="role-chip utils-btn" type="button"
                    :class="filter === 'pinned' ? 'utils-primary' : 'utils-outline'"
                    @click="filter = 'pinned'">已参加播放</button>
            <button class="role-chip utils-btn" type="button"
                    :class="filter === 'unpinned' ? 'utils-primary' : 'utils-outline'"
                    @click="filter = 'unpinned'">一段都没挂</button>
          </div>
          <!-- 已下载段列表：限高内滚。45 段铺开会让整张卡长到几十屏 —— 卡高度收敛成固定值（约 6 行），
               剩余内容交给内部滚动条。搜索 / 筛选行留在滚动区外，过滤时不用先滚回顶部 -->
          <div class="shs-scroll">
            <!-- 每行分两段：主线（文件名 + 体积 + 试听 / 删，同排右端对齐）+ 展开后的槽位 chip。
                 6 个 chip 此前常驻在 45 行里 = 270 个 chip 的视觉噪音；现在只在展开的那一行出现，
                 点行头「参加播放」即展开（与「我的音效」上段同源，功能零损失）。 -->
            <div class="shs-row" v-for="it in installedShown" :key="'shs-' + it.id">
              <div class="shs-main">
                <button class="shs-row-toggle utils-btn" type="button"
                        :title="rowOpen === it.id ? '收起槽位勾选' : '点开勾选这段参加哪些槽位的播放'"
                        @click="rowOpen = rowOpen === it.id ? '' : it.id">
                  <span class="shs-row-caret">{{ rowOpen === it.id ? '▾' : '▸' }}</span>
                  <span class="shs-row-roles">参加 {{ it.roles.length }} 个槽位</span>
                </button>
                <SoundRow :name="it.name" :size="fmtBytes(it.size)">
                  <span class="shs-ops-inline">
                    <button class="export-btn utils-btn utils-outline" type="button"
                            :class="{ 'preview-on': previewingId === it.id }"
                            @click="doPreview(it)">{{ previewingId === it.id ? '停止' : '试听' }}</button>
                    <button class="export-btn utils-btn" type="button"
                            :class="needDeleteConfirm.peeking === 'shared:' + it.id ? 'utils-danger' : 'utils-outline'"
                            :title="needDeleteConfirm.peeking === 'shared:' + it.id ? '再点一次确认删除（3 秒后自动取消）' : '从共享音效库删掉这一段；各槽位上挂的这段也一并失效'"
                            @click="doRemove(it)">{{ needDeleteConfirm.peeking === 'shared:' + it.id ? '确认删' : '删' }}</button>
                  </span>
                </SoundRow>
              </div>
              <!-- 展开后的槽位勾选：每个槽位一个小 chip，点一下加入 / 再点移出（即 setSharedRoles）。
                   按压 / 释放是「音色」的两段（要配合音色=自定义才响）；另外四类是独立提醒音，
                   两组间用 .shs-roles-gap 拉开一点 -->
              <div v-if="rowOpen === it.id" class="shs-ops">
                <template v-for="r in SOUND_ROLES" :key="r">
                  <span v-if="r === ALERT_SOUND_ROLES[0]" class="shs-roles-gap" />
                  <button class="role-chip utils-btn" type="button"
                          :class="it.roles.indexOf(r) >= 0 ? 'utils-primary' : 'utils-outline'"
                          :disabled="busy"
                          :title="isAlertRole(r) ? ALERT_SOUND_WHEN[r] : ''"
                          @click="toggleRole(it, r, it.roles.indexOf(r) < 0)">{{ SOUND_ROLE_LABEL[r] }}</button>
                </template>
              </div>
            </div>
          </div>
          <p v-if="!installedShown.length" class="hint">没有符合条件的已下载段。</p>
        </template>
        <p v-else class="hint">共享音效库暂时为空；卡头「下载剩余 N 段」可把音效拉回来。</p>

        <div class="fold" v-if="pendingItems.length">
          <button class="link-btn utils-btn utils-secondary fold-toggle" type="button"
                  :aria-expanded="pendingOpen" @click="pendingOpen = !pendingOpen">
            未下载 {{ pendingItems.length }} 段
          </button>
          <template v-if="pendingOpen">
            <div class="shs-row" v-for="it in pendingItems" :key="'shs-' + it.id">
              <div class="shs-main">
                <SoundRow :name="it.name" :size="fmtBytes(it.size)" />
              </div>
              <div class="shs-ops">
                <!-- 措辞带上「这一段」：卡头还有一个「下载剩余 N 段」（逐段串行下完），
                     两个按钮的量级差 40 倍，都写「下载」会让人以为点了就是整包 -->
                <button class="export-btn utils-btn utils-primary" type="button"
                        :disabled="busy" @click="doDownloadOne(it)">下载这一段</button>
              </div>
            </div>
          </template>
        </div>
      </div>
      <!-- 下载源：形象与音效共用同一个前缀配置（宿主那边各自回落内置），
           所以两处开关 / 输入框读写的是同一个字段，任一处改另一处立刻同步 -->
      <label class="field row check">
        <span class="label">使用自定义下载源
          <em>（默认关：只用内置加速源与 GitHub 官方源）</em></span>
        <input type="checkbox" :checked="srcOn"
               @change="emit('patch', { skinPackSrc: ($event.target as HTMLInputElement).checked ? 'https://ghfast.top/' : '' })" />
      </label>
      <!-- 事前告知会连哪些第三方域名：清单来自宿主 downloadHosts()（constants 候选链现推），
           不在页面手写副本；形象与音效共用同一套候选链，两处展示同一份 -->
      <p v-if="dlHosts.length" class="hint">
        下载会访问这些域名：<strong>{{ dlHosts.join('、') }}</strong>
        <template v-if="srcOn">；开启自定义源后，你填的地址会排在最前</template>。
        所有下载都会按官方 sha256 校验，内容与清单不符会被丢弃。
      </p>
      <label v-if="srcOn" class="field row">
        <span class="label">自定义下载源前缀 <em>（须以 / 结尾）</em></span>
        <input type="text" :maxlength="srcPrefixMax" spellcheck="false" autocomplete="off"
               placeholder="https://ghfast.top/"
               :value="srcPrefix"
               @change="emit('patch', { skinPackSrc: ($event.target as HTMLInputElement).value })" />
      </label>
      <!-- 审核要求「明确写出请求会发给该第三方地址」：填了就把主机名单独点名，
           且不依赖勾选态之外的条件 —— 只要前缀非空，这条提示就常驻 -->
      <p v-if="srcOn" class="hint warn-hint">
        音效的下载请求会<strong>优先发往你填的这个第三方地址<template v-if="srcHost">（{{ srcHost }}）</template></strong>，
        该地址会知道你下载了哪些素材。失败时才顺延内置加速源与 GitHub 官方源；请自行确认可信。
      </p>
      <p v-else class="hint warn-hint">
        开启并填写前缀后，素材下载请求会<strong>先发往该第三方地址</strong>，请自行确认可信；
        不开启时只使用内置加速源与 GitHub 官方源。
      </p>
    </div>
  </template>
  <p v-else-if="emptyHint" class="hint">{{ emptyHint }}</p>
</template>

<style scoped>
/* ===== 共享音效库的分组列表 =====
   「已下载」与「未下载」分开渲染（见模板注释：两类行控件数差 3 个，混排必然列对不齐）。
   每行是上下两段：.shs-main 主线（文件名 + 体积，文件名独占剩余宽度）、
   .shs-ops 副线（动作控件，与文件名左对齐，窄卡片里可换行）。
   这些规则随段从 AssetsView 整体迁来：scoped 规则带组件哈希，留在原文件对这里的 DOM 一律不生效。 */
.shs-list {
  margin-top: 4px;
}
/* 「已下载」组的搜索 + 筛选行：输入框吃掉剩余宽度，三档 chip 保持紧凑不换行时也能全露 */
.shs-filter {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 6px;
}
.shs-filter input[type='text'] {
  /* 与 .label 的 72px 起始宽度呼应，让输入框与上面的「参加播放：」列起点对齐 */
  flex: 1 1 140px;
  min-width: 0;
}
/* 已下载段的滚动容器：限高内滚，把卡的高度钉在「约 6 行 + 表头」。
   45 段时不再让整张卡往下长几十屏 —— 页面总长可预期，滚出这半截也不会把
   搜索 / 筛选行一起滚走（它们在滚动区外）。
   用 vh 取值：窗口拉高时多露几行，窄窗口也不会矮到看不见列表 */
.shs-scroll {
  max-height: 42vh;
  overflow-y: auto;
  /* 只留纵向：横向滚动条会让行末的「删」需要左右拖才点得到 */
  padding-right: 2px;
}
/* 滚动区内的行首边距单独收一下：外层 .shs-list 的 margin-top 已提供顶部留白 */
.shs-scroll .shs-row:first-of-type {
  padding-top: 0;
}
.shs-row {
  padding: 6px 0;
  border-top: 1px solid var(--track);
}
/* 行内竖向留白 + 上下两段之间的间距；用 padding 而非 margin，
   保证 border-top 是紧贴上一行、间距全部落在下面 */
.shs-row:first-of-type {
  border-top: none;
  padding-top: 0;
}
.shs-main {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}
/* 行内动作组（试听 / 删）跟在体积后面、右端对齐。
   不设 flex:1 —— 让文件名吃掉剩余宽度，动作组被挤到最右。
   本组件映射自己的 .shs-row（不能用裸 .seg-ops：那是 SoundRow 内部的类，够不着） */
.shs-ops {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  /* 与上行文件名错开一格：chip 是这一行「展开出来的」子级，缩进让人一眼看出从属 */
  margin-top: 6px;
  padding-left: 16px;
}
.shs-main :deep(.sound-file) {
  flex-wrap: wrap;
}
/* 行内动作组（试听 / 删）跟在体积后面、右端对齐。
   不设 flex:1 —— 让文件名吃掉剩余宽度，动作组被挤到最右 */
.shs-ops-inline {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  /* 与上面的文件名基线错开一点，避免按钮比文字高出半行显得歪 */
  align-self: center;
}
/* 行头「参加 N 个槽位」开关：点它展开 / 收起这一行的槽位 chip。
   常态只是一个很淡的小标记，不抢文件名；展开后箭头朝下、文字转强调色 */
.shs-row-toggle {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: 0 0 auto;
  padding: 1px 4px;
  border: none;
  background: transparent;
  font-size: 11px;
  color: var(--fg-faint);
  cursor: pointer;
}
.shs-row-toggle:hover {
  color: var(--accent);
}
.shs-row-caret {
  font-size: 10px;
  line-height: 1;
}
.shs-row-roles {
  white-space: nowrap;
}
/* 分组分隔：按压 / 释放（音色）与四类提醒音之间拉开一点 */
.shs-roles-gap {
  flex: 0 0 0;
  margin-left: 4px;
}
/* 槽位 chip：一段共享音效「参加哪些槽位的播放」。点亮 = utils-primary（已参加），
   熄灭 = utils-outline（未参加）。比旧的下拉更直观 —— 一眼看出这段参与了哪几个槽位，
   且能同时选多个（下拉是单选 + 再点一次「选用」另存一份，语义完全不同）。 */
.role-chip {
  /* 比普通按钮紧凑：一行 6 个 chip 加一个分组缝刚好铺满，别把行撑爆 */
  padding: 3px 8px;
  border-radius: 999px;
  font-size: 12px;
  line-height: 1.4;
}
/* 正在试听的那一段：按钮切成「停止」并给强调色描边，让用户在 45 行里一眼找到在放哪条 */
.shs-main .preview-on {
  color: var(--accent);
  border-color: var(--accent);
}
</style>
