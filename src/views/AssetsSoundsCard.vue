<script lang="ts" setup>
// ============================================================================
// 「资源」Tab 的「音效」卡：整卡从 AssetsView.vue 抽出。
// 上段「我的音效」= 六个槽位（各一段手导 + 挂在本槽的共享段），下段「可下载音效」= 上游共享库
// （段组件 SharedSoundsPanel 负责分组 / 筛选 / 下载）。
//
// 划界：
//   · 根节点显隐 / 置顶 class 由父级挂在组件标签上；卡级与段级折叠态都归父级 useAssetsFolds
//     （:open / :dl-open + @toggle / @toggle-dl），收起时顺手清掉「从共享库添加」面板。
//   · 槽位与共享池的挂载关系（soundMetaOf / applySharedRoles 等）由本组件自己构造
//     useSoundSlots —— 这些状态只服务本卡，放进父级只会让父级继续膨胀。
//   · 共享库清单本体仍归父级（占用统计与闲置判定要用），这里只读并转发动作。
// ============================================================================
import { ref } from 'vue'
import { msgCls, type Flash } from '../composables/useFlash'
import { useSoundSlots } from '../composables/useSoundSlots'
import {
  SOUND_ROLES, SOUND_ROLE_LABEL, ALERT_SOUND_WHEN, isAlertRole,
} from '../composables/useSoundRoleConsts'
import { fmtBytes } from '../utils/format'
import SoundRow from '../components/SoundRow.vue'
import SharedSoundsPanel from './SharedSoundsPanel.vue'
import type {
  DownloadProgress, SharedSoundItem, SharedSoundList,
  SoundMeta, SoundRole, WhaleServices,
} from '../types/services'

const props = defineProps<{
  cfg: any
  open: boolean
  // —— 六个槽位（父级持有的素材状态） ——
  soundsMeta: Record<SoundRole, SoundMeta[]>
  flash: Flash
  soundUnused: boolean
  soundImportedCount: number
  // —— 共享音效库（父级 useSharedSounds 持有清单，占用统计也要用） ——
  sharedSoundList: SharedSoundList | null
  sharedSoundInstalledItems: SharedSoundItem[]
  sharedSoundRemainCount: number
  sharedSoundRemainBytes: number
  services: Partial<WhaleServices>
  // —— 删除二次确认（父级 useDeleteConfirm，键是 'seg:<role>:<file>'） ——
  // 带 peeking：段组件要读「当前确认的是哪一条」来切换按钮文案
  needDeleteConfirm: { (key: string): boolean; peeking: string | null }
  removeConfirmId: string
  // —— 体积 / 导入时间文案（父级 useAssetsStats） ——
  assetSize: (m: { size?: number } | null | undefined) => string
  assetAt: (m: { at?: number } | null | undefined) => string
  assetAtShort: (m: { at?: number } | null | undefined) => string
  // —— 下载进度与段级折叠（父级 useDownloadProgress / useAssetsFolds） ——
  dlOpen: boolean
  dlProgress: DownloadProgress | null
  dlPercent: number
  dlAmountText: string
  // 下载源输入上限：与宿主 store.normSkinPackPrefix 同值
  skinPackSrc: string
  skinPackPrefixMax: number
  // 下载会访问的第三方域名（父级从宿主 downloadHosts() 取，按候选链顺序）
  dlHosts: string[]
  // —— 父级动作 ——
  // 一键下载前先展开本段（收起时点了看不见任何反馈）
  expandDownloads: () => void
  refreshSharedSounds: () => void
  doPreviewSharedSound: (file: string, done: () => void) => void
  stopSharedPreviewAudio: () => void
  dlTickStart: () => void
}>()

const emit = defineEmits<{
  (e: 'toggle'): void
  (e: 'patch', patch: Record<string, unknown>): void
  (e: 'import-sound', role: SoundRole): void
  (e: 'preview-sound', role: SoundRole, idx: number): void
  (e: 'remove-sound', role: SoundRole, file?: string): void
  // 试听共享库里的一段：file 是落盘文件名，done 让面板复位高亮
  (e: 'preview-shared-sound', file: string, done: () => void): void
  (e: 'refresh-sounds'): void
  // 共享音效池段勾了哪些实播槽位（闲置判定用）
  (e: 'shared-sounds-meta', meta: Record<string, string[]>): void
  (e: 'toggle-dl'): void
  // 取消当前下载（段内进度盒里的按钮）
  (e: 'cancel-download'): void
}>()

