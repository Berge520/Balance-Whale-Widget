<script lang="ts" setup>
// ============================================================================
// 「资源」Tab 的「形象」卡：整卡从 AssetsView.vue 抽出（模板 + 两段网格的展示与手势）。
// 抽出的原因同 MediaCard：AssetsView 是本页最大的视图且顶在体积棘轮上，而这张卡的模板
// 三百余行（整理面板的 Teleport、上段画廊、下段两批可下载、下载源）。
//
// 划界（与 MediaCard 一致）：
//   · 卡片根节点的显隐 / 置顶 class 由父级 v-if / :class 挂在组件标签上；
//     折叠态由父级 useAssetsFolds 持有，按 :open 传入、@toggle 上抛（本组件不自持折叠）。
//   · 画廊、选中态、拖拽态、下载清单、整理面板开合都仍在父级（与外观页等多处共用），
//     本组件只读并把动作转发 —— 不直接改 cfg、不直接落盘。
//   · 折叠时顺手清整理面板与选中态：父级在 @toggle 的处理里做（原先写在卡头点击表达式里）。
// ============================================================================
import { computed } from 'vue'
import { msgCls, type Flash } from '../composables/useFlash'
import { fmtBytes } from '../utils/format'
import { useAssetsSkinView } from '../composables/useAssetsSkinView'
// 下段两批可下载格子：结构完全相同、只有清单与文案来源不同，抽成组件免得两段各抄一遍
import RemoteSkinGroup from './RemoteSkinGroup.vue'
import DownloadBox from '../components/DownloadBox.vue'
import type {
  DownloadProgress, SkinGallery, SkinMeta, SkinPackItem,
} from '../types/services'

const props = defineProps<{
  cfg: any
  open: boolean
  // —— 画廊与选中态 ——
  skinGallery: SkinGallery
  skinMeta: SkinMeta | null
  skinFlash: Flash
  thumbBroken: Record<string, boolean>
  skinPicked: string[]
  skinHintOpen: boolean
  skinUnused: boolean
  skinImportBusy: boolean
  // —— 整理面板（父级 useSkinOrganizeMenu） ——
  rndMenu: string
  rndPanelPos: { left: number; top: number; minWidth: number }
  // 当前可见的选中项：面板里的按钮文案与「已全选」禁用态都要它。
  // 本组件不自己从 skinPicked 推 —— 可见口径（过滤「参与随机」之外的隐藏项）归父级 useSkinOrganizeMenu
  pickedVisible: SkinMeta[]
  randomChoices: Array<{ mode: 'all' | 'none' | 'keepCurrent'; label: string; on: boolean; usable: boolean }>
  // 父级传的是已解包的值（computed 在模板里会自动 .value）
  randomSkinPool: string[]
  poolBuiltinNote: string
  // —— 拖拽排序（父级 useSkinDragSort） ——
  draggingId: string
  dragOverId: string
  dragOverAfter: boolean
  // —— 下载清单（父级 useSkinDownloads） ——
  skinPackItems: SkinPackItem[]
  skinPackInstalled: Record<string, boolean>
  sharedSkinItems: SkinPackItem[]
  sharedSkinInstalled: Record<string, boolean>
  sharedSkinNames: Record<string, string>
  skinPackInstalledCount: number
  sharedSkinInstalledCount: number
  remoteSkinInstalledCount: number
  remoteSkinCount: number
  skinRemainCount: number
  skinRemainBytes: number
  skinAnyBusy: boolean
  skinPackFlash: Flash
  sharedSkinFlash: Flash
  // —— 「当前形象缺失」三种提示（父级 useSkinPackHints） ——
  skinInUseMissing: boolean
  currentSkinLoadFailed: boolean
  missingSkinDownloadable: boolean
  currentSkinName: string
  skinPackSrcOn: boolean
  // 下段折叠态（父级 useAssetsFolds.dlFolds.skins）
  dlOpen: boolean
  // 下载进度快照 + 三个展示串（父级 useDownloadProgress）
  dlProgress: DownloadProgress | null
  dlPercent: number
  dlAmountText: string
  // 时间文案（父级 useAssetsStats）：格子与当前使用行都要显示
  assetAt: (m: { at?: number } | null | undefined) => string
  // 缩略图地址：拼法归父级（打包缩略图 / 共享缩略图各一套），本组件只调
  skinPackThumb: (id: string) => string
  sharedSkinThumb: (id: string) => string
  // 内置那批的展示名（父级由常量表翻译）
  skinPackLabel: (id: string) => string
  // 二次确认态的删除按钮文案（父级 useDeleteConfirm.removeConfirmId）
  removeConfirmId: string
  // 删除单张的悬停说明（父级 useSkinActions.removeSkinTitle，按是否使用中分档）
  removeSkinTitle: (id: string, name: string) => string
  // 下载源输入上限：与宿主 store.normSkinPackPrefix 同值
  skinPackPrefixMax: number
  // 下载会访问的第三方域名（父级从宿主 downloadHosts() 取，按候选链顺序）：
  // 事前告知用户「连了谁」，避免下载开始后才发现有自己不接受的域名
  dlHosts: string[]
}>()

