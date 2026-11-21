<script lang="ts" setup>
import { computed, reactive, ref, watch } from 'vue'
import { msgCls, type Flash } from '../composables/useFlash'
import { useFold } from '../composables/useFold'
import HolidayTableField from '../components/HolidayTableField.vue'
import PageVisualCard from '../components/PageVisualCard.vue'
// 「音效」折叠组（开关 / 音色 / 内置试听 / 音量）：卡内最长的一段，下沉为独立组件
import LookSoundGroup from './LookSoundGroup.vue'
import type { SkinGallery, SkinMeta, SoundMeta, SoundRole, WhaleServices } from '../types/services'

// 「挂件外观」整卡：大小 / 形象 / 深浅色 / 气泡与文案 / 音效，从设置页 App.vue 抽出。
// 卡内还挂着两张子卡：法定节假日表（HolidayTableField）与「设置页视觉」（PageVisualCard），
// 各自持有正文与宿主状态，本组件只管卡外壳（标题 / 折叠 / 摘要）与跨卡转发。
// 仍有多处留在父级，按 props 下传或 emit 触发，不能跟着搬：
//   - 素材状态（skinMeta / skinUnused / skinFlash / assetSize / soundsMeta / soundLabel /
//     soundUnused）：本卡与「资源」页共用同一套（画廊导入、试听、清理都会刷新它们），
//     唯一来源留在父级，这里只收结果展示。
//   - skinFlash：本卡与「资源」页画廊共用同一消息槽（随机按钮的反馈也写它），故留父级。
//   - doRandomSkin / onToggleIncludeBuiltin：都要写 skinFlash 并刷新画廊，留父级，本卡 emit 触发。
//   - 深浅色应用（applyUtoolsDark）：读全局 utools 与 document，父级 1s 轮询也在跑，留父级，
//     本卡 emit('ui-mode-change') 由父级落盘并应用。
//   - 量表换算：父级 applyConfig 回填时也要用（scaleToNum / numToScale / snapScale），
//     故换算函数留父级，本卡只把输入的档位 emit 上去。
// 吸附区 / 量表上下限与档位数等常量：MIN_SCALE / MAX_SCALE / SCALE_STEPS 的第三份副本由
// scripts/check-shared.mjs 比对（指向 App.vue），不搬进来，模板所需档位数以 prop 传入。
const props = defineProps<{
  // 挂件配置整体传入：本卡只读写外观相关字段，落盘统一走 emit('patch')
  cfg: any
  // 本组件渲染两张卡（挂件外观 / 设置页视觉），显隐与置顶逐卡判定
  cardOn: (tab: string, key: string) => boolean
  pinned: string[]
  // 搜索态：命中时两张卡都强制展开（临时开合不落盘）
  searchActive: boolean
  // 随包内置形象清单（父级持有，check-shared 比对的一份在那边）
  builtinSkins: string[]
  // 当前使用的自定义形象元信息（无则 null）
  skinMeta: SkinMeta | null
  // 画廊（父级 refreshSkin 填充）：只为在本卡显示「随机池有多大」。
  // 「随机」的抽签池在父级 allSkinChoices 里算（含内置），这里只取画廊这一半用于展示口径，
  // 避免把宿主抽签逻辑在视图层再实现一遍
  skinGallery: SkinGallery | null
  // 已导入形象但当前未使用
  skinUnused: boolean
  // 与「资源」页画廊共用的操作反馈槽（父级写入，本卡只显示）
  skinFlash: Flash
  // 素材体积格式化（跨卡共享的小工具，父级唯一来源）
  assetSize: (m: { size?: number } | null) => string
  // 六槽位音效元信息（父级 refreshSounds 填充）
  soundsMeta: Record<SoundRole, SoundMeta[]>
  // 槽位音效摘要文案（跨卡共享，父级唯一来源）
  soundLabel: (role: SoundRole) => string
  // 已导入音效但当前未使用
  soundUnused: boolean
  // 大小档位数（父级 SCALE_STEPS，模板 number 输入的 max）
  scaleSteps: number
  // 内置音色两组（按压 / 释放）的显示名与文件路径：路径那份与挂件页 SOUND_FILES 同值、
  // 由父级 BUILTIN_SOUND_FILES + check-shared 统一把关，本卡只负责渲染与 emit 试听
  builtinSoundSets: Array<{ key: string; label: string; press: string; release: string }>
  // 宿主 API（父级注入）：仅「更新节假日表」用，不在此组件内直接引用全局变量
  services: Partial<WhaleServices>
  // 视频壁纸的播放状态（父级持有 <video>）：自动播放被拦 / 解码失败时给用户播放入口
  bgMediaPaused: boolean
  bgMediaIsVideo: boolean
  bgMediaError: string
  // 本次插件启动是否已经自动播过片头（由宿主进程内标记回读）
  bootIntroAutoPlayed: boolean
}>()
const emit = defineEmits<{
  (e: 'patch', p: Record<string, any>): void
  (e: 'scale-num-live', v: number): void
  // 无参：range 与 number 两个入口的 change 都走它，父级统一以当前 cfg.scaleNum 为准落盘
  (e: 'scale-commit'): void
  (e: 'random-skin'): void
  (e: 'toggle-include-builtin', on: boolean): void
  // 试听内置音色（小黄鸭 / 音效 1 的按压 / 释放）：音频通道与消息槽都在父级（soundFlash），
  // 这里只把要播的 ./whale/*.mp3 路径递上去
  (e: 'preview-builtin-sound', url: string): void
  (e: 'ui-mode-change', mode: string): void
  // 视频壁纸下载 / 删除后通知父级重读宿主缓存并挂载（或释放）背景层
  (e: 'bg-video-updated'): void
  // 背景视频暂停 / 解码失败时，用户点按钮要求播放
  (e: 'bg-media-play'): void
  // 暂停当前背景视频
  (e: 'bg-media-pause'): void
  // 背景遮罩 / 模糊 / 亮度 / 暗角 / 构图滑杆：本地先应用再落库（父级负责即时预览）
  (e: 'bg-tune', p: { bgScrim?: number; bgBlur?: number; bgBrightness?: number; bgVignette?: number; bgFit?: 'cover' | 'contain'; bgFocusX?: number; bgFocusY?: number; bgZoom?: number }): void
  // 按当前画面亮度自动给遮罩一个建议值
  (e: 'bg-auto-tune'): void
  // 预览设置页启动片头（显式点击，不受「每次启动只播一次」限制）；参数是当前「纯净播放」勾选值
  (e: 'preview-boot-intro', clean: boolean): void
  // 纯净播放开关：本地立即应用再落库（否则预览时 cfg 还没回填）
  (e: 'boot-intro-clean-change', on: boolean): void
  // 打开系统「减少动态效果」设置页（Win10 轻松使用→显示 / Win11 辅助功能→视觉效果）
  (e: 'open-system-animation-settings'): void
  // 切到资源页「背景与片头」卡
  (e: 'go-assets'): void
}>()
// 按压气泡（自定义泡泡）模型是否已启用：一旦启用，气泡内容全部由「按压气泡」卡片里的模块决定，
// 常规三行气泡（含它的首行报时）不再渲染 —— 顶层的「小鲸鱼报时」开关随之失效。
// 这里据此把该开关置灰并给提示，避免用户以为是开关坏了（报时改在按压气泡里加「报时」模块）
const bubbleModelOn = computed(() => props.cfg.bubble?.on === true)
// 「随机」抽签池规模：内置那张（开关打开时）+ 画廊里未取消参与随机的项。
// 口径与父级 allSkinChoices 一致 —— 这里只用来显示，真正的抽签仍在父级 doRandomSkin。
const randomPoolCount = computed(() => {
  const builtin = props.cfg.randomIncludeBuiltin !== false ? 1 : 0
  return builtin + (props.skinGallery?.items || []).filter((it) => it.random !== false).length
})
// 括号里的口径说明：只有一种情况需要解释（内置关掉了），其余情形保持简短
const randomPoolNote = computed(() => (props.cfg.randomIncludeBuiltin === false
  ? '只算你标了「参与随机」的'
  : '含随包内置那张'))