// 槽位与共享库的挂载：面板开合 / 关键词筛选 / 试听高亮 / roles 落盘都在这里
const {
  soundMetaOf, soundNameOf, sharedPinnedTo, sharedPickCandidates,
  soundPickQuery, soundPickFiltered, soundPickOpen, soundHelpOpen, previewingPickId,
  doPreviewPickSound, doAddPickSound, doUnpinPickSound, applySharedRoles,
} = useSoundSlots({
  getSoundsMeta: () => props.soundsMeta,
  getCfg: () => props.cfg,
  getSharedSoundInstalled: () => props.sharedSoundInstalledItems,
  getServices: () => props.services,
  flash: props.flash,
  refreshSharedSounds: () => props.refreshSharedSounds(),
  onPreviewSound: (role, idx) => emit('preview-sound', role, idx),
  onPreviewSharedSound: (file, done) => emit('preview-shared-sound', file, done),
  onRefreshSounds: () => emit('refresh-sounds'),
  onPatch: (patch) => emit('patch', patch),
})

function importSound(role: SoundRole) {
  emit('import-sound', role)
}
function previewSound(role: SoundRole, idx: number) {
  emit('preview-sound', role, idx)
}
function removeSound(role: SoundRole, file?: string) {
  if (props.needDeleteConfirm('seg:' + role + ':' + (file || ''))) return
  emit('remove-sound', role, file)
}
// 卡头折叠：收起时顺手清掉「从共享库添加」面板（展开的那一块留在折叠区里没有意义）
function toggleCard() {
  emit('toggle')
  soundPickOpen.value = ''
}

// 一键下载：把共享库里还没下来的逐段补回来（与形象卡头的「下载剩余 N 张」同构）。
// 六个槽位的「手导的那一段」不能这样补 —— 那是用户自己挑的文件，只能一段段拖进来。
// 执行体在段组件里（进度条 / flash / 忙碌位都跟着搬过去了）；这里只负责先把段展开 ——
// 收起时点了看不见任何反馈。段组件与卡头按钮同属本组件，ref 不必跨层。
const panelRef = ref<{ doDownloadAll: () => Promise<void> } | null>(null)
function downloadAllSounds() {
  props.expandDownloads()
  void panelRef.value?.doDownloadAll()
}
</script>