const emit = defineEmits<{
  (e: 'toggle'): void
  (e: 'patch', patch: Record<string, unknown>): void
  (e: 'random-skin'): void
  (e: 'import-skin'): void
  (e: 'toggle-skin-hint'): void
  (e: 'thumb-error', key: string): void
  (e: 'remove-skin', id: string): void
  // 单击选中 / 双击使用
  (e: 'pick-skin', id: string): void
  (e: 'use-skin', id: string): void
  // 拖拽排序
  (e: 'drag-start', id: string, ev: DragEvent): void
  (e: 'drag-over', item: SkinMeta, ev: DragEvent): void
  (e: 'drop', item: SkinMeta, ev: DragEvent): void
  (e: 'drag-end'): void
  // 整理面板
  (e: 'toggle-rnd', ev: MouseEvent): void
  (e: 'use-picked'): void
  (e: 'pin-picked'): void
  (e: 'bottom-picked'): void
  (e: 'apply-picked-random', on: boolean): void
  (e: 'remove-picked'): void
  (e: 'batch-random', mode: 'all' | 'none' | 'keepCurrent'): void
  (e: 'close-rnd'): void
  // 下载
  (e: 'download-all'): void
  (e: 'skin-pack-cell', id: string): void
  (e: 'shared-skin-cell', id: string): void
  (e: 'toggle-skin-pack-src', on: boolean): void
  (e: 'toggle-dl'): void
  // 取消当前下载（进度盒里的按钮）
  (e: 'cancel-download'): void
  // 缺失提示里的「改用默认形象」
  (e: 'use-default-skin'): void
}>()

// 下段「随包内置」的行：清单本身由父级 useSkinDownloads 持有，这里只是取个短名给模板用
const skinPackRows = computed(() => props.skinPackItems)

// 用户自填下载前缀的 host（1.18.0 审核建议整改第 2 条）：前缀会被直接拼在真源前发请求，
// 所以界面必须点名「请求会发给这个第三方地址」。解析失败（没填完 / 非法 URL）回空串
const skinSrcHost = computed(() => {
  const s = String(props.cfg.skinPackSrc || '').trim()
  if (!s) return ''
  try { return new URL(s).host } catch (err) { return '' }
})