// 统一的消息态（Flash）收口在 composables/useFlash.ts，各卡不再各持一份。

// —— 气泡配色 / 外圈样式：改完先让挂件临时亮一下，再落盘 ——
// 顺序不能反：先落盘的话宿主会立刻按新配置重渲染，用户看不到「亮一下」这个对比过程。
// 预览走宿主通用指令通道（whale:cmd），宿主没挂（旧版设置页 / 浏览器预览）就静默跳过，
// 不影响设置本身生效。
function onThemeChange(theme: string) {
  try { window.services?.themePreview?.({ theme, ms: 3200 }) } catch { /* 宿主未提供：只落盘 */ }
  emit('patch', { theme })
}
function onRingPatch(p: Record<string, unknown>) {
  emit('patch', p)
  try { window.services?.ringPreview?.({ ms: 3200 }) } catch { /* 宿主未提供：只落盘 */ }
}

// 两个折叠组（气泡与文案 / 音效）：仅本卡消费，随卡搬入。
// 默认收起：这两组都是「配置一次后很少再动」的低频项（气泡配色 / 峰谷文案 / 节假日表 /
// 音色音量），展开后很长，会把上方常用的「大小 / 形象 / 深浅色」挤到屏幕外。
const lookFolds = reactive({ bubble: false, sound: false })
// 「设置页视觉」独立卡：默认收起，摘要显示当前背景/片头状态
const pageVisualFold = useFold('pageVisual', false)
// 卡头收起时的摘要由 PageVisualCard 自己算（背景模式 / 片头状态都在它的状态里），
// 父级只负责把文案摆进 .card-sum，故持有它的 template ref 读暴露出来的 computed
const pageVisualRef = ref<{ cardSummary: string } | null>(null)
// 搜索态强制展开命中的卡（与资源页 / 计时卡同口径）：否则搜到某个字段，卡片却收着，
// 只能看到摘要、看不到命中的那一项。搜索期间的临时收起状态不写 localStorage。
const searchFoldClosed = reactive({ look: false, pageVisual: false })
// 整卡折叠：本卡是「外观」Tab 的第一张、也是最长的一张（大小 / 形象 / 深浅色 + 气泡与文案 +
// 音效三组），进 Tab 就要滚很久。标题即按钮、默认展开、可收起（沿 dsh 卡的 .card-toggle 范式）。
// 收起态摘要播报「当前用的形象 + 音效口径」，避免折起来等于把现状藏了。
const cardFold = useFold('look', true)
const lookOpen = computed(() => (props.searchActive ? !searchFoldClosed.look : cardFold.open))
const pageVisualOpen = computed(() => (props.searchActive ? !searchFoldClosed.pageVisual : pageVisualFold.open))
function toggleCardFold(key: 'look' | 'pageVisual') {
  if (props.searchActive) { searchFoldClosed[key] = !searchFoldClosed[key]; return }
  if (key === 'look') cardFold.open = !cardFold.open
  else pageVisualFold.open = !pageVisualFold.open
}
watch(() => props.searchActive, () => {
  searchFoldClosed.look = false
  searchFoldClosed.pageVisual = false
})
function pinCls(key: string) {
  return { 'card-pinned': props.pinned.includes(key) }
}