<template>
  <section class="card" data-search="assetsSounds">
    <div class="card-head">
      <!-- 整卡可折叠（默认收起）：六个槽位 + 45 段清单一次铺满整屏，只有真要导入 / 替换 / 下载时才需要。
           标题即开关；收起态在下方挂一行概览，不会「藏了就等于没有」。
           折叠态由父级持有（galleryFolds），搜索命中时默认强制展开（见 galleryOpen） -->
      <button class="fold-title" type="button" :aria-expanded="open" @click="toggleCard()">
        <span class="fold-caret">{{ open ? '▾' : '▸' }}</span>
        音效
      </button>
      <div class="head-actions">
        <button class="export-btn utils-btn utils-outline" type="button" @click="importSound('press')">导入音效…</button>
        <!-- 卡头唯一的整批下载入口（与形象卡头的「下载剩余 N 张」同构）：
             点它 = 把共享库里还没下来的段逐段串行补齐（已下载的自动跳过）。
             单段仍可点下方行里的「下载这一段」 -->
        <button v-if="sharedSoundRemainCount" class="export-btn utils-btn utils-outline" type="button"
                :title="`把还没下载的 ${sharedSoundRemainCount} 段一起下回来（已下载的自动跳过）`"
                @click="downloadAllSounds()">
          下载剩余 {{ sharedSoundRemainCount }} 段（约 {{ fmtBytes(sharedSoundRemainBytes) }}）
        </button>
      </div>
    </div>
    <p v-if="!open" class="hint">
      已导入 {{ soundImportedCount }} / {{ SOUND_ROLES.length }} 个槽位<template v-if="sharedSoundRemainCount"> · 另有 {{ sharedSoundRemainCount }} 段可下载（约 {{ fmtBytes(sharedSoundRemainBytes) }}）</template>。
    </p>
    <template v-if="open">
      <!-- 上段：我的音效。六槽位（按压 / 释放 + 四类提醒音），每槽位一段手导 + 若干挂在本槽的共享段。
           每个槽位最多一段手导：再导入就是替换掉旧的，所以没有「第 1 段 / 第 2 段」的编号。
           块有底色与描边 —— 六个槽位连同各自的明细不加框会连成一片，看不出归属 -->
      <p class="group-title skin-group-title">我的音效 <em>（六槽位各一段，再导入即替换；可挂共享库的段一起随机播放）</em></p>
      <div class="sound-group" v-for="r in SOUND_ROLES" :key="r">
        <div class="sound-group-head">
          <!-- 提醒音才有「什么时候响」的说明；音色两段不挂 title，免得悬停出一句空话 -->
          <span class="label" :title="isAlertRole(r) ? ALERT_SOUND_WHEN[r] : ''">{{ SOUND_ROLE_LABEL[r] }}</span>
          <!-- 概览只报有没有，不报名字：名字就在同一行的右侧（.sound-file），复述一遍纯属重复 -->
          <span class="asset-meta">
            <template v-if="soundMetaOf(r).length">已导入</template>
            <template v-else>{{ isAlertRole(r) ? '未导入（用内置音）' : '未导入（可选）' }}</template>
          </span>
          <!-- 「从共享库添加」：把共享音效库已下载的段挂到本槽位（可先试听）。
               只在本槽位还有没挂上的段时才显示 —— 全挂上了就没必要再开这个面板。
               槽位是当前展开的这个块，所以面板里不再让用户选槽位（见 doAddPickSound） -->
          <button v-if="sharedSoundInstalledItems.length && sharedPinnedTo(r).length < sharedSoundInstalledItems.length"
                  class="export-btn utils-btn utils-outline" type="button"
                  @click="soundPickOpen = soundPickOpen === r ? '' : r">
            {{ soundPickOpen === r ? '收起' : '从共享库添加…' }}
          </button>
          <button class="export-btn utils-btn utils-outline" type="button" @click="importSound(r)">
            {{ soundMetaOf(r).length ? '替换' : '导入' }}
          </button>
        </div>
        <!-- 共享库挑选区：列出已下载的段，每行只有「添加」（把当前槽位加进这段的 roles）+「试听」。
             已挂在本槽位的段不在这里重复出现，改到下方「来自共享音效库」里管理 -->
        <div v-if="soundPickOpen === r" class="sound-pick">
          <template v-if="sharedSoundInstalledItems.length">
            <template v-if="sharedPickCandidates(r).length">
              <!-- 段多时的两道闸：关键词筛 + 限高滚动。候选只列「还没挂到本槽位」的段，
                   45 段全下载时这里是 44 行 —— 不限高会把整个槽位列表撑得极长 -->
              <div class="sound-pick-search field row">
                <span class="label">筛选</span>
                <input type="text" spellcheck="false" autocomplete="off"
                       placeholder="按音效名过滤…"
                       :value="soundPickQuery"
                       @input="soundPickQuery = ($event.target as HTMLInputElement).value" />
              </div>
              <div class="sound-pick-list">
                <div class="sound-pick-row" v-for="it in soundPickFiltered" :key="'sp-' + it.id">
                  <SoundRow :name="it.name" :size="fmtBytes(it.size)" />
                  <div class="sound-pick-ops">
                    <button class="export-btn utils-btn utils-primary" type="button"
                            @click="doAddPickSound(it)">添加到{{ SOUND_ROLE_LABEL[r] }}</button>
                    <button class="export-btn utils-btn utils-outline" type="button"
                            :class="{ 'preview-on': previewingPickId === it.id }"
                            @click="doPreviewPickSound(it)">{{ previewingPickId === it.id ? '停止' : '试听' }}</button>
                  </div>
                </div>
                <p v-if="!soundPickFiltered.length" class="hint">没有名字匹配「{{ soundPickQuery }}」的段。</p>
              </div>
              <p class="hint">
                添加后与「{{ soundNameOf(r) || '你导入的那段' }}」<strong>一起随机播放</strong>，不会顶掉它；每次触发随机选一段。
              </p>
            </template>
            <p v-else class="hint">
              已下载的共享段都已挂到本槽位；可在下方「可下载音效」再下载，或调整它们参加的槽位。
            </p>
          </template>
          <p v-else class="hint">
            共享音效库还没有已下载的段；先在下方「可下载音效」下载几段再回来添加。
          </p>
        </div>
        <!-- 单段时直接并进槽位头一行：既然只有一个，再单起一行纯属浪费纵向空间 -->
        <div class="sound-seg" v-for="(it, i) in soundMetaOf(r)" :key="it.file">
          <SoundRow :name="it.name">
            <span class="seg-ops">
              <button class="export-btn utils-btn utils-outline" type="button" @click="previewSound(r, i)">试听</button>
              <button class="export-btn utils-btn"
                      :class="removeConfirmId === 'seg:' + r + ':' + it.file ? 'utils-danger' : 'utils-outline'"
                      type="button"
                      :title="removeConfirmId === 'seg:' + r + ':' + it.file ? '再点一次确认删除（3 秒后自动取消）' : '删除这段'"
                      @click="removeSound(r, it.file)">{{ removeConfirmId === 'seg:' + r + ':' + it.file ? '确认删' : '删除' }}</button>
            </span>
            <!-- 体积与导入时间都是次要信息，合成一行放在最下面 -->
            <span class="seg-time" :title="assetAt(it)">{{ assetSize(it) }} · {{ assetAtShort(it) }}</span>
          </SoundRow>
        </div>
        <!-- 本槽位还挂着哪些共享库的段：与上面「自己导入的」并列展示，各自可单独试听 / 移出。
             用虚线框 + 「来自共享音效库」小标与本槽位导入的那段区分开 -->
        <div class="sound-seg sound-seg-shared" v-for="it in sharedPinnedTo(r)" :key="'pin-' + it.id">
          <SoundRow :name="it.name" :size="fmtBytes(it.size)">
            <span class="seg-ops">
              <button class="export-btn utils-btn utils-outline" type="button"
                      :class="{ 'preview-on': previewingPickId === it.id }"
                      @click="doPreviewPickSound(it)">{{ previewingPickId === it.id ? '停止' : '试听' }}</button>
              <button class="export-btn utils-btn utils-outline" type="button"
                      @click="doUnpinPickSound(it, r)">移出</button>
            </span>
            <span class="seg-time">来自共享音效库</span>
          </SoundRow>
        </div>
      </div>
      <p v-if="cfg.soundSet === 'custom' && !soundsMeta.press.length && !sharedPinnedTo('press').length" class="hint">
        还没有导入按压音，「挂件外观 → 音色」的「自定义」会回退为「小黄鸭」。
      </p>
      <p v-if="soundUnused" class="hint">
        按压 / 释放音已导入但当前未使用：「音效开关」没开，或「音色」选的不是「自定义」。
      </p>

      <!-- 下段：可下载音效。整段已拆成 SharedSoundsPanel（清单 / 分组 / 筛选 / 试听 / 下载源都在里面），
           卡级与段级折叠由父级持有 —— 卡头「下载剩余 N 段」要先把本段展开再下载，进度与消息都在段内。
           清单留在父级：占用统计与闲置判定都要用到它 -->
      <SharedSoundsPanel ref="panelRef"
                         :list="sharedSoundList"
                         :services="services"
                         :flash="flash"
                         :need-delete-confirm="needDeleteConfirm"
                         :apply-roles="applySharedRoles"
                         :play-shared="doPreviewSharedSound"
                         :stop-preview="stopSharedPreviewAudio"
                         :open="dlOpen"
                         :progress="dlProgress" :percent="dlPercent" :amount="dlAmountText"
                         :src-prefix="skinPackSrc" :src-prefix-max="skinPackPrefixMax"
                         :dl-hosts="dlHosts"
                         :empty-hint="'共享音效清单未拉到时此处为空，展开本卡会自动重拉。'"
                         @toggle="emit('toggle-dl')"
                         @patch="emit('patch', $event)"
                         @refresh="refreshSharedSounds"
                         @meta="(m) => emit('shared-sounds-meta', m)"
                         @refresh-sounds="emit('refresh-sounds')"
                         @dl-start="dlTickStart"
                         @cancel-download="emit('cancel-download')" />

      <!-- 使用说明默认折叠：原先四行小字常驻卡尾，把六个槽位压到下面去了。
           摘要只报「能干什么」，不重复上方每行状态（那些行里已经写着「已导入 / 未导入（用内置音）」） -->
      <div class="fold">
        <button class="link-btn utils-btn utils-secondary fold-toggle" type="button" :aria-expanded="soundHelpOpen" @click="soundHelpOpen = !soundHelpOpen">
          {{ soundHelpOpen ? '收起音效使用说明' : '音效使用说明' }}
        </button>
        <div v-if="soundHelpOpen" class="guide">
          <p class="hint">每槽位一段手导，再导入即替换；要更多段点槽位头「从共享库添加…」，一起随机播放。</p>
          <p class="hint">共享段不随插件分发，按需从 GitHub 下载，默认不挂槽位；<strong>不会顶掉</strong>手导那段，每次触发<strong>随机选一段</strong>。一段可挂多个槽位，一个槽位也可挂多段。</p>
          <p class="hint">提醒音留空用内置音；播放跟随「挂件外观」的音效开关与音量。支持 mp3 / wav / ogg，导入时可拖选片段（最长 10 秒），存为单声道 WAV。</p>
        </div>
      </div>
      <p v-if="flash.msg" class="msg" :class="msgCls(flash)">{{ flash.msg }}</p>
    </template>
  </section>