// 展示层（格子类名 / 悬停文案 / 当前使用行 / 随机池规模）：整段在 composables/useAssetsSkinView.ts。
// 这里把 props 包成 getter 传进去（props 是响应式的，函数体里读到的永远是最新值）。
const {
  skinCellCls, skinCellTitle, skinImportBtnText, skinImportTitle, skinPoolDotTitle,
  skinMetaText, skinHintBtnText, skinPoolText, skinRemainLabel, skinRemainTitle,
  skinPackTitle, sharedSkinTitle, sharedSkinName,
} = useAssetsSkinView({
  getGallery: () => props.skinGallery,
  getSkinMeta: () => props.skinMeta,
  getSkinPicked: () => props.skinPicked,
  getThumbBroken: () => props.thumbBroken,
  getSkinHintOpen: () => props.skinHintOpen,
  getSkinImportBusy: () => props.skinImportBusy,
  getDraggingId: () => props.draggingId,
  getDragOverId: () => props.dragOverId,
  getDragOverAfter: () => props.dragOverAfter,
  getRandomSkinPool: () => computed(() => props.randomSkinPool),
  getPoolBuiltinNote: () => computed(() => props.poolBuiltinNote),
  assetAt: (m) => props.assetAt(m),
  getSkinRemainCount: () => props.skinRemainCount,
  getSkinRemainBytes: () => props.skinRemainBytes,
  getSkinPackInstalled: () => props.skinPackInstalled,
  getSkinPackLabel: () => props.skinPackLabel,
  getSharedSkinInstalled: () => props.sharedSkinInstalled,
  getSharedSkinNames: () => props.sharedSkinNames,
})
</script>