// 这个 id 本机画廊里到底有没有（下载回来的共享角色 / 内置形象都在画廊里）：只用于标「未下载」，不参与选值
const inGallery = (id: string) => (props.skinGallery?.items || []).some((it) => it.id === id)
const cardSummary = computed(() => {
  const skin = props.cfg.skin === 'custom'
    ? (props.skinMeta ? '自定义 · ' + props.skinMeta.name : '自定义（未导入）')
    : props.cfg.skin
  // 极简下音效被宿主强制关（下发的 soundOn 恒为 false），摘要照实说，别只留一句「音效关」让用户去翻开关
  const sound = props.cfg.liteMode ? '音效随极简关闭' : (props.cfg.soundOn ? '音效 ' + props.cfg.soundSet : '音效关')
  return `形象：${skin} · ${sound} · 大小 ${props.cfg.scaleNum} 档`
})

// —— 音效音量草稿与下载源开关随「音效」组迁入 LookSoundGroup ——
</script>

<template>
  <!-- [外观] 挂件外观：大小 / 形象 / 气泡（主题 · 峰谷文案 · 开关）/ 音效（开关 · 音色 · 音量）。
       素材的「导入 / 删除 / 试听 / 素材包」都在「资源」页，这里只选「用哪个」——
       所以素材说明统一放在卡片开头一句，各设置项下面只留「当前用的是什么」的状态 -->
  <section v-if="cardOn('look', 'look')" class="card" :class="pinCls('look')" data-search="look">
    <div class="card-head">
      <h2 class="card-toggle" @click="toggleCardFold('look')">
        <span class="caret">{{ lookOpen ? '▾' : '▸' }}</span>挂件外观
        <span v-if="!lookOpen" class="card-sum">{{ cardSummary }}</span>
      </h2>
    </div>
    <template v-if="lookOpen">

    <p class="hint">
      形象 / 音效的导入、删除、试听在「资源」页；未导入时回退「默认形象」与「小黄鸭」。
    </p>

    <label class="field row">
      <span class="label">大小</span>
      <!-- 滑块与右侧数字框是同一刻度的两种形态（1–scaleSteps 整数档），都绑 cfg.scaleNum。
           原先滑块走 0.6–2.5/step 0.1（20 档）而数字框走 1–15（15 档），两个分母不同的刻度
           映射同一个 scale，互相把对方挤到非整数位（1.3 这种值根本不是 15 档里的任何一档）。
           input 只更新读数（scale-num-live 不再推实时缩放），change 才落盘并让挂件改窗口 ——
           拖动期间不动窗口，规避「窗口边动边缩 → thumb 追手抖 + 快滑闪」。
           下方刻度点给整数档提供视觉锚点，弥补拖动时看不到挂件真实大小的落差。 -->
      <span class="range-wrap">
        <input class="range" type="range" min="1" :max="scaleSteps" step="1" :value="cfg.scaleNum"
               :style="{ '--steps': scaleSteps }"
               @input="emit('scale-num-live', Number(($event.target as HTMLInputElement).value))"
               @change="emit('scale-commit')" />
        <span class="range-ticks" aria-hidden="true">
          <i v-for="n in scaleSteps" :key="n" :class="{ on: n <= cfg.scaleNum }"></i>
        </span>
      </span>
      <input class="num" type="number" min="1" :max="scaleSteps" step="1" :value="cfg.scaleNum"
             @input="emit('scale-num-live', Number(($event.target as HTMLInputElement).value))"
             @change="emit('scale-commit')" />
    </label>

    <label class="field row">
      <span class="label">形象</span>
      <select :value="cfg.skin" @change="emit('patch', { skin: ($event.target as HTMLSelectElement).value })">
        <option v-for="s in builtinSkins" :key="s" :value="s">{{ s }}</option>
        <!-- 老配置里可能是已移出包的历史内置形象、或换电脑后还没下载的共享角色 id：
             不给 option 的话 select 显示空白，用户看不出自己在用哪张；查不到就标「未下载」 -->
        <option v-if="!builtinSkins.includes(cfg.skin) && cfg.skin !== 'custom'"
                :value="cfg.skin">{{ cfg.skin }}{{ inGallery(cfg.skin) ? '' : '（未下载）' }}</option>
        <!-- 「自定义」只是个语义占位，真正用哪张由宿主 current 决定。
             直接显示「自定义」用户会以为没生效，这里映射成实际形象名 -->
        <option value="custom">{{ skinMeta ? '自定义 · ' + skinMeta.name : '自定义' }}</option>
      </select>
      <button class="export-btn utils-btn utils-outline" type="button" title="从所有勾选了「参与随机」的形象里随机换一张" @click="emit('random-skin')">随机</button>
    </label>
    <label class="field row check">
      <span class="label">内置形象也参与随机</span>
      <input type="checkbox" :checked="cfg.randomIncludeBuiltin !== false"
             @change="emit('toggle-include-builtin', ($event.target as HTMLInputElement).checked)" />
    </label>
    <!-- 「随机抽的是哪一池」此前只在「资源」页的操作说明里提一句，用户在外观页点「随机」时
         既不知道池子里有几张、也不知道是哪几张。这里只报规模 + 指路，「是哪几张」交给
         资源页缩略图右上角那枚圆点（那里才有格子可标）。 -->
    <p v-if="skinGallery" class="hint">
      「随机」从 {{ randomPoolCount }} 张里挑（{{ randomPoolNote }}），带
      <span class="skin-pool-legend-dot"></span> 绿点的是参与随机的。
    </p>
    <p v-if="cfg.skin === 'custom' && !skinMeta" class="hint">
      还没导入形象，当前回退「默认形象」；去「资源」页加一张后「自定义」才可用。
    </p>
    <p v-else-if="skinUnused" class="hint">
      已导入但没在用：「形象」选的不是「自定义」。
    </p>
    <p v-else-if="skinMeta" class="hint">
      当前使用：{{ skinMeta.name }}（{{ assetSize(skinMeta) }}）。
    </p>
    <!-- 随机按钮的反馈：skinFlash 原本只在「资源」页画廊渲染，用户停在「外观」页按随机会看不到结果 -->
    <p v-if="skinFlash.msg" class="msg" :class="msgCls(skinFlash)">{{ skinFlash.msg }}</p>

    <label class="field row">
      <span class="label">界面深浅色</span>
      <select :value="cfg.uiMode" @change="emit('ui-mode-change', ($event.target as HTMLSelectElement).value)">
        <option value="auto">跟随 uTools</option>
        <option value="light">浅色</option>
        <option value="dark">深色</option>
        <option value="fantasy">未至之境（深色）</option>
      </select>
    </label>
    <p class="hint">
      设置页与挂件菜单面板的深浅形态，一般选「跟随 uTools」；浅色 / 深色会固定下来，与 uTools 主题相反。
      不影响气泡配色（在「气泡与文案」里设）。
    </p>

    <!-- 挂件最常调的三个开关（思考气泡 / 报时 / 右上角菜单）不再埋进折叠区：
         折叠区默认收起，用户点「气泡与文案」才看得到，而这三项恰恰是日常最想改的。
         外圈样式属「设一次就不再动」的，故下沉到折叠区末尾 -->
    <!-- 极简模式：以下气泡 / 报时 / 菜单按钮 / 气泡配色 / 音效都由宿主 widget-config.js 强制关掉，
         留着只是「勾了也没用」的无效开关，故整组隐藏（关闭极简即回来） -->
    <label v-if="!cfg.liteMode" class="field row check">
      <span class="label">思考气泡</span>
      <input type="checkbox" :checked="cfg.bubbleOn" @change="emit('patch', { bubbleOn: ($event.target as HTMLInputElement).checked })" />
    </label>
    <!-- 关掉后不只是「不弹台词」：所有气泡类反馈一起没了，连计时到点的动作条也挂不出来
         （动作条定位在气泡下缘，见 floating-page.js 的 updateTimerActions）。
         这句话只在关着时出现 —— 开着的时候说一遍「关掉会怎样」纯属噪音 -->
    <p v-if="!cfg.liteMode && !cfg.bubbleOn" class="hint">
      已关闭：不再弹任何气泡 —— 峰谷 / 预算 / 低余额提醒、计时气泡，以及计时到点气泡旁的
      「休息 / 再来一轮」按钮都跟着消失，只剩系统通知（若开着）。
    </p>
    <label v-if="!cfg.liteMode" class="field row check">
      <span class="label">小鲸鱼报时 <em>（气泡首行显示当前时间）</em></span>
      <input type="checkbox" :checked="cfg.timeBubbleOn" :disabled="bubbleModelOn"
             @change="emit('patch', { timeBubbleOn: ($event.target as HTMLInputElement).checked })" />
    </label>
    <!-- 报时与「下班倒计时」可同时开启：倒计时只在最后一张「倒计时页」出现，第一张气泡始终是步骤页 -->
    <p v-if="!cfg.liteMode && bubbleModelOn" class="hint">已启用「按压气泡」，气泡内容由那里的模块决定，本开关失效 —— 报时请在「按压气泡」卡里加一个「报时」模块（如「现在是 {time}」）。</p>
    <p v-else-if="!cfg.liteMode && cfg.offworkOn === true" class="hint">已开启「下班倒计时」，两者可同时生效：倒计时占用最后一张「倒计时页」，第一张气泡仍是步骤页。</p>
    <label v-if="!cfg.liteMode" class="field row check">
      <span class="label">挂件右上角菜单按钮 <em>（关掉后悬停不出现；右键点鲸鱼仍可唤出）</em></span>
      <input type="checkbox" :checked="cfg.menuBtn" @change="emit('patch', { menuBtn: ($event.target as HTMLInputElement).checked })" />
    </label>

    <div v-if="!cfg.liteMode" class="fold">
      <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="lookFolds.bubble" @click="lookFolds.bubble = !lookFolds.bubble">{{ lookFolds.bubble ? '收起气泡配色与文案' : '气泡配色与文案（主题 · 峰谷 · 节假日表）' }}</button>
      <div v-if="lookFolds.bubble">
        <label class="field row">
          <span class="label">气泡配色</span>
          <select :value="cfg.theme" @change="onThemeChange(($event.target as HTMLSelectElement).value)">
            <option value="default">默认（蓝白）</option>
            <option value="dark">深色</option>
            <option value="sakura">樱花</option>
            <option value="fantasy">未至之境（深蓝）</option>
          </select>
        </label>
        <!-- 配色不在设置页放预览图：改完直接在真实挂件上弹泡演示（theme-preview），
             比静态样张更准，也不用维护第二份样本 -->
        <label class="field row">
          <span class="label">峰谷文案</span>
          <select :value="cfg.peakMode" @change="emit('patch', { peakMode: ($event.target as HTMLSelectElement).value })">
            <option value="default">默认（空闲/高峰）</option>
            <option value="liangwen">梁文峰谷</option>
            <option value="qiangqiang">!?强强?!</option>
          </select>
        </label>

        <!-- 法定节假日表（峰谷判定的依据）：正文与联网更新都在 HolidayTableField，
             字段名「法定节假日表」也由它自己带（构建期搜索索引按组件源码取词） -->
        <HolidayTableField :services="services" />
        <!-- 外圈：计时与下班倒计时共用同一圈（谁在跑归谁），样式放这里；「要不要给倒计时画」仍在下班倒计时卡。
             属「设一次就不再动」的低频项，放折叠区末尾 -->
        <label class="field row">
          <span class="label">外圈粗细</span>
          <select class="auto" :value="cfg.ringWidth" @change="onRingPatch({ ringWidth: ($event.target as HTMLSelectElement).value })">
            <option value="thin">细</option><option value="normal">标准</option><option value="thick">粗</option>
          </select>
        </label>
        <label class="field row check">
          <span class="label">圈色跟随气泡主题 <em>（浅底压深、深底调亮；樱花与未至之境另配色）</em></span>
          <input type="checkbox" :checked="cfg.ringFollowTheme !== false"
                 @change="onRingPatch({ ringFollowTheme: ($event.target as HTMLInputElement).checked })" />
        </label>
      </div>
    </div>
    <!-- 音效组（开关 · 音色 · 内置试听 · 音量 · 状态提示）整段下沉到 LookSoundGroup：
         本卡只持有它的折叠态（lookFolds.sound）与消息槽 -->
    <div v-if="!cfg.liteMode" class="fold">
      <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="lookFolds.sound" @click="lookFolds.sound = !lookFolds.sound">{{ lookFolds.sound ? '收起音效' : '音效（开关 · 音色 · 音量）' }}</button>
      <LookSoundGroup v-if="lookFolds.sound"
                      :cfg="cfg"
                      :sounds-meta="soundsMeta"
                      :sound-unused="soundUnused"
                      :sound-label="soundLabel"
                      :builtin-sound-sets="builtinSoundSets"
                      :open="lookFolds.sound"
                      @toggle="lookFolds.sound = !lookFolds.sound"
                      @patch="emit('patch', $event)"
                      @preview-builtin-sound="emit('preview-builtin-sound', $event)" />
    </div>
    </template>
  </section>
  <!-- [外观] 设置页视觉：背景氛围 / 视频与自定义媒体构图 / 智能遮罩 / 启动片头。
       与「挂件外观」分开成卡：这里改的是设置页本身的样子（全局背景层 + 启动动画），
       与挂件主题是两回事；两张卡各自可显隐、可置顶。 -->
  <section v-if="cardOn('look', 'pageVisual')" class="card" :class="pinCls('pageVisual')" data-search="pageVisual">
    <div class="card-head">
      <!-- 默认收起：背景与片头基本是「调一次就不再动」的低频项，展开后很长 -->
      <h2 class="card-toggle" @click="toggleCardFold('pageVisual')">
        <span class="caret">{{ pageVisualOpen ? '▾' : '▸' }}</span>设置页视觉
        <!-- 紧跟「挂件外观」时容易被读成挂件外观的一部分：卡头直接点明只管设置页自己 -->
        <em class="card-note">（只影响设置页本身，不改挂件）</em>
        <span v-if="!pageVisualOpen" class="card-sum">{{ pageVisualRef?.cardSummary }}</span>
      </h2>
    </div>
    <PageVisualCard
      ref="pageVisualRef"
      :cfg="cfg"
      :open="pageVisualOpen"
      :asset-size="assetSize"
      :services="services"
      :bg-media-paused="bgMediaPaused"
      :bg-media-is-video="bgMediaIsVideo"
      :bg-media-error="bgMediaError"
      :boot-intro-auto-played="bootIntroAutoPlayed"
      @patch="emit('patch', $event)"
      @bg-video-updated="emit('bg-video-updated')"
      @bg-media-play="emit('bg-media-play')"
      @bg-media-pause="emit('bg-media-pause')"
      @bg-tune="emit('bg-tune', $event)"
      @bg-auto-tune="emit('bg-auto-tune')"
      @preview-boot-intro="emit('preview-boot-intro', $event)"
      @boot-intro-clean-change="emit('boot-intro-clean-change', $event)"
      @open-system-animation-settings="emit('open-system-animation-settings')"
      @go-assets="emit('go-assets')"
    />
  </section>