</template>

<style scoped>
/* 六个槽位各成一个块：块 = 槽位头（角色名 + 概况 + 导入/替换按钮）+ 该槽位那一段的明细。
   没有底色 / 描边 / 块间距时，六个槽位连同各自的明细会在视觉上连成一片，看不出归属。
   文件名（.sound-file）与体积（.asset-meta）这两格属于「音效行」骨架，随 SoundRow 组件走 */
.sound-group {
  margin-top: 10px;
  padding: 10px 12px;
  border: 1px solid var(--card-border);
  border-radius: 10px;
  background: var(--card-bg);
}
.sound-group:first-of-type {
  /* 紧跟在卡片标题下，不需要再多一层上边距 */
  margin-top: 4px;
}
.sound-group-head {
  display: flex;
  align-items: center;
  gap: 10px;
}
/* 槽位头里的概况文案占住中间剩余宽度，把「导入 / 替换」按钮推到行尾 ——
   六个块的按钮因此左边界一致 */
.sound-group-head .asset-meta {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sound-seg {
  display: flex;
  align-items: center;
  /* 允许换行，配合下面 .seg-time 的 flex-basis:100% 把它挤到第二行 */
  flex-wrap: wrap;
  gap: 8px;
  /* 与槽位头拉开一点距离即可：这段就属于上面那个槽位，不需要分隔线再切一刀 */
  margin-top: 6px;
}
.seg-ops {
  display: flex;
  align-items: center;
  flex: 0 0 auto;
  gap: 6px;
}
/* 导入时间：单独占满一行（flex-basis:100% 逼它换行），比挤在行尾更短更易扫。
   一个槽位只留一段，这里只是给「这音是什么时候导进来的」留个时间戳 */
.seg-time {
  flex: 1 1 100%;
  font-size: 11px;
  color: var(--fg-faint);
  white-space: nowrap;
}
/* 槽位下的「从共享库选用」面板：缩进一格 + 左侧色条，视觉上从属于上面那个槽位。
   六个槽位同时展开会很长，所以同一时刻只允许开一个（见 soundPickOpen）。 */
.sound-pick {
  margin-top: 8px;
  padding: 6px 0 2px 10px;
  border-left: 2px solid var(--track);
}
.sound-pick-row {
  padding: 5px 0;
}
/* 候选区限高内滚：45 段全下载时一个槽位有 44 行候选，铺开会把整张卡撑到几屏长。
   内部滚动让面板高度可预期（滚动条本身也提示「这里还有更多」）。
   max-height 用 vh 而非固定 px：窄卡片与宽窗口下都取「大约一屏的六成」 */
.sound-pick-list {
  max-height: 260px;
  overflow-y: auto;
  /* 只给纵向留缝：横向滚动条会把行末的按钮推到需要左右拖才能点到 */
  padding-right: 2px;
}
/* 筛选行：与下面列表拉开、不要贴太紧（列表缩进是从 .sound-pick 的 border-left 来的） */
.sound-pick-search {
  margin: 4px 0 2px;
}
.sound-pick-search .label {
  flex: 0 0 auto;
  min-width: 34px;
}
.sound-pick-row + .sound-pick-row {
  border-top: 1px solid var(--track);
}
/* 动作行：与「共享音效」卡的 .shs-ops 同款（换行 + 基准宽度下拉），只是嵌套选择器不同。
   下拉不再铺满 —— 铺满后「使用 / 试听」被推到行尾、离开文件名的视线范围，
   窄卡片里也让两行控件各换各的行 */
.sound-pick-ops {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
/* 正在试听的那一段：按钮切成「停止」并给强调色描边，与「共享音效」卡同一套视觉 */
.sound-pick-ops .preview-on {
  color: var(--accent);
  border-color: var(--accent);
}
/* 选择区在槽位内部，可用宽度比「共享音效」卡窄，窄到放不下时让体积换到第二行，
   不然文件名会被压成省略号。
   SoundRow 是子组件（scoped 哈希不同），用 :deep 才够得着它内部的 .sound-file */
.sound-pick-row :deep(.sound-file) {
  flex-wrap: wrap;
}
</style>