<template>
  <section class="card" data-search="assetsSkins">
    <div class="card-head">
      <button class="fold-title" type="button" :aria-expanded="open" @click="emit('toggle')">
        <span class="fold-caret">{{ open ? '▾' : '▸' }}</span>
        形象
      </button>
      <div class="head-actions">
        <button class="export-btn utils-btn utils-outline" type="button" @click="emit('random-skin')">随机一张</button>
        <button class="export-btn utils-btn utils-outline" type="button" :disabled="skinImportBusy" @click="emit('import-skin')">{{ skinImportBtnText() }}</button>
        <div class="rnd-menu">
          <button class="export-btn utils-btn utils-outline" type="button"
                  :class="{ 'has-sel': !!pickedVisible.length }"
                  :title="pickedVisible.length
                    ? `已选中 ${pickedVisible.length} 张，可整理它们`
                    : '整理形象：使用 / 排序 / 删除 / 是否参与随机'"
                  @click="emit('toggle-rnd', $event)">
            {{ pickedVisible.length ? `已选 ${pickedVisible.length} 张` : '整理' }}
            <span class="rnd-menu-caret">{{ rndMenu ? '▴' : '▾' }}</span>
          </button>
          <Teleport to="body">
            <div v-if="rndMenu" class="rnd-menu-panel"
                 :style="{ left: rndPanelPos.left + 'px', top: rndPanelPos.top + 'px', minWidth: rndPanelPos.minWidth + 'px' }">
              <template v-if="pickedVisible.length">
                <p class="rnd-menu-title">选中的 {{ pickedVisible.length }} 张</p>
                <button type="button" @click="emit('use-picked')">使用这张</button>
                <button type="button"
                        :disabled="pickedVisible.length === skinGallery.items.length"
                        @click="emit('pin-picked')">移到最前</button>
                <button type="button"
                        :disabled="pickedVisible.length === skinGallery.items.length"
                        @click="emit('bottom-picked')">移到最后</button>
                <button type="button" @click="emit('apply-picked-random', true)">参与随机</button>
                <button type="button" @click="emit('apply-picked-random', false)">不参与随机</button>
                <div class="rnd-menu-sep"></div>
                <button type="button" class="danger" @click="emit('remove-picked')">删除选中的</button>
              </template>
              <p v-else class="rnd-menu-title">未选中（单击缩略图可多选）</p>
              <div class="rnd-menu-sep"></div>
              <p class="rnd-menu-title">随机时抽哪些</p>
              <button v-for="c in randomChoices" :key="c.mode" type="button"
                      :class="{ on: c.on }"
                      :disabled="!c.usable"
                      :title="c.on ? '当前已是这个状态' : ''"
                      @click="emit('batch-random', c.mode)">
                <span class="rnd-menu-tick">{{ c.on ? '✓' : '' }}</span>{{ c.label }}
              </button>
            </div>
          </Teleport>
        </div>
        <button v-if="skinRemainCount" class="export-btn utils-btn utils-outline" type="button"
                :disabled="skinAnyBusy"
                :title="skinRemainTitle()"
                @click="emit('download-all')">
          {{ skinAnyBusy ? '正在下载…' : skinRemainLabel() }}
        </button>
      </div>
    </div>
    <p v-if="!open" class="hint">
      共 {{ skinGallery.items.length }} 张{{ skinMeta ? `，当前使用「${skinMeta.name}」` : '' }}
      <template v-if="skinRemainCount">· 另有 {{ skinRemainCount }} 张可下载（约 {{ fmtBytes(skinRemainBytes) }}）</template>。
    </p>
    <template v-if="open">
      <p class="group-title skin-group-title">我的形象 <em>（共 {{ skinGallery.items.length }} 张 · 单击选中可批量整理，双击选用）</em></p>
      <p class="hint">下方「可下载形象」里的格子是单击直接下载（已下载的直接选用），不走选中。</p>
      <div class="skin-grid">
        <div v-for="(it, idx) in skinGallery.items" :key="it.id" class="skin-cell"
             :class="skinCellCls(it)"
             :draggable="true"
             @dragstart="emit('drag-start', it.id, $event)"
             @dragover="emit('drag-over', it, $event)"
             @drop="emit('drop', it, $event)"
             @dragend="emit('drag-end')">
          <span class="skin-cell-idx">{{ idx + 1 }}</span>
          <div class="skin-box">
            <button class="skin-cell-pick" type="button"
                    :title="skinCellTitle(it)"
                    @click="emit('pick-skin', it.id)"
                    @dblclick="emit('use-skin', it.id)">
              <img v-if="it.thumb && !thumbBroken[it.id]" class="skin-cell-img" :src="it.thumb" :alt="it.name"
                   @error="emit('thumb-error', it.id)" />
              <span v-else-if="thumbBroken[it.id]" class="skin-cell-broken">预览失败</span>
              <span v-else-if="it.size === 0" class="skin-cell-broken" title="清单里有这张，但磁盘上的图片文件已经不在了（删掉后重新导入即可）">文件丢失</span>
              <span v-else class="skin-cell-none">无预览</span>
            </button>
            <span v-if="it.id === skinGallery.current" class="skin-cell-tag">使用中</span>
            <span class="skin-cell-pool-dot" :class="it.random !== false ? 'is-on' : 'is-off'"
                  :title="skinPoolDotTitle(it)"></span>
          </div>
        </div>
        <button class="skin-cell skin-cell-add" type="button" :disabled="skinImportBusy" :title="skinImportTitle()" @click="emit('import-skin')">
          <span class="skin-cell-add-plus">＋</span>
          <span class="skin-cell-add-txt">导入</span>
        </button>
      </div>
      <p v-if="skinMeta" class="hint">
        当前使用：{{ skinMetaText() }}
        <button class="link-btn" type="button" @click="emit('toggle-skin-hint')">{{ skinHintBtnText() }}</button>
      </p>
      <p v-if="skinMeta" class="hint">{{ skinPoolText() }}</p>
      <p v-if="skinMeta && skinHintOpen" class="hint">
        单击缩略图可多选，点卡头「整理」批量执行：使用 / 移到最前 / 移到最后 / 参与随机 / 不参与随机 / 删除；
        双击切换使用，拖动排序，最多保留 20 张（官方形象不计入）；右上角圆点绿 = 参与随机、灰 = 不参与。
      </p>
      <p v-else-if="!skinMeta" class="hint">
        还没有导入形象。点「导入图片…」添加，支持 png / jpg / webp / gif / apng（动图保留动画）。
      </p>
      <p v-if="skinUnused" class="hint">
        已导入但当前未使用：「挂件外观 → 形象」选的不是「自定义」。
      </p>
      <p v-if="skinFlash.msg" class="msg" :class="msgCls(skinFlash)">{{ skinFlash.msg }}</p>

      <template v-if="remoteSkinCount">
        <button class="group-title skin-group-title dl-title" type="button"
                :title="dlOpen ? '收起下载区' : '展开下载区，看上游还有哪些形象可下'"
                :aria-expanded="dlOpen"
                @click="emit('toggle-dl')">
          <span class="dl-caret">{{ dlOpen ? '▾' : '▸' }}</span>
          可下载形象 <em>（点缩略图下载，下完自动切换；{{ remoteSkinInstalledCount }} / {{ remoteSkinCount }} 已下载）</em>
          <span class="dl-action">{{ dlOpen ? '收起' : '展开' }}</span>
        </button>
        <template v-if="dlOpen">
          <div class="dl-body">
            <DownloadBox v-if="dlProgress && dlProgress.pack === 'skins'"
                         :progress="dlProgress" :percent="dlPercent" :amount="dlAmountText"
                         @cancel="emit('cancel-download')" />
            <DownloadBox v-if="dlProgress && dlProgress.pack === 'shared-skins'"
                         :progress="dlProgress" :percent="dlPercent" :amount="dlAmountText"
                         @cancel="emit('cancel-download')" />
            <p v-if="skinInUseMissing" class="msg err">
              正在使用的形象「{{ cfg.skin }}」这台电脑上还没有，挂件暂用默认形象。
              <template v-if="missingSkinDownloadable">点下方它的缩略图即可下载找回（下完自动切回这张）。</template>
              <template v-else>它已不在可下载清单里：请在上方画廊另选一张，或
                <button class="link-btn" type="button" @click="emit('use-default-skin')">改用默认形象</button>
              </template>
            </p>
            <p v-else-if="currentSkinLoadFailed" class="msg err">
              正在使用「{{ currentSkinName }}」，但它的图片文件在这台电脑上找不到了，挂件暂用默认形象。
              可以删掉它后重新导入，或
              <button class="link-btn" type="button" @click="emit('use-default-skin')">改用默认形象</button>。
            </p>
            <RemoteSkinGroup
              title="随包内置"
              :note="`${skinPackInstalledCount} / ${skinPackRows.length} 已下载`"
              :items="skinPackRows"
              :installed="skinPackInstalled"
              :thumb-of="skinPackThumb"
              :name-of="skinPackLabel"
              :title-of="skinPackTitle"
              :remove-title-of="removeSkinTitle"
              key-prefix="p-"
              :thumb-broken="thumbBroken"
              :in-use-id="cfg.skin"
              :in-use-missing="skinInUseMissing"
              :remove-confirm-id="removeConfirmId"
              confirm-prefix="skin:"
              :busy="skinAnyBusy"
              @cell="emit('skin-pack-cell', $event)"
              @remove="emit('remove-skin', $event)"
              @thumb-error="emit('thumb-error', $event)"
            />
            <RemoteSkinGroup
              title="共享角色"
              :note="`上游分享，不随插件分发；${sharedSkinInstalledCount} / ${sharedSkinItems.length} 已下载`"
              :items="sharedSkinItems"
              :installed="sharedSkinInstalled"
              :thumb-of="sharedSkinThumb"
              :name-of="sharedSkinName"
              :title-of="sharedSkinTitle"
              :remove-title-of="removeSkinTitle"
              key-prefix="sh-"
              :thumb-broken="thumbBroken"
              :in-use-id="cfg.skin"
              :in-use-missing="skinInUseMissing"
              :remove-confirm-id="removeConfirmId"
              confirm-prefix="shared:"
              :busy="skinAnyBusy"
              @cell="emit('shared-skin-cell', $event)"
              @remove="emit('remove-skin', $event)"
              @thumb-error="emit('thumb-error', $event)"
            />
            <label class="field row check">
              <span class="label">使用自定义下载源
                <em>（默认关：只用内置加速源与 GitHub 官方源）</em></span>
              <input type="checkbox" :checked="skinPackSrcOn"
                     @change="emit('toggle-skin-pack-src', ($event.target as HTMLInputElement).checked)" />
            </label>
            <!-- 事前告知会连哪些第三方域名：有用户不接受某个域名，等到下载开始才看到就晚了。
                 清单来自宿主 downloadHosts()（constants 候选链现推），不在页面手写副本 -->
            <p v-if="dlHosts.length" class="hint">
              下载会访问这些域名：<strong>{{ dlHosts.join('、') }}</strong>
              <template v-if="skinPackSrcOn">；开启自定义源后，你填的地址会排在最前</template>。
              所有下载都会按官方 sha256 校验，内容与清单不符会被丢弃。
            </p>
            <label v-if="skinPackSrcOn" class="field row">
              <span class="label">自定义下载源前缀 <em>（须以 / 结尾）</em></span>
              <input type="text" :maxlength="skinPackPrefixMax" spellcheck="false" autocomplete="off"
                     placeholder="https://ghfast.top/"
                     :value="cfg.skinPackSrc"
                     @change="emit('patch', { skinPackSrc: ($event.target as HTMLInputElement).value })" />
            </label>
            <!-- 审核要求「明确写出请求会发给该第三方地址」：填了就把主机名单独点名 -->
            <p v-if="skinPackSrcOn" class="hint warn-hint">
              形象与音效的下载请求会<strong>优先发往你填的这个第三方地址<template v-if="skinSrcHost">（{{ skinSrcHost }}）</template></strong>，
              该地址会知道你下载了哪些素材。失败时才顺延内置加速源与 GitHub 官方源；请自行确认可信。
            </p>
            <p v-else class="hint warn-hint">
              开启并填写前缀后，素材下载请求会<strong>先发往该第三方地址</strong>，请自行确认可信；
              不开启时只使用内置加速源与 GitHub 官方源。
            </p>
            <p class="hint">
              下载的形象存本地，<strong>不占「导入」的 20 张配额</strong>（配额只算自己导入的）。点缩略图下这一张，下完自动切换；
              已下载的悬停可删单张、删了能重下；卡头「下载剩余 N 张」补齐其余（已下载自动跳过）。
            </p>
            <p v-if="skinPackFlash.msg" class="msg" :class="msgCls(skinPackFlash)">{{ skinPackFlash.msg }}</p>
            <p v-if="sharedSkinFlash.msg" class="msg" :class="msgCls(sharedSkinFlash)">{{ sharedSkinFlash.msg }}</p>
          </div>
        </template>
      </template>
      <p v-else-if="!skinGallery.items.length" class="hint">
        暂无形象：点「导入图片…」添加，支持 png / jpg / webp / gif / apng（动图保留动画）。
      </p>
    </template>
  </section>