</template>

<style scoped>
/* 设计令牌（--fg / --accent / --line / --ok / --err 等）全部来自 main.css 的 :root。
   通用控件样式已由 main.css 统一提供（全局唯一来源），本组件只留自身特有的控件样式。
   .btn-row 骨架、utils 档位配色与 .link-btn 基类也已在 main.css，此处不再留副本。 */

/* 外圈粗细的档位下拉只容纳「细 / 标准 / 粗」：全局 `.field.row select` 是 flex: 1、`select` 又是 width: 100%，
   只写 flex: 0 0 auto 会以整行宽度为基准且不收缩，叠上左侧标签就把卡片撑出边界 —— 必须同时收回 width */
.field.row select.auto { flex: 0 0 auto; width: auto; max-width: 100%; min-width: 84px }

/* 正文里嵌的「参与随机」图例小圆点：与「资源 → 导入的形象」格子上那枚角标
   （.skin-cell-pool）保持同一形态与配色，用户在这边读到时能对上那边的视觉 */
.skin-pool-legend-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  margin: 0 2px;
  border-radius: 50%;
  background: var(--ok);
  vertical-align: middle;
}

/* 内置音色的试听行（.builtin-sound-try）与音量滑块（.range）随音效组迁入 LookSoundGroup */

/* 下拉 / 数值框 / 复选框的表单控件基类已上提 main.css（全局唯一来源），
   此处不再留副本。 */

/* 刻度点容器：与滑块同宽、同占位（滑块吃满剩余宽度，刻度点贴在它正下方）。
   纵向排列滑块 + 刻度，行高只多几像素，不影响 .field.row 的居中对齐。 */
.range-wrap {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
/* 刻度点：15 档均分。已到达的档位（n <= scaleNum）点亮为主题色，
   给整数档提供视觉锚点 —— 拖动时窗口不实时变，靠它确认当前停在第几档。
   用 space-between 而不是 grid，两端刻度正好落在滑块可停的两个极值上。 */
.range-ticks {
  display: flex;
  justify-content: space-between;
  padding: 0 8px;
  /* 缩放到滑块 thumb 的有效行程：滑块的 thumb 半径约 8px，两端各留一点，
     否则首尾刻度点会跑到 thumb 够不到的位置 */
  box-sizing: border-box;
}
.range-ticks i {
  width: 2px;
  height: 4px;
  border-radius: 1px;
  background: var(--line);
}
.range-ticks i.on {
  background: var(--accent);
}
/* 随机按钮：补 hover 提亮（尺寸与描边档配色来自 main.css 的 utils 基类） */
.export-btn {
  cursor: pointer;
}
.export-btn:hover:not(:disabled) {
  color: var(--fg);
  border-color: var(--accent);
}
/* 卡头括号注：常显、不随 .card-sum 推到最右，且不用斜体 */
.card-toggle .card-note { font-size: 12px; font-weight: 400; font-style: normal; color: var(--fg-dim) }
</style>