</template>
<style scoped>
/* 本卡专属样式随「形象」卡一起从 AssetsView.vue 搬来（scoped 哈希跟着组件走，
   留在父级就是孤儿规则 —— check-orphan-css 会拦下）。分两块：
   卡头「整理」下拉、下段可下载的段级折叠。
   .skin-grid / .skin-cell* 那批格子样式已移进全局 src/styles/app/12-assets-skins.css —
   父级 AssetsView 的气泡图网格用同一套 class，scoped 样式跨不了组件，全局才是唯一来源。 */

/* ===== 卡头「整理」下拉 ===== */
/* 按钮沿用 utils-outline 基类，这里只负责面板定位。
   .rnd-menu 自己 position:relative 当锚点（不能挂在 .head-actions 上 —— 后面还有别的按钮） */
.rnd-menu {
  position: relative;
}
.rnd-menu-caret {
  font-size: 9px;
  opacity: 0.75;
}
/* 有选中项时按钮变实心强调色：选中态是「操作哪几张」的入口，不显眼用户不会去点，
   而整清单的动作（面板下半段）又不需要选中 —— 明确区分这两种处境 */
.rnd-menu > button.has-sel {
  border-color: var(--accent);
  color: var(--accent);
  background: var(--accent-weak);
}
.rnd-menu-panel {
  position: fixed;
  z-index: 20;
  padding: 4px;
  border: 1px solid var(--line);
  border-radius: 8px;
  /* 用 fixed + 运行时算出的视口坐标（见 rndPanelPos 与 toggleRndMenu）：不用 absolute 挂在卡头下沿，
     是因为 .tab-bar 是 position:sticky + z-index:5 且带不透明底色，粘住后是一条独立的层叠上下文，
     卡头里的下拉无论写多高的 z-index 都会被它盖住。
     ⚠️ 光写 fixed 还不够：必须配合模板里的 <Teleport to="body">。uTools 内嵌浏览器的祖先容器
     带 transform，会创建 containing block 把 fixed 降级成「相对最近定位祖先」（=.rnd-menu），
     于是视口坐标被当成偏移量，面板飘到卡片下方。挂到 body 下才真正相对视口。
     宽度由内容撑开（fixed 元素默认 shrink-to-fit，无需再写 max-content）；
     水平位置用 left（不用 right —— 按钮文案「整理」↔「已选 N 张」会变长，right 对齐会让位置跟着漂） */
  background: var(--input-bg);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.18);
}
/* 面板内的分组标题（「选中的 N 张」/「全部 N 张」）：这面板里并存两类作用范围不同的动作，
   不给小标题就会让人以为它们是一回事。样式上跟菜单项走同一套内边距、同一档字号 */
.rnd-menu-title {
  margin: 0;
  padding: 6px 10px 3px;
  font-size: 12px;
  color: var(--fg-dim);
  opacity: 0.9;
  white-space: nowrap;
}
.rnd-menu-sep {
  height: 1px;
  margin: 4px 0;
  /* 与项同宽：左右不留缝，这条线才能当作「一组到此为止」的边界 */
  background: var(--line);
}
/* 「随机时抽哪些」这一组：三选一的成员状态，命中项左侧打勾并提亮。
   原来是悬停展开的二级菜单（.rnd-menu-sub / .rnd-sub-trigger / .rnd-sub-panel），
   得先猜到标题能悬停、再跨一层才碰到仅有的三个动作；摊平后一屏看全，不再需要那套悬停状态机 */
.rnd-menu-panel button.on {
  color: var(--accent);
  font-weight: 600;
}
/* 勾号占位固定宽度：不打勾时也留出这一格，三项文字才能左侧对齐成一条线 */
.rnd-menu-tick {
  display: inline-block;
  width: 12px;
  font-size: 11px;
}
/* 未选中时的说明行：不做成可点按钮，直接沿用 .rnd-menu-title（见模板注释）。
   原来那套 .rnd-menu-guide 按钮样式随「点了只弹提示」的假菜单项一起去掉了 */
.rnd-menu-panel button {
  padding: 6px 10px;
  font-size: 12px;
  text-align: left;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--fg);
  cursor: pointer;
  white-space: nowrap;
}
.rnd-menu-panel button:hover:not(:disabled) {
  background: var(--accent-weak);
}
/* 面板里的危险动作（「删除选中的」）：悬停给红底，跟同类字色区分开，免得在一列同款菜单项里误点 */
.rnd-menu-panel button.danger {
  color: var(--err);
}
.rnd-menu-panel button.danger:hover:not(:disabled) {
  background: rgba(210, 70, 70, 0.14);
}
/* 置灰的只有「点了也不改变现状」的那一项（当前命中项），可点性由 randomChoices 统一算出来。
   原来三项各写各的禁用条件，还把「随机时都不抽」写成了池子空才禁用——语义正好反了，
   于是池子空时唯一有用的那个动作反而点不动，面板看着像坏了 */
.rnd-menu-panel button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* 下段里的两个子分组标题（随包内置 / 共享角色）与格子一起归全局 src/styles/app/12-assets-skins.css —
   RemoteSkinGroup.vue 也在渲染同一个 .skin-sub-title，scoped 副本跨不过去 */
</style>
