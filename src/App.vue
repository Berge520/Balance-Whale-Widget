<script lang="ts" setup>
import { computed, defineAsyncComponent, reactive, ref } from 'vue'
import './app.css'
import { hostMissingTip, readHostServices } from './utils/host-services'
import SkinCropper from './components/SkinCropper.vue'
import SoundTrimmer from './components/SoundTrimmer.vue'
import FirstRunGuide from './components/FirstRunGuide.vue'
import BootIntro from './components/BootIntro.vue'
import BgLayer from './components/BgLayer.vue'
import DisplayManager from './components/DisplayManager.vue'
import { useFlash, useFlashShow } from './composables/useFlash'
import { useBootIntro } from './composables/useBootIntro'
import { usePinnedCards } from './composables/usePinnedCards'
import { useCardSearch } from './composables/useCardSearch'
import { useCardVisibility } from './composables/useCardVisibility'
import { useUpdateCheck } from './composables/useUpdateCheck'
import { useUsageHistory } from './composables/useUsageHistory'
import { useModelsSnapshot } from './composables/useModelsSnapshot'
import { useCodexWindows } from './composables/useCodexWindows'
import { useTokenPriceActions } from './composables/useTokenPrice'
import { useSkinGallery } from './composables/useSkinGallery'
import { useAssetLibrary } from './composables/useAssetLibrary'
import { useFirstRunGuide } from './composables/useFirstRunGuide'
import { useWidgetWindow } from './composables/useWidgetWindow'
import { useTaskbarState } from './composables/useTaskbarState'
import { usePageTheme } from './composables/usePageTheme'
import { useConfigApply } from './composables/useConfigApply'
import { useDataReset } from './composables/useDataReset'
import { useHelpActions } from './composables/useHelpActions'
import { useCardScroll } from './composables/useCardScroll'
import { useDevCards } from './composables/useDevCards'
import { useConfigPatch } from './composables/useConfigPatch'
import { usePolling } from './composables/usePolling'
import { SCALE_STEPS, useWidgetScale } from './composables/useWidgetScale'
import { ALERT_SOUND_ROLES, SOUND_ROLE_LABEL, useSounds } from './composables/useSounds'
import { useFold, applyAllFoldDefaults, applyFoldDefault } from './composables/useFold'
import { useTabSwitch } from './composables/useTabSwitch'
import { useDisplayManager } from './composables/useDisplayManager'
import { useDebugSelfCheck } from './composables/useDebugSelfCheck'
// 生命周期（启动顺序 / 卸载清理）整段下沉
import { useAppLifecycle } from './composables/useAppLifecycle'
// 卡片导航与回窗刷新两个入口下沉
import { useAppNavigation } from './composables/useAppNavigation'
import { assetSize, codexDayLabel, fetchAsDataUrl, fmtTokens, sharedSkinThumb } from './utils/format'
// 自定义显示：Tab/卡片/依赖关系常量（供 DisplayManager.vue 等组件共享）
// CORE_TABS / CORE_CARDS / CARD_FOLDS 已随配置回填域搬进 composables/useConfigApply.ts
import { TABS, SEARCH_INDEX } from './constants/display'
import { createDefaultConfig } from './constants/config-defaults'
// uTools 功能指令名的唯一副本（构建期与 plugin.json 的 cmds 交叉校验）；CMD_TOGGLE 已随帮助类动作域
// 搬进 composables/useHelpActions.ts，本文件不再引用。
// 卡片「全文」索引：scripts/gen-search-index.mjs 在构建期从模板提取每张卡的可见文本（h2 卡头 + label
// 字段名），搜索第三档兜底用；模板改了没重新生成会被 prebuild 拦下。P2 第十九批起由
// composables/useCardSearch.ts 消费，本文件只在 prebuild 生成期被读，故不再 import。
// GitHub 加速卡（含 hosts 探测 / 源表 / IP 表编辑，逻辑量在本页里数一数二）改按需异步加载：它只在
// 「帮助」Tab 才渲染，抽成独立 chunk 后首屏包明显变小；渲染时机不变，首次切到帮助时才去取这段 JS。
const AccelView = defineAsyncComponent(() => import('./views/AccelView.vue'))
// 「资源」Tab 整组（4 张卡）。含 4 张可独立命中的卡，故把 cardOn 作为 prop 传入、
// 由组件内各 section 自行判定显隐，不能在本层包一层 v-if（那样搜索态只能整组显隐）。
// 按需异步加载：全仓最大的视图（形象画廊 / 音效 / 素材包编辑都在这），抽成独立 chunk 给主包瘦身；
// 组件恒挂载（无 v-if），chunk 在启动即取，但主包解析变小变快。expose 仅供外部预留，父级无 ref 调用点，异步安全。
const AssetsView = defineAsyncComponent(() => import('./views/AssetsView.vue'))
// 「挂件窗口」整卡。widgetFlash / 显隐 / 复位 / 复制指令 / 新增快捷键都会写与「使用帮助」
// 卡共用的消息槽，故这些函数与状态留在父级，本组件用 emit 触发。
import WindowView from './views/WindowView.vue'
import MenuView from './views/MenuView.vue'
// 「关于与更新」整卡。更新检查状态与 doCheckUpdate 留在父级——onMounted 里有
// 「开关开启则启动时自动检查一次」，不随卡片是否可见而跑（卡片是 v-if），故这里用 emit 触发。
import AboutView from './views/AboutView.vue'
// 「数据与隐私」整卡。清除动作与勾选项内聚在组件内，清除后要刷新父级全局状态
// （secrets / cfg / 账本 / 各素材卡片），子组件读不到，故用 emit('cleared') 交回父级做回显刷新。
import PrivacyView from './views/PrivacyView.vue'
// 「数据」Tab 的 DeepSeek 凭据卡：草稿 / 脱敏视图 / 测试连接 / 两段获取教程整卡内聚在组件里。
// 首次运行引导（FirstRunGuide）复用同一份「存 / 测」，父级经模板 ref 调它的 defineExpose；
// 清除数据 / 恢复备份后的回显刷新也走同一出口。同步加载：本卡无子依赖，只在「数据」Tab 渲染。
import CredentialsView from './views/CredentialsView.vue'
// 「备份与恢复」整卡。导出 / 读取 / 勾选 / 恢复逻辑内聚在组件内（直接调 services.backup*）；
// 恢复成功要刷新父级全局状态（cfg / 账本 / secrets），故用 emit('applied') 交回父级做回显刷新。
import BackupView from './views/BackupView.vue'
// 「挂件外观」整卡。素材状态（skinMeta / skinFlash / soundsMeta 等）与「资源」页共用，
// 深浅色应用 / 随机形象 / 量表换算也要读父级全局，故这些都留父级，本组件按 props 收、emit 触发。
import LookView from './views/LookView.vue'
// 「按压气泡（自定义泡泡）」整卡：点小鲸鱼时按顺序弹的泡泡队列编辑器。
// 数据层 / 渲染层 / 试播 IPC / 挂件消费侧都已齐备（宿主 store.js 的 normBubble、悬浮页 bubbleItems），
// 本卡只补编辑入口 —— 故不需要新 IPC 通道；队列只读概览 + 试播内聚在组件里，
// 落盘统一 emit('patch', { bubble })；挂件菜单「气泡设置」的导航订阅留在父级
// （与 onConfigChange 同处 onMounted），组件不重复管生命周期。
// 按需异步加载：BubbleQueueEditor / BubbleModPanel / BubblePreview 与共享渲染器只被本卡引用，整族抽成独立 chunk 后首屏包明显变小（本卡只在「外观」Tab 的泡泡卡展开时才渲染）
const BubbleView = defineAsyncComponent(() => import('./views/BubbleView.vue'))
// 「用量与账本」整卡。账本快照与刷新入口（refreshHistory / refreshTodayModels）留在父级——
// 窗口聚焦 / 挂载 / 恢复备份 / 清除数据后父级都要主动刷新，故这里用 props 收、emit 触发；
// 卡片内需要父级同步结果的回填（账本截取所需数据）经 defineExpose 暴露方法，父级用模板 ref 调用。
import UsageView from './views/UsageView.vue'
// 「提醒与通知」整卡。提醒开关与阈值 / 通知渠道 / SMTP 配置 / 提醒音音量 / 提醒文案都内聚在组件内
// （计时配置已迁到 TimerView）；applyConfig 回填后要落「未保存」基线、备份恢复后要刷新展示，这两处由
// 父级驱动，故组件 defineExpose 暴露 syncAlertsBaseline、父级用模板 ref 调用。SMTP 凭据由组件内
// components/MailSettings.vue 自己 onMounted 读回（父级 onMounted 时它的 ref 还没建立，会空转）；
// 保存 / 恢复默认提醒文案需父级整份 applyConfig，故 emit('save-alerts')。
import NotifyView from './views/NotifyView.vue'
// 「计时」整卡：计时功能的全部配置（默认时长 / 快捷档位 / 到点提醒 / 休息与番茄 / 气泡与状态）。
// 原先寄居在「提醒与通知」卡的折叠分区里，搜索到也不容易看见；拆成独立卡后挂件菜单的
// 「计时设置」深链（target='timer'）可直达。落盘走 emit('patch')，跨卡跳转走 emit('go-card')。
import TimerView from './views/TimerView.vue'
// 「调试工具」卡：默认关、仅回归用。不注册成卡片（不进「管理显示内容」与搜索结果），
// 只在本 Tab 非搜索态渲染；三条只读自检各带一个按钮、结论写在行内。
import DevView from './views/DevView.vue'
// 「模型与余额」整卡。行内表单 / 展开态 / 删除确认 / 测试 / 刷新 / 增删改都内聚在组件内；
// 跨卡共享的运行时快照（models）、配置清单（modelConfigs）、主显示 id（modelsMainId）、
// 模板与上限、以及 fmtTokens / codexWinText 仍留父级，故按 props 下传；保存 / 删除 / 刷新后
// 需要父级 reloadModels 重新取快照，故 emit('reload')；主显示切换经 update:mainId 上抛。
// 按需异步加载：expose 的 closeModelForm 仅组件内部使用，父级无 ref 调用点，异步安全。
const ModelsView = defineAsyncComponent(() => import('./views/ModelsView.vue'))
// 「待办与计时」整卡：待办清单 + 计时默认值；v1.16 起去掉了专注统计 / 记录 / 每日目标。
// 待办归宿主（preload 的 settings.js），本卡只读写快照、订阅宿主推送；
// 输入法组字守卫与其它卡共用父级的 isImeComposing，故按 props 下传。
import FocusView from './views/FocusView.vue'
// 「下班倒计时」整卡：上下班时间 / 工作日 / 显示秒 / 可选附加信息（周末、发薪日、今日已赚）。
// 开关关闭时挂件完全走原路径（余额 / 专注 / 计时不受影响），本卡只负责写 cfg 并交给宿主归一。
import OffworkView from './views/OffworkView.vue'
// 「使用帮助」整卡：使用说明 / 快捷键绑定 / 挂件故障排查 / 挂件创建错误详情。
// 卡片自身的折叠态与诊断日志入口内聚在组件内；挂件错误状态（errDetail / errFlash）与
// checkWidgetError 由父级 onMounted、showWidget 驱动，故按 props 收、emit 触发；
// 「复制指令名 / 新增快捷键」与窗口卡共用父级消息槽，「新手引导重开」的浮层在父级模板，故均 emit。
import HelpView from './views/HelpView.vue'
// 「Codex 会话统计」整卡：读 ~/.codex/sessions 的 rollout JSONL 做统计，纯本地不联网。
// fmtTokens / codexWinText / codexDayLabel 与图表档位是跨卡共享的单一来源（模型列表行、dsh 用量卡也在用），
// 按 props 下传；本卡是否有窗口数据经 emit('windows') 上抛，并入父级的倒计时心跳 codexTickNeed。
// 按需异步加载：只在「开发者」Tab 渲染，内含 UsageChart 图表组件，首次切到该 Tab 才取这段 JS。
const CodexView = defineAsyncComponent(() => import('./views/CodexView.vue'))
// 「dsh 环境诊断」单卡：P2 第二刀第一张，验证 dsh 卡按 views/ 既有模式下沉的路子。
// 状态（diagnose*）仍由 useDsh 持有，父级有两处非模板调用点要用同一个 refresh
// （展开卡时 toggleDevCard、回窗时 refreshStaleDevCards 的过期重读），故本组件只渲染、动作走 props。
// 同步加载：只有 84 行模板、无子依赖，抽 chunk 反而多一次往返。
import DshDiagnoseCard from './views/DshDiagnoseCard.vue'
// 「dsh 主控 / 配置转储 / 全量导出 / 用量统计」四张卡：同诊断卡的搬法 —— 只搬模板、状态仍归 useDsh，
// 父级 toggleDevCard / refreshStaleDevCards 两处非模板调用点因此还能共用同一批函数。
// 主控卡额外把 dshMainFold 与日志节点内收进组件（useFold 单例 / setDshLogEl 回传）。
import DshMainCard from './views/DshMainCard.vue'
import DshDumpCard from './views/DshDumpCard.vue'
import DshExportCard from './views/DshExportCard.vue'
import DshUsageCard from './views/DshUsageCard.vue'
// 「dsh 插件开关 / 批量隔离」卡：候选清单 / 批量计划 / 快照管理都归 useDsh，本组件只渲染；
// 原先就地写折叠态与输入草稿的几处，已收敛成 useDsh 的动作函数（*Toggle* / *Input / *Cancel）。
import DshIsolateCard from './views/DshIsolateCard.vue'
// 「dsh 插件市场」卡：本 Tab 唯一联网的卡，目录 / 兼容性 / 安装计划全归 useDshMarket；
// 原先模板里就地改的分类、筛选、翻页、关闭提示等，已收敛成 useDshMarket 的 dshMarketXxx 动作。
import DshMarketCard from './views/DshMarketCard.vue'

// 主窗 preload（services.js）注入的宿主 API；dsh 域必选，标可选会逼每处 `services.dsh!`。取值与兜底见 utils/host-services.ts
const services = readHostServices()

// 低余额预警阈值的按币种默认值。唯一来源是宿主 constants.LOW_ALERT_BY_CURRENCY，
// 设置页拿不到宿主常量（preload 不参与打包），这里只放一份同值副本。
const LOW_ALERT_DEFAULT: Record<string, number> = { CNY: 10, USD: 2 }

// 自定义单价（令牌模式）的默认值，同样是宿主 constants.TOKEN_PRICE_DEFAULT 的同值副本
const TOKEN_PRICE_DEFAULT = { on: false, cur: 'CNY', rate: 7.2, hit: 0.02, miss: 1, out: 4, models: [] }
// 「按模型覆盖」的条目数上限，同宿主 constants.TOKEN_PRICE_MODELS_MAX
const PRICE_MODEL_MAX = 20

// 账本历史保留天数范围与默认值，同样是宿主 store.js 里 HISTORY_KEEP_* 的同值副本
// （下限 35 是为了「本月汇总」在 31 号能回溯到 1 号）
const HISTORY_KEEP = { DEFAULT: 365, MIN: 35, MAX: 730 }

// 番茄循环：长休时长（分钟），是宿主 constants.js TIMER_LONG_BREAK_DEFAULT 的同值副本
const TIMER_LONG_BREAK_DEFAULT = 15
// 番茄循环：每 N 轮进入长休，是宿主 constants.js TIMER_LONG_EVERY_DEFAULT 的同值副本
const TIMER_LONG_EVERY_DEFAULT = 4
// 挂件计时组快捷时长四档（分钟）的默认值，是宿主 constants.js TIMER_PRESETS_DEFAULT 的同值副本
const TIMER_PRESETS_DEFAULT = [15, 25, 45, 60]

const OFFWORK_DEFAULTS = {
  start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5],
  showSec: true, beforeRing: false, weekendOn: false, paydayOn: false, paydayDay: 10, hourlyWage: 0,
}

// 随包内置形象 id（= public/whale/ 下的图片文件名），数组顺序即「形象」下拉的顺序。
// 也是同值副本：宿主 store.js 的 BUILTIN_SKINS 与挂件页面 floating-page.js 的 BUILTIN_SKINS
// 各有一份（设置页拿不到 preload 常量），加形象要三处一起改。
// v1.7.x 起只留默认那张随包 —— 其余移出插件包、挂 Release 按需下载（见下方
// SKIN_PACK_SKINS），把插件包从约 2.7MB 压到约 1.7MB。
const BUILTIN_SKINS = ['DSniang1']
const DEFAULT_SKIN = 'DSniang1'

// 历史上曾是内置形象、现已移出插件包的 id（同值副本：宿主 store.js 的 LEGACY_BUILTIN_SKINS，
// 由 scripts/check-shared.mjs 比对）。留着是为了「不打回默认」——老用户配置里存的是这些 id，
// 下载回来之前挂件找不到文件会回退默认形象显示，但配置值本身要原样保留，
// 否则用户一下载就发现「我选的形象被改了」。
// 头一项从 BUILTIN_SKINS 展开、不重复写死（宿主那份同款写法），check-shared 两边都按展开后比对。
const LEGACY_BUILTIN_SKINS = [
  ...BUILTIN_SKINS,
  'liuy', 'black', 'ciya', 'DSniang02', 'DSniang3', 'DSniang4',
  'DSniang5', 'DSniang6', 'DSniang7', 'glby', 'Jian', 'wjztg',
]

// 可下载的随包内置形象清单不再在设置页留副本：合并后的「形象」卡整组由宿主
// listSkinPacks() 的运行时清单渲染（id / name / size / installed 都从那来），
// 原先这份 `SKIN_PACK_SKINS` 字面量副本已无消费方，故删除；
// check-shared 里对应的那条比对也一并去掉（比对的正是「两侧同值」，一侧没了即无意义）。
// 宿主 constants.js 的 SKIN_PACK_SKINS 仍是唯一真源（决定下载落盘时的 id 校验）。

// 共享角色（36 张，上游 QQ 群素材，入库 public/shared/ 按需单张下）。与宿主 lib/constants.js 的
// SHARED_SKIN_PACK_SKINS 同值（scripts/check-shared.mjs 逐项比对 id 与展示名）——
// 这里只留展示要用的 id/name，sha256 与体积由宿主那侧说了算。
// 落盘 id 是打包时生成的 ASCII 短哈希（如 s34330e4aba），中文原名只作展示。
// 缩略图随插件包分发，路径 './resources/thumbs/<id>.webp'（见 vite.config.js 的
// copyResourcesExceptSkip：只拷 thumbs/，大图入库 public/shared/ 按需单张下）。
// 不写 TS 类型标注：check-shared.mjs 用「声明名 + 等号」这个 marker 定位数组字面量
// （jsLiteral 找 marker 之后的第一个 [/{），加了 `: Array<{...}>` 会让它命中类型里的
// `{`，抽不出清单、整条比对静默跳过——那等于闸门失效。也正因如此，注释里不要出现
// 完整的声明语句，否则 indexOf 会先命中注释、同样抽错。
const SHARED_SKIN_PACK_SKINS = [
  { id: 'Q1', name: 'Q版小鲸鱼(配色1)' },
  { id: 'Q2', name: 'Q版小鲸鱼(配色2)' },
  { id: 'Q3', name: 'Q版小鲸鱼(配色3)' },
  { id: 's00f8c08fa9', name: '原版小鲸鱼(黑配色)' },
  { id: 's070d47c13b', name: '凯伊' },
  { id: 's16f0b0311b', name: '远坂凛' },
  { id: 's1a94068ae6', name: '亚丝娜' },
  { id: 's1cba53fc36', name: '优香' },
  { id: 's1e815bca0e', name: '春日野穹' },
  { id: 's34330e4aba', name: '钟离' },
  { id: 's34d8444337', name: '哥伦比亚' },
  { id: 's3fd9cc08f5', name: '诺亚' },
  { id: 's4db0fec6c4', name: '可露希尔' },
  { id: 's52b8efd026', name: '旅行者荧' },
  { id: 's52bf39e5af', name: '未解锁小鲸鱼' },
  { id: 's52fa3a3e51', name: '小鲸鱼(异色)' },
  { id: 's5df9934040', name: '莉音' },
  { id: 's68c065ada9', name: '原版小鲸鱼(呲牙)' },
  { id: 's68d2d6025c', name: '薇薇安' },
  { id: 's7303c1b0d5', name: '胡桃' },
  { id: 's74c705e8db', name: '曼波' },
  { id: 's762accf9cc', name: '阿篱（戈薇）' },
  { id: 's78bbaca4aa', name: '绪山真寻-无稽之谈' },
  { id: 's7c4c1631fb', name: '席德' },
  { id: 's80ac059dc2', name: '瓦雷莎' },
  { id: 's8995615309', name: '派蒙' },
  { id: 's8a23dfae26', name: '洛琪希' },
  { id: 's8ecaf6b8b0', name: '两仪式' },
  { id: 's98f716c60d', name: '三月七（照相机）' },
  { id: 'sbdd0f63848', name: '三月七（啥子）' },
  { id: 'sc0d50309e4', name: '原版小鲸鱼(表情)' },
  { id: 'scb3c3b976a', name: '芙宁娜' },
  { id: 'sd577294ef9', name: '睦子米' },
  { id: 'se981cc7b13', name: '鼠鼠-简' },
  { id: 'seacc9959c4', name: '原版小鲸鱼' },
  { id: 'sf16b3b9610', name: '流萤' },
]

// 内置音色两组（按压 / 释放）的文件路径：与挂件页 floating-page.js 的 `SOUND_FILES` 同值
// （实际播放用那份），由 scripts/check-shared.mjs 抠出 ./whale/*.mp3 排序比对。
// 「挂件外观 → 音色」选 duck / fx1 时试听用的就是这里。改一处忘另一处会让试听与实际播的不是同一个文件。
const BUILTIN_SOUND_FILES: Array<{ key: string; label: string; press: string; release: string }> = [
  { key: 'duck', label: '小黄鸭', press: './whale/Ya1.mp3', release: './whale/Ya2.mp3' },
  { key: 'fx1', label: '音效 1', press: './whale/D1.mp3', release: './whale/D2.mp3' },
]

// 避让滚动条的默认留白像素，同宿主 store.js 的 SCROLL_GAP_DEFAULT（同值副本，
// 由 scripts/check-shared.mjs 比对）
const SCROLL_GAP_DEFAULT = 17
// 吸附区宽度（可用区宽/高的百分比）范围与默认值，同宿主 store.js 的 SNAP_RATIO_*
// （同值副本，由 scripts/check-shared.mjs 比对）
// 下限 / 上限已被 WindowView.vue 随卡搬走（那里有副本），此处只留默认值
const SNAP_RATIO_DEFAULT = 25

// —— 密钥（加密存储） ——
// **只写不读**：宿主只回脱敏视图（has* + 末四位掩码），明文不出 preload。
// 草稿 / 脱敏视图 / 回执 / 测试结果随「数据」Tab 的凭据卡迁进 views/CredentialsView.vue；
// 首次运行引导（FirstRunGuide）也复用那份「存 / 测」实现，父级经模板 ref 调它的 defineExpose。
const credentialsRef = ref<InstanceType<typeof CredentialsView> | null>(null)
// 「存过没 / 末四位」的脱敏视图与它的 watch 已随首次运行引导域搬走
// （composables/useFirstRunGuide.ts，构造点在下方「首次运行引导」段）。
// 「数据」Tab 凭据卡的卡级折叠态（填一次就不动，默认收起）。2026-12-01 收回 useFold：正文虽已迁进
// CredentialsView.vue，但折叠态必须留在父级 —— 显示管理给它渲染了「默认展开 / 收起」按钮
// （CARD_FOLDS.credentials），折叠态若由组件自持、不注册到 useFold 的 live 表，那边的默认值 /
// 记忆开关 / 批量收起就全推不进来（表现为「设了默认展开，点了一点反应没有」）。组件已改受控 prop。
const credentialsFold = useFold('credentials', false)
// 合并卡「待办与计时」的整卡折叠：主卡默认展开，收起态摘要提示两段内容
const focusTimerFold = useFold('focusTimer', true)
// —— 设置页顶部 Tab ——
// 原先 12 张卡片竖排一屏到底（模板近千行），找一项要滚很久；按主题分 7 组，一次只看一组。
// 每张卡片用 v-if="activeTab === 'xxx'" 归到组里（不额外套容器层）。组内顺序 = 卡片在模板里的先后；
// 但不同组的卡片是交错排布的（如「数据」的凭据卡在模板最前、「帮助」的关于卡在最后），
// 所以看模板不要以为同一组的卡挨在一起 —— 渲染顺序由下面 TABS 的 key 决定，与源码位置无关。
// desc 是分组说明：凭据、备份这类「不常用但找不到会着急」的项靠它暴露位置；
// 它得与卡片实际**顺序和数量**对得上（按错顺序写、漏掉某张卡，用户按描述找就会找不到）。
// 记住上次分组 / 切组 / 回顶 / 快捷键整域已沉到 composables/useTabSwitch.ts（P2 设置页去枢纽化）：
// 原段落的「只放 localStorage 不进配置」「Ctrl+1..7 直达第 N 组」等注释都随代码搬进该文件头。
// 构造点在下面 useCardSearch 之后（要拿 clearSearch / searchInputEl）、usePinnedCards 之前（它要拿 activeTab）。
// 极简过滤 + 分组排序 + 卡片显隐判定整域已沉到 composables/useCardVisibility.ts（P2 设置页去枢纽化）：
// 原段落的「白名单见 constants/display.ts」「隐藏卡片 / 隐藏 Tab / 搜索态三档判定」等注释随代码搬进该文件头。
// —— 卡片搜索（跨 Tab 找卡片） ——
// 查询状态 / 命中计算 / 来源标签 / 清零动作整域已沉到 composables/useCardSearch.ts
// （P2 设置页去枢纽化）：原段落的「为什么搜索引不搜 DOM」「三档 + OR 兜底排序」等注释都随代码搬进该文件头。
// 本域只回答「搜了什么、命中了谁」；卡片显隐在下面的 useCardVisibility。
const {
  searchQuery, searchInputEl, searchActive, searchHits, cardTabLabel, clearSearch,
} = useCardSearch()
// —— Tab 交互（记住上次分组 / 切组 / 回顶 / 快捷键） ——
// 整域已沉到 composables/useTabSwitch.ts（P2 设置页去枢纽化），原段落的回顶理由、
// 首尾不循环、弹层让位等注释都随代码搬进该文件头。
// cfg / visibleTabs 走 getter（二者都在本行之后才求值，直接传会撞 TDZ）；
// clearSearch / searchInputEl 来自上一行 useCardSearch，直接传 ref。
const { activeTab, activeTabDesc, onTabClick, scrollPageTop, onSettingsKeydown } = useTabSwitch({
  cfg: () => cfg,
  visibleTabs: () => visibleTabs.value,
  clearSearch,
  searchInputEl,
})
// —— 卡片 / 分组可见性（极简白名单 + 隐藏列表 + 搜索态） ——
// 整域已沉到 composables/useCardVisibility.ts（P2 设置页去枢纽化）。
// 注入形状：cfg / patchCfg / showDisplayMsg 都在本行之后才声明，走「调用时才取值」的箭头转发；
// activeTab / searchActive / searchHits / scrollPageTop 来自上面两个域，直接传。
// 自动跳组的 watch 不能在这里挂（watch 创建时会立刻求值 visibleTabs → 读 cfg 撞 TDZ），
// 由下方 cfg 声明之后的 watchVisibleTabs() 挂载。
const { liteOn, visibleTabs, cardOn, isCardHidden, saveHidden, watchVisibleTabs } = useCardVisibility({
  cfg: () => cfg,
  activeTab,
  searchActive,
  searchHits,
  patchCfg: (p) => patchCfg(p),
  showMsg: (m, err) => showDisplayMsg(m, err),
  scrollPageTop,
})
// —— 卡片置顶（状态 / DOM order 重排 / 触发 watch / 开关动作） ——
// 整域已沉到 composables/usePinnedCards.ts（P2 设置页去枢纽化）：
// 原段落的「为什么用 order 不搬 DOM」与 2026-11-02 真机事故结论都随代码搬进该文件头。
// 外部触点由这里注入：cfg / saveHidden 走 getter（二者在本行之后才声明，直接传会撞 TDZ）；
// activeTab / searchQuery / searchActive 声明在前，直接传 ref / 值即可。
const {
  pinnedCards, pinScopeEl, pinnedInTab, isPinned, cardCls,
  watchPinned, togglePin,
} = usePinnedCards({ cfg: () => cfg, saveHidden, activeTab, searchQuery, searchActive })

// —— 配置保存回执 ——
// 失败条状态（saveFail）与「重试」入口随配置写入域沉到 composables/useConfigPatch.ts。
// 构造点尽量靠前：patchCfg 要被 useDsh / useSounds / 各素材域按值注入，晚于它们会踩 TDZ。
const { saveFail, patchCfg, retrySaveCfg } = useConfigPatch({
  services: () => services,
  applyConfig: (c) => applyConfig(c),
})
// —— 自定义显示管理 ——
// DisplayManager 弹窗的显隐
const showDisplayManager = ref(false)
// 显示管理的回执（3 秒自动消失）：这类动作的提示很短（「已隐藏 XX 分组，已切到 YY」），
// 不需要长期停留；与上面的常驻失败条是两回事，别合并 —— 后者必须一直挂着直到处理好
const { flash: displayFlash, show: showDisplayMsg } = useFlashShow(3000)
// isCardHidden / saveHidden 已随「卡片可见性」整域沉到 composables/useCardVisibility.ts（见上方构造点）

// 输入法组字守卫：组字期间按 Enter/Esc 是「确认候选词 / 取消组字」，不该触发输入框上挂的
// 确认 / 关闭动作（比如给快照起中文名时一回车名字就被提交了）。keyCode 229 是 IME 处理中的经典标记
function isImeComposing(e: Event | undefined) {
  const ke = e as KeyboardEvent | undefined
  return !!ke && (ke.isComposing || ke.keyCode === 229)
}
// —— 卡片定位（滚到指定卡 / Tab 吸顶条高度实测） ——
// 整段已沉到 composables/useCardScroll.ts（P2 设置页去枢纽化）：
// 原段落的「为什么按 data-search 找卡」「--tab-bar-h 为什么不写死」等注释都随代码搬进该文件头。
const { tabBarEl, scrollToCard, goAssetsTab } = useCardScroll({ activeTab })
// 平台判定（IS_WIN）、深浅色合成（applyUtoolsDark）、背景氛围类（applyBg）已沉到
// composables/usePageTheme.ts（P2 设置页去枢纽化），构造点在下方 cfg 声明之后。

// —— 设置页启动片头（可选，默认关闭） ——
// 状态与「取素材 → 挂载 → 退场 → 收尾」闭环已沉到 composables/useBootIntro.ts（P2 设置页去枢纽化）。
// 两个外部触点由这里注入：宿主服务（进程内消费标记 / 取内置视频 / 取自定义媒体）、
// 背景层实例（跟随当前背景取视频 URL；只取不 revoke 它的 URL）
const {
  bootIntroOpen, bootIntroAutoPlayed, bootIntroVideoUrl,
  maybePlayBootIntro, playBootIntroPreview, onBootIntroClosing, finishBootIntro,
  onBootIntroCleanChange, revealBootIntroPendingPage,
} = useBootIntro({
  cfg: () => cfg,
  services: () => services,
  bgLayerRef: () => bgLayerRef.value,
  patchCfg,
})

// 背景层（内置视频 / 自定义媒体）已拆到 components/BgLayer.vue，父级只通过实例取播放态与 URL
// （片头域经 bgLayerRef getter 读它，故实例仍归父级持有）
const bgLayerRef = ref<InstanceType<typeof BgLayer> | null>(null)

// 注意：主题与背景的「启动应用 + 1s 轮询」不能在这里跑 —— 它们读 cfg.uiMode，而 cfg 在下方才声明，
// 提前调用会撞 TDZ（ReferenceError），整个 <script setup> 崩掉、设置页白屏（2026-10-03 踩过）。
// 下拉改动（onUiModeChange）与背景滑杆（onBgTune）也已随同一域搬走，见下方构造点。
// 打开系统「减少动态效果」设置页的动作已随帮助类动作沉到 composables/useHelpActions.ts。
// 背景调节滑杆（onBgTune）已随「视觉主题」域搬走，见下方构造点。
// 统一的消息态（Flash）：定义收口在 composables/useFlash.ts（合并原先 11 组 msg/err ref）。
// 本文件既自己用，也把 useFlash 注入 useDsh 供 dsh 各卡共用，故仍需 import 进来。
// 凭据卡的回执（secretsFlash）已随卡迁进 CredentialsView.vue
// 首次运行引导弹层的状态（guideFlash / guideSaving / showGuide / guideReopen / guideSaved）
// 已沉到 composables/useFirstRunGuide.ts，构造点在下方「首次运行引导」段。

// dsh Web UI 的默认监听端口：与宿主 constants.js 的 DSH_PORT_DEFAULT 必须一致
// （设置页不能 require 宿主模块，只能各持一份；改一处要同步，check-shared 会校验）。
// 为什么端口要能配：3080 落在 Windows/Hyper-V 的动态端口保留段里，被系统预留时 dsh 直接 bind 失败，
// 而用户无从改起 —— 上游 `dsh web --port <n>` 支持换端口。设置页只提供入口，真正的归一化在宿主 store。
const DEFAULT_DSH_PORT = 3080

// —— 挂件配置 ——
// 出厂默认值整段已沉到 src/constants/config-defaults.ts（P2 设置页去枢纽化）；
// 下面这些同值常量必须留在本文件（scripts/check-shared.mjs 从这里抠取比对），故按 bundle 传入。
const cfg = reactive(createDefaultConfig({
  LOW_ALERT_DEFAULT, SCROLL_GAP_DEFAULT, SNAP_RATIO_DEFAULT,
  DEFAULT_SKIN,
  TIMER_LONG_BREAK_DEFAULT, TIMER_LONG_EVERY_DEFAULT, TIMER_PRESETS_DEFAULT,
  DEFAULT_DSH_PORT, TOKEN_PRICE_DEFAULT, HISTORY_KEEP,
}))
// 切换卡片显隐（由 DisplayManager 组件调用）；逻辑见 composables/useDisplayManager.ts。
// 必须在 cfg 声明之后：composable 在调用时就要拿到同一个 reactive 引用（不是 getter）
const { onDisplayManagerUpdate, unhideCard } = useDisplayManager({ cfg, saveHidden, togglePin, applyFoldAll: applyAllFoldDefaults, applyFoldDefault })
// —— 视觉主题（深浅色 / 背景氛围） ——
// 必须在 cfg 声明之后构造：域内 applyUtoolsDark 读 cfg.uiMode，提前会撞 TDZ（见上方注释）。
// 域内自带 1s 深浅色轮询（uTools 没有主题变更事件）与卸载清理。
const { IS_WIN, applyUtoolsDark, applyBg, onUiModeChange, onBgTune } = usePageTheme({ cfg, patchCfg })
// 启动即应用一次（首帧就带上正确的主题 / 背景类，避免先浅后暗闪一下）
applyUtoolsDark()
applyBg()
// 背景图层（内置视频 / 自定义媒体）的同步 watch 已随 DOM 一并搬进 components/BgLayer.vue
// 置顶重排的 watch 同理必须在 cfg 声明之后挂（getter 读 cfg.pinnedCards）
watchPinned()
// 当前 Tab 被隐藏后自动切到相邻的可见 Tab 的 watch 已随「卡片可见性」整域搬进
// composables/useCardVisibility.ts，但**必须在这里挂载**（cfg 声明之后）：
// watch 创建时会立刻求值 visibleTabs，提前访问 cfg 会触发 TDZ
// （与上方 applyUtoolsDark 同一条教训，运行时实测报过「Cannot access before initialization」）
watchVisibleTabs()
// 隐藏时跳过这拍：看不到主题变化，而「切类 → 整页重算样式」有真实重排成本；恢复可见那拍立刻补上
// （1s 深浅色轮询已随「视觉主题」域搬进 composables/usePageTheme.ts，卸载时由域内清理）
// 「提醒与通知」卡片的模板 ref：applyConfig 回填后要落「未保存」基线、备份恢复 / 宿主配置推送后
// 要刷新展示 —— 这些都由父级生命周期驱动，故用 ref 调组件暴露的方法。
// 保存 / 恢复默认提醒文案要先写配置再整份 applyConfig 回读，涉及父级 onConfigChange 通路，故仍留父级。
const notifyViewRef = ref<{ syncAlertsBaseline: () => void } | null>(null)
// 提醒文案保存 / 恢复默认：子组件整理好整份内容（或 null = 恢复默认）上抛，这里落盘并回读。
// 失败回执由 patchCfg 统一处理（失败条常驻，见 saveFail），这里不必再判返回值
function onSaveAlerts(alerts: Record<string, string> | null) {
  patchCfg({ alerts })
  applyConfig(services.getConfig?.())
}
// —— 挂件窗口（显隐 / 计时运行态 / 复位 / 错误查看） ——
// 状态与动作已沉到 composables/useWidgetWindow.ts（P2 设置页去枢纽化）；
// 「使用帮助」卡的复制指令 / 新增快捷键也写同一个 widgetFlash，故在本层解构后共用。
const {
  widgetVisible, widgetTimer, widgetFlash, errDetail, errFlash,
  showWidget, hideWidget, resetWidgetPos, checkWidgetError, copyWidgetError, widgetVisibleSync,
} = useWidgetWindow({ services: () => services })
// 诊断日志入口与它的消息槽已随 HelpView 迁走

// dsh 九张卡的前端逻辑整体在 useDsh composable（见文件下方解构处的说明）
import { useDsh } from './composables/useDsh'

// —— DeepSeek Harness（dsh，开发者） ——
// 九张 dsh 卡的状态 / 请求 / 轮询 / 清理内聚在 useDsh（src/composables/useDsh.ts），
// 这里原位扁平解构接回：模板与既有调用点全部用裸名，行为与抽出前一致。
// 留在本文件的通用件：devFolds / devStatsLoaded / toggleDevCard
// （模板折叠态 + 展开才读的读卡入口；toggleDevCard 体内调用的刷新函数全部来自下方解构）。
// 轮询器 usePolling 已抽到 composables/usePolling.ts（dsh 状态与任务栏状态两处共用同一份实现，
// 仍以参数下传给 useDsh，行为不变）。
// —— 开发者卡片的折叠与预读账本 ——
// 折叠态（useFold 六实例）/ 读过时间戳 / 展开才读 / 回窗过期重读，整段已沉到
// composables/useDevCards.ts（P2 设置页去枢纽化）。
// 刷新动作按惰性箭头注入：useDsh 在本域之后构造，直接取值会踩 TDZ。
const { devFolds, devStatsLoaded, toggleDevCard, refreshStaleDevCards } = useDevCards({
  refresh: {
    dshUsage: () => dshUsageRefresh(),
    dshDump: () => dshDumpRefresh(),
    dshExport: () => dshExportRefresh(),
    dshIsolate: () => dshIsolateRefresh(),
    dshBackup: () => dshBackupRefresh(),
    dshMarketStatus: () => dshMarketRefreshStatus(),
    diagnose: () => diagnoseRefresh(),
  },
})
const {
  DSH_DUMP_PROFILE,
  DSH_ISOLATE_MAX_BATCH,
  DSH_MARKET_PAGE,
  DSH_MARKET_REGISTRIES,
  DSH_MARKET_TAIL_LINES,
  DSH_USAGE_RANGES,
  diagnose,
  diagnoseBusy,
  diagnoseCopy,
  diagnoseEnvText,
  diagnoseFlash,
  diagnoseLevelCls,
  diagnoseMark,
  diagnoseMarkCls,
  diagnoseRefresh,
  diagnoseRestCount,
  diagnoseShown,
  diagnoseSummary,
  dsh,
  dshAutoDir,
  dshAutoRefresh,
  dshBackupCreate,
  dshBackupFlash,
  dshBackupFolds,
  dshBackupReasonText,
  dshBackupRefresh,
  dshBackupRestore,
  dshBackupTime,
  dshBackupToggleList,
  dshBackups,
  dshBusy,
  dshClearLog,
  dshConfirm,
  dshCopyLog,
  dshCopyUrl,
  dshCurText,
  dshDeleteConfirm,
  dshDeleteSnapshot,
  dshDo,
  dshDump,
  dshDumpBusy,
  dshDumpChangedNote,
  dshDumpCopy,
  dshDumpDiffText,
  dshDumpEntryLabel,
  dshDumpFlash,
  dshDumpLayerCls,
  dshDumpLayerKindText,
  dshDumpRefresh,
  dshDumpSummary,
  dshExportBusy,
  dshExportCreate,
  dshExportFlash,
  dshExportInfo,
  dshExportLastPath,
  dshExportRefresh,
  dshExportReveal,
  dshExportSetCred,
  dshExportSetNoMod,
  dshExportSize,
  dshExportSummary,
  dshFlash,
  dshFolds,
  dshHasNotes,
  dshHasUpdateTip,
  dshIsolate,
  dshIsolateActionText,
  dshIsolateAll,
  dshIsolateBusy,
  dshIsolateConfirm,
  dshIsolateFlash,
  dshIsolateFolds,
  dshIsolateFoldsToggleHelp,
  dshIsolateFoldsToggleList,
  dshIsolateGroupBy,
  dshIsolateGroupCount,
  dshIsolateGroups,
  dshIsolateNoneDisabled,
  dshIsolatePicked,
  dshIsolatePlan,
  dshIsolatePlanCancel,
  dshIsolatePreview,
  dshIsolateRefresh,
  dshIsolateSetGroupBy,
  dshIsolateSubLevels,
  dshIsolateSummary,
  dshIsolateTierFolds,
  dshIsolateTogglePick,
  dshIsolateToggleTier,
  dshKeepBusy,
  dshKeepDraft,
  dshKeepDraftInput,
  dshLatestLabel,
  dshLatestText,
  dshLoadNotes,
  dshLocatePrefix,
  dshLogOpen,
  setDshLogEl,
  dshLogToggle,
  dshMaintain,
  dshMarket,
  dshMarketActionLabel,
  dshMarketAllowBuilds,
  dshMarketBaseVer,
  dshMarketBusy,
  dshMarketCatExpand,
  dshMarketCategory,
  dshMarketCategoryCount,
  dshMarketCategorySplit,
  dshMarketCategoryText,
  dshMarketCheckCompat,
  dshMarketCheckLatestPage,
  dshMarketCompatChecking,
  dshMarketCompatClass,
  dshMarketCompatCount,
  dshMarketCompatOf,
  dshMarketCompatTagText,
  dshMarketCompatTip,
  dshMarketCompatable,
  dshMarketConfirm,
  dshMarketElapsedText,
  dshMarketExactable,
  dshMarketFlash,
  dshMarketFolds,
  dshMarketForcePlan,
  dshMarketHasUpdate,
  dshMarketHitAt,
  dshMarketInstalledFold,
  dshMarketInstalledList,
  dshMarketInstalledNoteMap,
  dshMarketInstalledSummary,
  dshMarketKeyword,
  dshMarketLastCmd,
  dshMarketLatestBusy,
  dshMarketLatestOf,
  dshMarketLatestStales,
  dshMarketLatestSummary,
  dshMarketLatestTargets,
  dshMarketLatestText,
  dshMarketLatestTip,
  dshMarketPlainDep,
  dshMarketPlainDepTip,
  dshMarketList,
  dshMarketLoad,
  dshMarketLoaded,
  dshMarketLogTail,
  dshMarketOfficialText,
  dshMarketOnlyCompat,
  dshMarketOnlyUpdate,
  dshMarketPageCount,
  dshMarketPageItems,
  dshMarketPageList,
  dshMarketPageNo,
  dshMarketPending,
  dshMarketPhaseText,
  dshMarketPickSort,
  dshMarketPinText,
  dshMarketPing,
  dshMarketPingBusy,
  dshMarketPingOf,
  dshMarketPingRun,
  dshMarketPlan,
  dshMarketPlanCancel,
  dshMarketPreviewInstall,
  dshMarketPreviewInstallExact,
  dshMarketPreviewUninstall,
  dshMarketRefreshStatus,
  dshMarketRetry,
  dshMarketRetryNow,
  dshMarketReveal,
  dshMarketRevealed,
  dshMarketDismissRetry,
  dshMarketDismissBuilds,
  dshMarketToggleFold,
  dshMarketToggleInstalledFold,
  dshMarketToggleCatExpand,
  dshMarketPickCategory,
  dshMarketSetKeyword,
  dshMarketSetState,
  dshMarketToggleOnlyUpdate,
  dshMarketToggleOnlyCompat,
  dshMarketPageTo,
  setDshMarketLogEl,
  dshMarketSort,
  dshMarketSortDesc,
  dshMarketSortLabel,
  dshMarketSortTip,
  dshMarketSourceShort,
  dshMarketSourceText,
  dshMarketState,
  dshMarketStatus,
  dshMarketStatusBusy,
  dshMarketSummary,
  dshMarketTicking,
  dshMarketUpdateCount,
  dshMarketUpdateTip,
  dshMarketUseFastest,
  dshMarketVersionText,
  dshNodeText,
  dshNotes,
  dshNotesFresh,
  dshNotesLatest,
  dshNotesOk,
  dshNotesRow,
  dshNotesSummary,
  dshOpenPage,
  dshPatchFlash,
  dshPatchPending,
  dshPatchProfile,
  dshPatchToggle,
  dshPickDir,
  dshPruneNow,
  dshQueryFailed,
  dshQueryVersions,
  dshRenameCancel,
  dshRenameFor,
  dshRenameSave,
  dshRenameStart,
  dshRenameText,
  dshRenameTextInput,
  dshRestartNow,
  dshRestoreConfirm,
  dshResult,
  dshSaveKeep,
  dshSetPort,
  dshStateText,
  dshStatus,
  dshToggleAdvanced,
  dshToggleAutoRefresh,
  dshToggleHelp,
  dshToggleKnownGood,
  dshToggleNotes,
  dshConfirmCancel,
  dshToggleTrouble,
  dshToggleVersions,
  dshUsage,
  dshUsageBarHeight,
  dshUsageBusy,
  dshUsageClearCache,
  dshUsageDays,
  dshUsageFlash,
  dshUsageLabelEvery,
  dshUsageModels,
  dshUsageRange,
  dshUsageRefresh,
  dshUsageSourceText,
  dshValueFlash,
  dshVerMismatch,
  dshVersionOptions,
  dshVersionsQueried,
  dshWebHint,
  fmtDshBalanceAmount,
  fmtDshBalanceAt,
  fmtDshCost
} = useDsh({ services, cfg, patchCfg, activeTab, DEFAULT_DSH_PORT, useFlash, usePolling, devStatsLoaded })

// —— Codex 本地会话统计 ——
// 数据来自 ~/.codex/sessions 下的 rollout JSONL（Codex CLI 自己写的明文日志），
// 纯本地读取，不需要 API Key，也不发任何网络请求。
// 卡片本体在 CodexView.vue；跨卡共享的窗口展示函数与倒计时心跳整域已沉到
// composables/useCodexWindows.ts（P2 设置页去枢纽化），构造点在 models 之后（watch 会立刻求值 source）。

// —— 检查更新 ——
// 版本号 / 检查中 / 结果 / 提示语与 doCheckUpdate 整域已沉到 composables/useUpdateCheck.ts
// （P2 设置页去枢纽化）：宿主能力按 getVersion / checkUpdate 两个函数注入，不传整个 services。
const { appVersion, updateChecking, updateResult, updateMsg, hasUpdate, loadVersion, doCheckUpdate } = useUpdateCheck({
  getVersion: () => services.getVersion?.(),
  checkUpdate: (force) => services.checkUpdate?.(force),
})

// —— 用量趋势 ——
// 卡片本体（区间切换 / 图表 / 本月汇总 / 明细 / 额度 / 模型占比 / 校准）都在 UsageView.vue；
// 父级保留的账本快照与刷新入口整域已沉到 composables/useUsageHistory.ts（P2 设置页去枢纽化），
// 宿主能力按 getUsageHistory 函数注入，保留天数走 getter（读 cfg 实时值）。
const { usageViewRef, usageHistory, usageCurrency, fmtMoney, hhmm, refreshHistory, refreshTodayModels } = useUsageHistory({
  getHistoryKeepDays: () => cfg.historyKeepDays,
  getUsageHistory: (days) => services.getUsageHistory?.(days),
})

// —— 多厂商模型（余额 / 额度） ——
// 列表第一行是内置 DeepSeek（余额走原有链路，不可编辑/删除），其余来自 config.models。
// 余额与额度是宿主的运行时快照（whale:models），不进配置也不进备份，所以每次都要现取。
// 快照 / 配置清单 / 主显示 id / 模板与上限整域已沉到 composables/useModelsSnapshot.ts
// （P2 设置页去枢纽化）：宿主能力按 getModels / getModelsConfig / getModelTemplates 三个函数注入。
const { models, modelConfigs, modelsMainId, modelTpls, modelMax, reloadModels, onModelsMainChange, loadModelTemplates } = useModelsSnapshot({
  getModels: () => services.getModels?.(),
  getModelsConfig: () => services.getModelsConfig?.(),
  getModelTemplates: () => services.getModelTemplates?.(),
})
// Codex 订阅窗口的展示函数与重置倒计时心跳整域已沉到 composables/useCodexWindows.ts（P2）：
// 必须放在 models 之后构造 —— 域内 watch 创建时会立刻求值 source，提前会踩 const 的 TDZ。
const { onCodexWindows, codexWinText, stopCodexTick } = useCodexWindows({
  hasCodexModels: () => models.value.some((m) => m.kind === 'codex' && !!m.codexWindows),
})
// —— 挂件大小（缩放档位） ——
// 三枚同值常量（MIN_SCALE / MAX_SCALE / SCALE_STEPS）、档位↔倍率换算与两个落 cfg 的动作
// 整域已沉到 composables/useWidgetScale.ts（P2 设置页去枢纽化）：
// 原段落的「唯一刻度」「拖动中不推实时缩放」注释与踩坑结论都随代码搬进该文件头。
// 常量值仍在本文件被 applyConfig 回填（snapScale / scaleToNum）与模板 :scale-steps 使用，故从域文件具名 import。
// patchCfg 是下方 `function` 声明（会被提升），传箭头转发即可 —— 不在构造期取它的值，避免以后改成 const 时撞 TDZ
const { onScaleNumLive, onScaleCommit } = useWidgetScale({
  cfg: () => cfg,
  patchCfg: (p) => patchCfg(p),
})
// —— 配置写入（patchCfg / 失败条 / 重试） ——
// 整段已沉到 composables/useConfigPatch.ts（P2 设置页去枢纽化）：
// 「为什么失败要重试一次」「为什么失败后要回读 applyConfig」等结论都随代码搬进该文件头。
// 构造点在 cfg 声明之后（见上方「配置保存回执」段），早于所有按值注入 patchCfg 的域。
// —— 调试工具（config.debugTools 默认关，只在「开发者」Tab 且开关打开时渲染）——
// composables/useDebugSelfCheck（结果由本层持有，切 Tab 回来还在），父级只转交调用。
const dbg = useDebugSelfCheck(services)
// 整张卡只在 uTools 开发模式下存在（v1.18）：打包版用户看到「注入旧数据」这类会真写库的按钮，
// 除了困惑没有任何用处，误点还会污染专注 / 待办数据。故开发模式下才渲染，打包版连 DOM 都没有。
// services.isDev 在宿主里现取 utools.isDev()，不要缓存成一次性常量 —— 设置页窗口可能跨模式复用。
const devMode = computed(() => {
  try { return !!services.isDev?.() } catch (err) { return false }
})
// patchCfg / retrySaveCfg 的实现见上方「配置保存回执」段的 useConfigPatch 构造
// —— 自定义音效（按压/释放两段 + 四类提醒各一组，文件复制进本地数据目录） ——
// 状态与「导入 → 裁剪 → 试听 → 删除」闭环已沉到 composables/useSounds.ts（P2 设置页去枢纽化）。
// 三个外部触点由这里注入：宿主服务、试听音量（cfg.vol）、删除后通知资产页重拉（bumpAssetRev）。
const {
  soundsMeta, soundData, soundTrim, soundsSharedMeta, soundFlash,
  soundLabel, refreshSounds, onSharedSoundsMeta, stopPreviewSound,
  doPreviewSound, doPreviewBuiltinSound, doPreviewSharedSound,
  doImportSound, onSoundTrimConfirm, doRemoveSound,
} = useSounds({ cfg, services: () => services, bumpAssetRev })
// 用量模式 / 自定义单价 / 账本保留天数的写入口（都落盘并立即重拉），
// 已沉到 composables/useTokenPrice.ts（P2 设置页去枢纽化）。
// 三个同值常量仍留在本文件：scripts/check-shared.mjs 从 App.vue 抠取比对，搬走要同步改路径。
const { onUsageModeChange, onTokenPriceChange, addPriceModel, removePriceModel, onHistoryKeepChange } =
  useTokenPriceActions({
    cfg,
    patchCfg,
    refreshHistory,
    refreshTodayModels,
    priceModelMax: PRICE_MODEL_MAX,
    tokenPriceDefault: TOKEN_PRICE_DEFAULT,
    historyKeep: HISTORY_KEEP,
  })

// —— 自定义挂件形象画廊（多张图片，复制进本地数据目录） ——
// 状态与「导入 → 裁剪 → 使用 / 随机 / 排序 / 删除 / 参与随机」整条闭环已沉到
// composables/useSkinGallery.ts（P2 设置页去枢纽化）。
// 外部触点由这里注入：宿主服务、cfg / patchCfg、资产页重拉信号 bumpAssetRev、内置形象常量。
const {
  skinGallery, skinMeta, skinPicked, pickedSkinned, skinFlash, thumbBroken, skinHintOpen,
  skinCrop, skinImportBusy, refreshSkin, doBatchRandom, doImportSkin, onSkinCropConfirm,
  doRandomSkin, onToggleIncludeBuiltin, doUseSkin, pickSkin, doUseSkinPick, doUsePicked,
  doPinPicked, doBottomPicked, doRemovePicked, applyPickedRandom, doMoveSkins,
  doRemoveSkins, doRemoveSkin, makeThumb,
} = useSkinGallery({
  services: () => services,
  cfg,
  patchCfg,
  bumpAssetRev,
  sharedSkinThumbDataUrl,
  builtinSkins: BUILTIN_SKINS,
  defaultSkin: DEFAULT_SKIN,
})

// —— 自定义气泡图 + 素材总览 / 清除 ——
// 已沉到 composables/useAssetLibrary.ts（P2 设置页去枢纽化）。
// 外部触点由这里注入：宿主服务、cfg / patchCfg、形象与音效两域的状态与刷新入口、
// 媒体重拉信号（mediaRefreshTick 在本文件后面才声明，故按回调注入）、默认形象常量。
const {
  bubbleItems, bubbleFlash, refreshBubbles, doImportBubble, doRemoveBubble,
  hasAssets, skinUnused, soundUnused, doClearAssets, doClearUnused,
} = useAssetLibrary({
  services: () => services,
  cfg,
  patchCfg,
  makeThumb,
  skinMeta,
  skinGallery,
  skinPicked,
  skinFlash,
  refreshSkin,
  soundsMeta,
  soundFlash,
  refreshSounds,
  bumpAssetRev,
  onMediaChanged: () => bgLayerRef.value?.onMediaChanged(),
  bumpMediaRefresh: () => { mediaRefreshTick.value++ },
  defaultSkin: DEFAULT_SKIN,
})

// —— 「资源」Tab 素材包 / 下载进度（模板已迁至 AssetsView.vue；此处保留被其它域共用的部分） ——
const assetsBusy = ref(false)
// 背景/片头媒体列表的外部刷新信号（清除数据、概览清空时自增；AssetsView 据此重拉）
const mediaRefreshTick = ref(0)
// 「展开形象卡」指令计数器：AssetsView 内部 watch 它自增即展开（折叠态是本组件私有，父级改不了）
const browseSkinsTick = ref(0)
// 同上，素材类信号（父级清音效槽位 / 删形象 / 清空全部素材后让 AssetsView 重拉清单与「已下载」态）
const assetRev = ref(0)
function bumpAssetRev() { assetRev.value++ }

// 皮肤包 / 共享素材的清单随「形象」卡下沉到 AssetsView（它自己拉并渲染下载态），此处不留镜像副本

// —— 共享素材（角色图 36 张 + 音效库 45 个，上游 QQ 群素材，挂 Release 按需下） ——
// v1.9.0 起与「可下载的内置形象」同一套单张下载：点缩略图只下这一张（走 raw 直链），
// 顶上按钮才逐张串行补齐。不再有「点任意一张 = 下整包」的语义。
// 缩略图路径（sharedSkinThumb）与「读成 data URL」（fetchAsDataUrl）已收进 utils/format.ts。
// 为什么必须由设置页给宿主 data URL：宿主（preload）定位不到插件目录 —— 它只有 utools.getPath('userData')，
// 而相对路径 './resources/...' 只有渲染进程能解析。不给的话下载回来的共享角色没有缩略图，
// 画廊只能回落读原图（0.9~2.7MB 一张），很快耗光 listSkins 的 8MB 回落预算，后面全显示「无预览」。
function sharedSkinThumbDataUrl(id: string) {
  return fetchAsDataUrl(sharedSkinThumb(id))
}

// —— 共享音效库（45 个，与共享角色同一个包来源，但落 sounds 的 shared 槽位） ——
// shared 是「素材池」，不直接参与实播 —— 用户在下面从池子里「选用」到某个实播槽位才生效，
// 否则一装几十段、把原本选好的音效挤掉。
// 库清单由 AssetsView 自己 listSharedSounds 拉（点开卡片时才拉），父级不再持副本

// 保存凭据草稿 / 保存 / 测试连接已随「数据」Tab 的凭据卡迁进 views/CredentialsView.vue；
// 首次运行引导用的是同一份实现，这里经模板 ref 调它的 saveDraft / test（即 defineExpose 暴露的方法）

// —— 首次运行引导 ——
// 弹层状态与「存 / 测 / 跳过 / 重开 / 去挑形象」整段已沉到 composables/useFirstRunGuide.ts
// （P2 设置页去枢纽化）。保存与测试复用「数据」Tab 凭据卡的 defineExpose，故经模板 ref 注入；
// 收尾要切 Tab、开卡级折叠，故 activeTab / credentialsFold 一并注入。
const {
  guideSecretView, guideFlash, guideSaving, showGuide, guideReopen, guideSaved,
  onGuideSave, onGuideTest, onGuideSkip, onGuideReopen, onGuideBrowseSkins,
} = useFirstRunGuide({
  services: () => services,
  cfg,
  patchCfg,
  credentialsRef,
  credentialsFold,
  activeTab,
  clearSearch,
  browseSkinsTick,
})

// —— 帮助类动作（复制指令名 / 新增快捷键 / 打开文档链接 / 打开系统动画设置） ——
// 四处实现已沉到 composables/useHelpActions.ts（P2 设置页去枢纽化）；
// 回执统一写 widgetFlash（与挂件显隐共用同一个消息槽）。
const { copyHotkeyCmd, addHotkey, openDoc, openSystemAnimationSettings } = useHelpActions({
  services: () => services,
  widgetFlash,
})

// 用宿主返回的配置回填设置页各开关（首次进入与挂件菜单改动后的同步都走这里）
// —— 配置回填 ——
// 整段已沉到 composables/useConfigApply.ts（P2 设置页去枢纽化）。
// 同值常量按 bundle 注入：它们留在本文件供 scripts/check-shared.mjs 抠取比对。
const { applyConfig } = useConfigApply({
  cfg,
  applyUtoolsDark,
  applyBg,
  reloadModels,
  notifyViewRef,
  consts: {
    LOW_ALERT_DEFAULT, LEGACY_BUILTIN_SKINS, DEFAULT_SKIN,
    TIMER_LONG_BREAK_DEFAULT, TIMER_LONG_EVERY_DEFAULT, TIMER_PRESETS_DEFAULT,
    OFFWORK_DEFAULTS, SCROLL_GAP_DEFAULT, SNAP_RATIO_DEFAULT,
    TOKEN_PRICE_DEFAULT, HISTORY_KEEP, DEFAULT_DSH_PORT,
  },
})

// —— 清除数据 / 恢复备份后的回显刷新 ——
// 两个入口已沉到 composables/useDataReset.ts（P2 设置页去枢纽化）；
// 动作本体（勾选、二次确认、导出、读取）仍在 PrivacyView / BackupView。
// 构造点必须在 applyConfig 之后：这里按值传它，提前会踩 TDZ。
const { onDataCleared, onBackupApplied } = useDataReset({
  services: () => services,
  applyConfig,
  credentialsRef,
  bgLayerRef,
  mediaRefreshTick,
  usageHistory,
  refreshHistory,
  refreshSounds,
  refreshSkin,
  refreshBubbles,
})

// —— 任务栏状态（宿主实时识别；本页每 2s 同步一次，用来展示现在是隐藏还是显示） ——
// 状态与文案已沉到 composables/useTaskbarState.ts（P2 设置页去枢纽化）；
// 轮询仍由下面的 taskbarPolling 与挂件显隐同频驱动。
const { taskbarSync, taskbarText } = useTaskbarState({ services: () => services })
// 挂件可见性同步（宿主实时判定：窗口不存在 → false；存在但被 uTools 连带 hide → false）。
// ⚠️ 必须「反复同步」而不是挂载时读一次：插件进入时宿主是先让设置页挂载、再在 onPluginEnter
//    里 createBrowserWindow，挂载那一刻挂件窗口往往还没建出来 —— 一次性读取会永久停在 false，
//    按压气泡卡就会一直显示「挂件还没显示」、试播按钮永久灰掉（真机复现）。挂件也可能被
//    全局快捷键 / 挂件菜单 / uTools 主窗隐藏等方式改变显隐，本页收不到任何通知。
//    故与任务栏状态同频（2s）轮询，并在一键显示/隐藏时先乐观置位、由下一轮轮询校正。
// 具体的读取与置位见 composables/useWidgetWindow.ts 的 widgetVisibleSync（随下面的 2s 轮询一起调）
// 任务栏状态每 2s 同步一次（immediate：启动时先同步一次，不必等第一个间隔）
const taskbarPolling = usePolling(() => { taskbarSync(); widgetVisibleSync() }, 2000, true)

// 卡片导航（挂件菜单深链 + 设置页内跨卡链接）与回窗刷新整段已沉到
// composables/useAppNavigation.ts：订阅仍由 useAppLifecycle 挂（卡片是 v-if 的，订阅必须留在常驻层）。
const { onBubbleNavigate, onWindowActive } = useAppNavigation({
  activeTab,
  clearSearch,
  scrollToCard,
  refreshHistory,
  refreshTodayModels,
  reloadModels,
  dshStatus,
  refreshStaleDevCards,
  taskbarSync,
  widgetVisibleSync,
})

// 回窗时「已读过但已过期」的开发者卡重读逻辑见 composables/useDevCards.ts 的 refreshStaleDevCards
// （判据 / 为什么排除 dshMarket / 只重读读过的卡，注释都在那里）

// —— 生命周期（启动顺序 / 卸载清理） ——
// 整段已沉到 composables/useAppLifecycle.ts（App 有行数棘轮）：首帧只做轻量同步读，
// 读盘 / base64 类重活挪到 rAF 之后，更新检查与首次引导最后弹；卸载清理同处。
useAppLifecycle({
  services,
  applyConfig,
  bootIntroAutoPlayed,
  onBubbleNavigate,
  widgetVisibleSync,
  checkWidgetError,
  loadVersion,
  taskbarPolling,
  onWindowActive,
  onSettingsKeydown,
  refreshHistory,
  refreshTodayModels,
  loadModelTemplates,
  reloadModels,
  cfg,
  refreshSounds,
  refreshBubbles,
  refreshSkin,
  doCheckUpdate,
  revealBootIntroPendingPage,
  guideReopen,
  guideSaved,
  showGuide,
  maybePlayBootIntro,
  stopCodexTick,
  finishBootIntro, hostMissingTip: hostMissingTip(services), widgetFlash,
})
</script>

<template>
  <div class="page">
    <!-- 背景层（内置视频 / 自定义媒体）：DOM 与样式在 components/BgLayer.vue 与 app.css -->
    <BgLayer
      ref="bgLayerRef"
      :cfg="cfg"
      :services="services"
      @tune="(v) => onBgTune({ bgScrim: v })"
    />
    <h1>🐳 小鲸鱼余额挂件</h1>
    <p class="sub">桌面透明置顶小窗 · 显示 DeepSeek 余额</p>

    <!-- 顶部 Tab：一次只显示一组卡片；Ctrl+1..7 直达第 N 组、Alt+←/→ 切相邻组（见 onSettingsKeydown） -->
    <nav class="tab-bar" ref="tabBarEl" aria-label="设置分组">
      <div class="tab-row">
        <button v-for="(t, i) in visibleTabs" :key="t.key" type="button" class="tab"
                :class="{ 'tab-on': !searchActive && activeTab === t.key }"
                :aria-current="!searchActive && activeTab === t.key ? 'page' : undefined"
                :title="`${t.label}（快捷键 Ctrl+${i + 1}）`"
                @click="onTabClick(t.key)">{{ t.label }}</button>
        <!-- 自定义显示管理入口：齿轮 + 文字（纯图标用户看不出这是什么，历史反馈里被当成"设置"）
             放在 Tab 行末尾，与分组标签同一行，不额外占一行。
             极简模式下不显示：它管的是分组 / 卡片的勾选，而那些此刻已被极简挡掉，勾了也看不见 -->
        <button v-if="!liteOn" type="button" class="display-manager-btn" @click="showDisplayManager = true" title="管理显示内容：隐藏分组 / 卡片、调整分组顺序">⚙ 显示管理</button>
      </div>
      <!-- 卡片搜索：输入即跨 Tab 过滤出命中的卡片（见 SEARCH_INDEX）。清空 / Esc 回到正常 Tab 视图；
           Ctrl+K 直接聚焦这里（不用先找输入框） -->
      <div class="search-row">
        <input ref="searchInputEl" class="search-input" type="search" v-model="searchQuery"
               placeholder="搜索设置项（如：穿透 / 音效 / 备份 / dsh）" title="聚焦搜索（Ctrl+K）"
               @keydown.esc="!isImeComposing($event) && clearSearch()" />
        <button v-if="searchActive" class="search-clear utils-btn utils-secondary" type="button" @click="clearSearch">清除</button>
      </div>
    </nav>

    <!-- 配置没保存上：整条常驻、可点重试。放在所有回执之前、且不跟随 Tab 切换消失 ——
         它描述的是「你刚才那下没落盘」，属全局状态，不该只在外观 Tab 才看得见 -->
    <p v-if="saveFail.msg" class="save-fail" role="alert">
      <span class="save-fail-text">{{ saveFail.msg }}</span>
      <button type="button" class="utils-btn utils-secondary save-fail-retry"
              :disabled="saveFail.retrying" @click="retrySaveCfg">{{ saveFail.retrying ? '正在重试…' : '重试' }}</button>
      <button type="button" class="link-btn save-fail-close" title="先不管（下次改设置失败会再出现）"
              @click="saveFail.msg = ''; saveFail.patch = null">忽略</button>
    </p>

    <!-- 置顶作用域（.pin-scope）：包住「Tab 描述 + 全部卡片」。它是卡片搬动的作用域 ——
         syncPinned() 只在这里面查卡片、搬节点，组外的东西一概不碰。
         置顶区标题也在这里：由 syncPinned() 搬到组首（搬的是卡片的根节点，不碰子组件内部）。 -->
    <div class="pin-scope" ref="pinScopeEl">
      <p class="tab-desc">
        <!-- 显示管理的回执优先占用这一行：隐藏当前分组后必须让用户看见"跳到哪去了"，
             否则只看到页面自己换了一组，像是点坏了 -->
        <span v-if="displayFlash.msg" :class="{ 'desc-err': displayFlash.err }">{{ displayFlash.msg }}</span>
        <template v-else-if="searchActive">
          {{ searchHits.length ? `找到 ${searchHits.length} 张卡片（跨分组）` : '没有匹配的卡片，换个关键词试试' }}
        </template>
        <template v-else>{{ activeTabDesc }}</template>
      </p>

      <!-- 搜索结果为空时的指引：搜索是跨组过滤，匹配不到任何卡的可见文本 -->
      <p v-if="searchActive && !searchHits.length" class="card search-empty">
        没找到含「{{ searchQuery.trim() }}」的卡片。搜索匹配卡片标题与关键词（含同义词），
        试试更短的词，如「形象」「用量」「通知」「hosts」。
      </p>
      <!-- 搜索态下每张命中卡标出「本来在哪一组」，点标签直接滚到那张卡（命中卡按索引顺序渲染、不带分组名会找不到北） -->
      <div v-if="searchActive && searchHits.length" class="search-hits">
        <button v-for="k in searchHits" :key="k" type="button" class="search-hit-tag" :class="{ hidden: isCardHidden(k) }" @click="isCardHidden(k) ? unhideCard(k) : scrollToCard(k)">
          {{ cardTabLabel(k) }} · {{ SEARCH_INDEX[k].label }}
          <span v-if="isCardHidden(k)" class="hidden-badge">（已隐藏）</span>
        </button>
      </div>

      <!-- 置顶区标题：位置由 CSS order 顶到置顶卡块之前（见 .pin-scope 的样式注释），
           不搬 DOM —— v-if 节点被搬离锚点会让 Vue 在切 Tab 时丢节点 -->
      <p v-if="!searchActive && pinnedInTab.length" class="pin-head">
        📌 置顶 · {{ pinnedInTab.map((k) => SEARCH_INDEX[k]?.label).join(' · ') }}
      </p>

    <!-- [数据] 凭据：填一次就不动，默认收起。整卡（草稿 / 脱敏视图 / 测试结果 / 两段教程）
         已下沉到 CredentialsView.vue；卡内显隐仍由本层的 cardOn 控，卡头的展开态在组件内。
         首次运行引导复用同一份「存 / 测」，父级经 credentialsRef 调它的 defineExpose。
         初始展开态从父级 useFold('credentials') 取，卡片级默认展开 / 记忆开关仍归那套单例管 -->
    <CredentialsView v-if="cardOn('data', 'credentials')"
                     ref="credentialsRef"
                     :class="cardCls('credentials')"
                     :services="services"
                     :open="credentialsFold.open" @toggle-open="credentialsFold.open = $event"
                     @open-doc="openDoc" />

    <!-- [外观] 挂件外观 + 设置页视觉：两张可独立命中 / 置顶的卡在 LookView 内，
         故整个块不加 v-if，显隐逐卡按 cardOn('look', key) 判定（与 AssetsView 同款）
         挂件外观 = 大小 / 形象 / 气泡（主题 · 峰谷文案 · 开关）/ 音效（开关 · 音色 · 音量）。
         素材的「导入 / 删除 / 试听 / 素材包」都在「资源」页，这里只选「用哪个」——
         所以素材说明统一放在卡片开头一句，各设置项下面只留「当前用的是什么」的状态 -->
    <LookView v-if="cardOn('look', 'look') || cardOn('look', 'pageVisual')"
              :cfg="cfg"
              :card-on="cardOn"
              :pinned="pinnedCards"
              :search-active="searchActive"
              :services="services"
              :builtin-skins="BUILTIN_SKINS"
              :skin-meta="skinMeta"
              :skin-gallery="skinGallery"
              :skin-unused="skinUnused"
              :skin-flash="skinFlash"
              :asset-size="assetSize"
              :sounds-meta="soundsMeta"
              :sound-label="soundLabel"
              :sound-unused="soundUnused"
              :scale-steps="SCALE_STEPS"
              :builtin-sound-sets="BUILTIN_SOUND_FILES"
              :bg-media-paused="cfg.bgMode === 'custom' ? (bgLayerRef?.customPaused ?? false) : (bgLayerRef?.paused ?? true)"
              :bg-media-is-video="cfg.bgMode === 'custom' ? bgLayerRef?.customKind === 'video' : cfg.bgMode === 'video'"
              :bg-media-error="cfg.bgMode === 'custom' ? (bgLayerRef?.customError || '') : (bgLayerRef?.error || '')"
              :boot-intro-auto-played="bootIntroAutoPlayed"
              @patch="patchCfg"
              @scale-num-live="onScaleNumLive"
              @scale-commit="onScaleCommit"
              @random-skin="doRandomSkin"
              @toggle-include-builtin="onToggleIncludeBuiltin"
              @preview-builtin-sound="doPreviewBuiltinSound"
              @bg-video-updated="bgLayerRef?.onBgVideoUpdated()"
              @bg-media-play="bgLayerRef?.playCurrentBgMedia()"
              @bg-media-pause="bgLayerRef?.pauseCurrentBgMedia()"
              @bg-auto-tune="bgLayerRef?.autoTuneBgMedia()"
              @bg-tune="onBgTune"
              @preview-boot-intro="playBootIntroPreview"
              @boot-intro-clean-change="onBootIntroCleanChange"
              @open-system-animation-settings="openSystemAnimationSettings"
              @go-assets="goAssetsTab"
              @ui-mode-change="onUiModeChange" />

    <!-- [外观] 按压气泡（自定义泡泡）：点小鲸鱼时按顺序弹的泡泡队列。
         挂在「挂件外观」之下、与它同属 look 组（挂件菜单的「气泡设置」按钮按 target='bubble' 直达本卡）。
         卡内是独立整块（队列 + 泡 + 行 + 模块四层），故单独成组件，不塞进 LookView -->
    <BubbleView v-if="cardOn('look', 'bubbleCustom')"
                :class="cardCls('bubbleCustom')"
                :cfg="cfg"
                :widget-visible="widgetVisible"
                :widget-timer="widgetTimer"
                @patch="patchCfg" />

    <!-- [资源] 素材集中管理：概览（占用 / 清理 / 素材包）· 导入的形象 · 导入的音效 · 内置资源对照。
         与「挂件外观」分工：那边只选「用哪个」，这里管「导了什么、占多大、要不要删、换机器怎么带走」
         模板已迁至 AssetsView.vue：组件内含多张可独立命中的卡，故整个块不加 v-if，
         显隐由组件内部逐段按 cardOn('assets', key) 判定（传函数 prop，见下） -->
    <AssetsView
      :cfg="cfg"
      :card-on="cardOn"
      :pinned="pinnedCards"
      :search-active="searchActive"
      :services="services"
      :skin-gallery="skinGallery"
      :skin-meta="skinMeta"
      :skin-picked="skinPicked"
      :picked-skinned="pickedSkinned"
      :skin-flash="skinFlash"
      :thumb-broken="thumbBroken"
      :skin-hint-open="skinHintOpen"
      :sounds-meta="soundsMeta"
      :sound-data="soundData"
      :sound-flash="soundFlash"
      :bubble-items="bubbleItems"
      :bubble-flash="bubbleFlash"
      :has-assets="hasAssets"
      :skin-unused="skinUnused"
      :sound-unused="soundUnused"
      :assets-busy="assetsBusy"
      :skin-import-busy="skinImportBusy"
      :media-refresh-tick="mediaRefreshTick"
      :shared-skin-thumb-data-url="sharedSkinThumbDataUrl"
      :builtin-skins="BUILTIN_SKINS"
      :legacy-builtin-skins="LEGACY_BUILTIN_SKINS"
      :shared-skin-pack-skins="SHARED_SKIN_PACK_SKINS"
      :sounds-shared-meta="soundsSharedMeta"
      :browse-skins-tick="browseSkinsTick"
      @patch="patchCfg"
      @media-changed="bgLayerRef?.onMediaChanged()"
      @import-skin="doImportSkin"
      @use-skin="doUseSkin"
      @pick-skin="pickSkin"
      @use-skin-pick="doUseSkinPick"
      @remove-skin="doRemoveSkin"
      @remove-skins="doRemoveSkins"
      @use-picked="doUsePicked"
      @pin-picked="doPinPicked"
      @bottom-picked="doBottomPicked"
      @apply-picked-random="applyPickedRandom"
      @remove-picked="doRemovePicked"
      @batch-random="doBatchRandom"
      @move-skins="doMoveSkins"
      @random-skin="doRandomSkin"
      @toggle-include-builtin="onToggleIncludeBuiltin"
      @thumb-error="(k: string) => { thumbBroken[k] = true }"
      @preview-sound="doPreviewSound"
      @preview-shared-sound="doPreviewSharedSound"
      @import-sound="doImportSound"
      @remove-sound="doRemoveSound"
      @import-bubble="doImportBubble"
      @remove-bubble="doRemoveBubble"
      @clear-unused="doClearUnused"
      @clear-assets="doClearAssets"
      @clear-picked="skinPicked = []"
      @toggle-skin-hint="skinHintOpen = !skinHintOpen"
      @stop-preview="stopPreviewSound"
      @refresh-sounds="refreshSounds"
      @refresh-shared-sounds="bumpAssetRev"
      @shared-sounds-meta="onSharedSoundsMeta"
      :asset-rev="assetRev"
      @refresh-skin="refreshSkin"
      @refresh-bubbles="refreshBubbles"
    />

    <!-- [用量] 用量与账本：用量口径（记账 / 令牌）+ 趋势 + 明细 + 额度 + 校准。
         口径原先在「挂件行为」卡片里，与它影响的图表分家，现在挪到图表上方 -->
    <UsageView v-if="cardOn('usage', 'usage')" ref="usageViewRef"
               :class="cardCls('usage')"
               :cfg="cfg" :services="services"
               :usage-history="usageHistory" :usage-currency="usageCurrency"
               :fmt-money="fmtMoney" :hhmm="hhmm" :is-ime-composing="isImeComposing"
               :history-keep="HISTORY_KEEP" :price-model-max="PRICE_MODEL_MAX"
               :token-price-default="TOKEN_PRICE_DEFAULT"
               @patch="patchCfg" @usage-mode-change="onUsageModeChange"
               @token-price-change="onTokenPriceChange" @history-keep-change="onHistoryKeepChange"
               @refresh="refreshHistory" @add-price-model="addPriceModel"
               @remove-price-model="removePriceModel" />

    <!-- [用量] 多厂商模型：注册表存配置、余额存运行时快照；挂件菜单里可切换主显示的是哪一个。
         放在「提醒与通知」之前：查余额 / 切主显示是高频动作，提醒是低频配置 -->
    <ModelsView v-if="cardOn('usage', 'models')"
                :class="cardCls('models')"
                :services="services" :models="models" :model-configs="modelConfigs"
                :models-main-id="modelsMainId" :model-tpls="modelTpls" :model-max="modelMax"
                :low-alert-default="LOW_ALERT_DEFAULT"
                :fmt-tokens="fmtTokens" :codex-win-text="codexWinText"
                @reload="reloadModels" @update:main-id="onModelsMainChange" />

    <!-- [用量] 提醒与通知：四类自动提醒（峰谷切换 / 低余额 / 今日预算 / 余额大幅波动）+ 通知渠道 + 提醒文案。
         原先开关挤在「挂件行为」那张 106 行的卡里、文案挂在「外观 → 文案」卡里，调一类提醒要跳两个 Tab，
         现在按「提醒」这个主题收成一张卡，文案作为卡内折叠。计时类配置已迁到下面的「计时」卡，
         「到点怎么提示」（留言 / 系统通知 / 气泡停留 / 邮件）归本卡 —— 那是一类提醒，不是计时参数 -->
    <NotifyView v-if="cardOn('usage', 'notify')" ref="notifyViewRef"
                :class="cardCls('notify')"
                :cfg="cfg" :services="services" :usage-currency="usageCurrency"
                :alert-sound-roles="ALERT_SOUND_ROLES" :sound-role-label="SOUND_ROLE_LABEL"
                @patch="patchCfg" @save-alerts="onSaveAlerts" />

    <!-- [用量] 待办与计时：待办清单在前，计时默认值沉底。
         子块仍各自带 data-search，显示管理 / 搜索 / 置顶键不变 -->
    <section v-if="cardOn('usage', 'timer') || cardOn('usage', 'focus')"
             class="card focus-timer-card"
             :class="{ 'card-pinned': isPinned('timer') || isPinned('focus') }">
      <div class="card-head">
        <h2 class="card-toggle" @click="focusTimerFold.open = !focusTimerFold.open">
          <span class="caret">{{ focusTimerFold.open ? '▾' : '▸' }}</span>{{ cardOn('usage', 'focus') ? '待办与计时' : '计时' }}
          <span v-if="!focusTimerFold.open" class="card-sum">{{ cardOn('usage', 'focus') ? (cardOn('usage', 'timer') ? '待办清单 · 计时设置' : '待办清单') : '默认时长 · 快捷 · 休息与番茄' }}</span>
        </h2>
      </div>
      <template v-if="focusTimerFold.open">
      <p v-if="cardOn('usage', 'focus')" class="hint">待办可直接开始计时，也可挂提醒；计时默认值在下方「计时设置」里调。</p>
      <FocusView v-if="cardOn('usage', 'focus')" class="card-embedded"
                 :cfg="cfg" :services="services" :is-ime-composing="isImeComposing"
                 :search-active="searchActive"
                 @patch="patchCfg" />
      <TimerView v-if="cardOn('usage', 'timer')" class="card-embedded"
                 :cfg="cfg"
                 :timer-presets-default="TIMER_PRESETS_DEFAULT"
                 :search-active="searchActive"
                 @patch="patchCfg" />
      </template>
    </section>

    <!-- [用量] 下班倒计时：占气泡首行（标题行），余额 / 今日已用照常；关闭时首行回到报时 / 余额（余额 / 专注 / 计时不受影响） -->
    <OffworkView
      v-if="cardOn('usage', 'offwork')"
      :class="cardCls('offwork')"
      :cfg="cfg"
      @patch="patchCfg" />

    <!-- [窗口] 挂件窗口：显隐、位置与窗口属性（使用说明 / 故障排查已挪到「帮助」组）。
         模板已迁至 WindowView.vue：widgetFlash / 显隐 / 复位 / 复制指令 / 新增快捷键
         都写与「使用帮助」卡共用的消息槽，故仍留在父级，这里用 emit 触发 -->
    <WindowView
      v-if="cardOn('window', 'window')"
      :class="cardCls('window')"
      :cfg="cfg"
      :services="services"
      :taskbar-text="taskbarText"
      :widget-flash="widgetFlash"
      :widget-visible="widgetVisible"
      @patch="patchCfg"
      @show-widget="showWidget"
      @hide-widget="hideWidget"
      @reset-pos="resetWidgetPos"
      @copy-cmd="copyHotkeyCmd"
      @add-hotkey="addHotkey"
    />
    <!-- [窗口] 挂件菜单（2026-11-29 从「挂件外观」卡拆出）：菜单按钮 + 「对话页」地址参数；穿透仍在窗口卡、快捷键仍在帮助卡 -->
    <MenuView v-if="cardOn('window', 'menu')" :class="cardCls('menu')" :cfg="cfg" @patch="patchCfg" />

    <!-- [帮助] 使用帮助：使用说明 / 快捷键绑定 / 挂件故障排查 / 挂件创建错误详情。
         模板已迁至 HelpView.vue：卡片折叠态与诊断日志入口内聚在组件内；挂件错误状态与
         checkWidgetError 由父级 onMounted / showWidget 驱动，「复制指令名 / 新增快捷键」
         与窗口卡共用父级消息槽，故按 props 收、emit 触发 -->
    <HelpView
      v-if="cardOn('help', 'help')"
      :class="cardCls('help')"
      :services="services" :cfg="cfg" @patch="patchCfg"
      :err-detail="errDetail"
      :err-flash="errFlash"
      @copy-cmd="copyHotkeyCmd"
      @add-hotkey="addHotkey"
      @guide-reopen="onGuideReopen"
      @check-widget-error="checkWidgetError"
      @copy-widget-error="copyWidgetError"
    />

    <!-- [数据] 备份与恢复。原先折在「数据与隐私」卡的 .fold 里，但「数据」组 desc 一直把它
         当并列的第三张卡来写（「凭据设置 · 清除数据 · 备份与恢复」），搜索索引里也没提它 ——
         即 desc 承诺是卡、实际是别人卡里的折叠。提升为独立卡，三者对齐；也更好找。
         卡内内容原样搬来，交互与状态（backupFlash 等）不变。
         放在「清除数据」之前：备份 / 恢复比销毁性操作常用，破坏性卡片沉底。 -->
    <BackupView v-if="cardOn('data', 'backup')" :class="cardCls('backup')" :services="services" @applied="onBackupApplied" />

    <!-- [数据] 数据与隐私：按项清除 + 备份与恢复 -->
    <!-- [数据] 数据与隐私：模板已迁至 PrivacyView.vue。清除动作与勾选项内聚在组件内，
         清除成功后的回显刷新（secrets / cfg / 账本 / 各素材卡片）读父级全局状态，故用 emit('cleared') 交回 -->
    <PrivacyView
      v-if="cardOn('data', 'privacy')"
      :class="cardCls('privacy')"
      :services="services"
      @cleared="onDataCleared"
    />

    <!-- [开发者] AI coding assistant（dsh）主控卡：整块搬进 views/DshMainCard.vue。
         状态与动作仍归 useDsh（父级还有非模板调用点），组件只渲染；卡头折叠态与日志 DOM 节点
         内收在组件里，日志节点经 setDshLogEl 回传给 useDsh 的「滚到底部」watch -->
    <DshMainCard
      :card-on="cardOn"
      :card-cls="cardCls"
      :dsh="dsh"
      :dsh-state-text="dshStateText"
      :dsh-busy="dshBusy"
      :dsh-flash="dshFlash"
      :dsh-value-flash="dshValueFlash"
      :dsh-confirm="dshConfirm"
      :dsh-has-update-tip="dshHasUpdateTip"
      :dsh-web-hint="dshWebHint"
      :dsh-version-options="dshVersionOptions"
      :dsh-auto-refresh="dshAutoRefresh"
      :dsh-cur-text="dshCurText"
      :dsh-latest-text="dshLatestText"
      :dsh-latest-label="dshLatestLabel"
      :dsh-ver-mismatch="dshVerMismatch"
      :dsh-query-failed="dshQueryFailed"
      :dsh-versions-queried="dshVersionsQueried"
      :dsh-node-text="dshNodeText"
      :dsh-notes="dshNotes"
      :dsh-notes-row="dshNotesRow"
      :dsh-notes-latest="dshNotesLatest"
      :dsh-notes-summary="dshNotesSummary"
      :dsh-notes-ok="dshNotesOk"
      :dsh-has-notes="dshHasNotes"
      :dsh-notes-fresh="dshNotesFresh"
      :dsh-folds="dshFolds"
      :dsh-log-open="dshLogOpen"
      :dsh-do="dshDo"
      :dsh-open-page="dshOpenPage"
      :dsh-toggle-auto-refresh="dshToggleAutoRefresh"
      :dsh-toggle-versions="dshToggleVersions"
      :dsh-toggle-notes="dshToggleNotes"
      :dsh-load-notes="dshLoadNotes"
      :dsh-query-versions="dshQueryVersions"
      :dsh-status="dshStatus"
      :dsh-locate-prefix="dshLocatePrefix"
      :dsh-copy-url="dshCopyUrl"
      :dsh-clear-log="dshClearLog"
      :dsh-copy-log="dshCopyLog"
      :dsh-toggle-trouble="dshToggleTrouble"
      :dsh-toggle-advanced="dshToggleAdvanced"
      :dsh-toggle-help="dshToggleHelp"
      :dsh-log-toggle="dshLogToggle"
      :dsh-confirm-cancel="dshConfirmCancel"
      :dsh-maintain="dshMaintain"
      :dsh-set-port="dshSetPort"
      :dsh-pick-dir="dshPickDir"
      :dsh-auto-dir="dshAutoDir"
      :open-doc="openDoc"
      :set-dsh-log-el="setDshLogEl"
      :patch-cfg="patchCfg"
      :cfg="cfg"
      :default-port="DEFAULT_DSH_PORT"
      :is-win="IS_WIN"
      v-model:result="dshResult"
    />
    <DshDiagnoseCard
      :card-on="cardOn"
      :card-cls="cardCls"
      :open="devFolds.diagnose"
      :loaded="devStatsLoaded.diagnose > 0"
      :toggle="() => toggleDevCard('diagnose')"
      :diagnose="diagnose"
      :diagnose-busy="diagnoseBusy"
      :diagnose-flash="diagnoseFlash"
      :diagnose-summary="diagnoseSummary"
      :diagnose-refresh="diagnoseRefresh"
      :diagnose-copy="diagnoseCopy"
      :diagnose-env-text="diagnoseEnvText"
      :diagnose-mark="diagnoseMark"
      :diagnose-mark-cls="diagnoseMarkCls"
      :diagnose-level-cls="diagnoseLevelCls"
      :diagnose-shown="diagnoseShown"
      :diagnose-rest-count="diagnoseRestCount"
    />
    <DshDumpCard
      :card-on="cardOn"
      :card-cls="cardCls"
      :open="devFolds.dshDump"
      :loaded="devStatsLoaded.dshDump > 0"
      :toggle="() => toggleDevCard('dshDump')"
      :dsh-dump="dshDump"
      :dsh-dump-busy="dshDumpBusy"
      :dsh-dump-flash="dshDumpFlash"
      :dsh-dump-summary="dshDumpSummary"
      :dsh-dump-refresh="dshDumpRefresh"
      :dsh-dump-copy="dshDumpCopy"
      :layer-cls="dshDumpLayerCls"
      :layer-kind-text="dshDumpLayerKindText"
      :diff-text="dshDumpDiffText"
      :entry-label="dshDumpEntryLabel"
      :changed-note="dshDumpChangedNote"
      :profile="DSH_DUMP_PROFILE"
    />
    <!-- [dsh] 全量导出：模板已迁至 views/DshExportCard.vue（P2 第二刀），状态仍在 useDsh，动作按 props 下传。 -->
    <DshExportCard
      :card-on="cardOn"
      :card-cls="cardCls"
      :open="devFolds.dshExport"
      :toggle="() => toggleDevCard('dshExport')"
      :dsh-export-info="dshExportInfo"
      :dsh-export-busy="dshExportBusy"
      :dsh-export-flash="dshExportFlash"
      :dsh-export-summary="dshExportSummary"
      :dsh-export-last-path="dshExportLastPath"
      :dsh-export-create="dshExportCreate"
      :dsh-export-refresh="dshExportRefresh"
      :dsh-export-reveal="dshExportReveal"
      :dsh-export-set-cred="dshExportSetCred"
      :dsh-export-set-no-mod="dshExportSetNoMod"
      :dsh-export-size="dshExportSize"
      :cred="!!cfg.dshExportCred"
      :no-mod="cfg.dshExportNoMod !== false"
    />
    <!-- [dsh] dsh 本地用量统计：模板已迁至 views/DshUsageCard.vue，档位 v-model 透传，档位常量与折叠态按 props 下传。 -->
    <DshUsageCard
      v-model:range="dshUsageRange"
      :card-on="cardOn"
      :card-cls="cardCls"
      :open="devFolds.dshUsage"
      :loaded="devStatsLoaded.dshUsage > 0"
      :toggle="() => toggleDevCard('dshUsage')"
      :dsh-usage="dshUsage"
      :dsh-usage-busy="dshUsageBusy"
      :dsh-usage-flash="dshUsageFlash"
      :dsh-usage-refresh="dshUsageRefresh"
      :dsh-usage-clear-cache="dshUsageClearCache"
      :dsh-usage-source-text="dshUsageSourceText"
      :dsh-usage-days="dshUsageDays"
      :dsh-usage-label-every="dshUsageLabelEvery"
      :dsh-usage-bar-height="dshUsageBarHeight"
      :dsh-usage-models="dshUsageModels"
      :fmt-dsh-cost="fmtDshCost"
      :fmt-dsh-balance-amount="fmtDshBalanceAmount"
      :fmt-dsh-balance-at="fmtDshBalanceAt"
      :ranges="DSH_USAGE_RANGES"
    />
    <!-- [dsh] 插件开关 / 批量隔离卡：整块搬进 views/DshIsolateCard.vue。
         候选清单 / 批量计划 / 快照管理全归 useDsh，组件只渲染；原先几处就地写折叠态与输入草稿的地方，
         已收敛成 useDsh 的动作函数（*Toggle* / *Input / *Cancel） -->
    <DshIsolateCard
      :card-on="cardOn"
      :card-cls="cardCls"
      :open="devFolds.dshIsolate"
      :loaded="!!devStatsLoaded.dshIsolate"
      :toggle="() => toggleDevCard('dshIsolate')"
      :dsh-isolate="dshIsolate"
      :dsh-isolate-flash="dshIsolateFlash"
      :dsh-isolate-busy="dshIsolateBusy"
      :dsh-isolate-folds="dshIsolateFolds"
      :dsh-isolate-summary="dshIsolateSummary"
      :dsh-isolate-picked="dshIsolatePicked"
      :dsh-isolate-groups="dshIsolateGroups"
      :dsh-isolate-tier-folds="dshIsolateTierFolds"
      :dsh-isolate-group-by="dshIsolateGroupBy"
      :dsh-isolate-plan="dshIsolatePlan"
      :dsh-patch-flash="dshPatchFlash"
      :dsh-patch-pending="dshPatchPending"
      :dsh-backups="dshBackups"
      :dsh-backup-flash="dshBackupFlash"
      :dsh-backup-folds="dshBackupFolds"
      :dsh-keep-draft="dshKeepDraft"
      :dsh-keep-busy="dshKeepBusy"
      :dsh-restore-confirm="dshRestoreConfirm"
      :dsh-rename-for="dshRenameFor"
      :dsh-rename-text="dshRenameText"
      :dsh-delete-confirm="dshDeleteConfirm"
      :max-batch="DSH_ISOLATE_MAX_BATCH"
      :is-ime-composing="isImeComposing"
      :dsh-isolate-refresh="dshIsolateRefresh"
      :dsh-backup-create="dshBackupCreate"
      :dsh-isolate-preview="dshIsolatePreview"
      :dsh-isolate-all="dshIsolateAll"
      :dsh-isolate-none-disabled="dshIsolateNoneDisabled"
      :dsh-isolate-toggle-pick="dshIsolateTogglePick"
      :dsh-isolate-set-group-by="dshIsolateSetGroupBy"
      :dsh-isolate-toggle-tier="dshIsolateToggleTier"
      :dsh-isolate-group-count="dshIsolateGroupCount"
      :dsh-isolate-sub-levels="dshIsolateSubLevels"
      :dsh-isolate-action-text="dshIsolateActionText"
      :dsh-isolate-confirm="dshIsolateConfirm"
      :dsh-isolate-plan-cancel="dshIsolatePlanCancel"
      :dsh-isolate-folds-toggle-list="dshIsolateFoldsToggleList"
      :dsh-isolate-folds-toggle-help="dshIsolateFoldsToggleHelp"
      :dsh-patch-toggle="dshPatchToggle"
      :dsh-backup-toggle-list="dshBackupToggleList"
      :dsh-keep-draft-input="dshKeepDraftInput"
      :dsh-save-keep="dshSaveKeep"
      :dsh-prune-now="dshPruneNow"
      :dsh-backup-time="dshBackupTime"
      :dsh-backup-reason-text="dshBackupReasonText"
      :dsh-backup-restore="dshBackupRestore"
      :dsh-toggle-known-good="dshToggleKnownGood"
      :dsh-rename-start="dshRenameStart"
      :dsh-delete-snapshot="dshDeleteSnapshot"
      :dsh-rename-text-input="dshRenameTextInput"
      :dsh-rename-save="dshRenameSave"
      :dsh-rename-cancel="dshRenameCancel"
    />
    <!-- [dsh] dsh 插件市场：浏览/搜索/筛选官方目录并安装插件。
         ⚠️ 本 Tab 里**联网动作最集中的卡** —— 其余卡展开时只读本地，联网动作都要单独点按钮
         （dsh 的安装 / 查版本 / 版本说明、Codex / 用量 / 诊断 / 转储等纯本地），
         这张卡则是展开后点「进入市场」+「加载目录」才出站（见 dshMarketRevealed），**默认一个请求都不发**。
         联网警示在「进入市场」前后各留一份（文案不同）—— 出站点在后面，不能只在入口说一次。
         P2 第二刀：整块模板下沉到 views/DshMarketCard.vue（状态仍全在 useDshMarket）。 -->
    <DshMarketCard
      :card-on="cardOn"
      :card-cls="cardCls"
      :open="devFolds.dshMarket"
      :toggle="() => toggleDevCard('dshMarket')"
      :cfg="cfg"
      :patch-cfg="patchCfg"
      :open-doc="openDoc"
      :DSH_MARKET_PAGE="DSH_MARKET_PAGE"
      :DSH_MARKET_REGISTRIES="DSH_MARKET_REGISTRIES"
      :DSH_MARKET_TAIL_LINES="DSH_MARKET_TAIL_LINES"
      :dsh-market="dshMarket"
      :dsh-market-summary="dshMarketSummary"
      :dsh-market-status="dshMarketStatus"
      :dsh-market-status-busy="dshMarketStatusBusy"
      :dsh-market-refresh-status="dshMarketRefreshStatus"
      :dsh-market-revealed="dshMarketRevealed"
      :dsh-market-reveal="dshMarketReveal"
      :dsh-market-loaded="dshMarketLoaded"
      :dsh-market-flash="dshMarketFlash"
      :dsh-market-busy="dshMarketBusy"
      :dsh-market-source-text="dshMarketSourceText"
      :dsh-market-source-short="dshMarketSourceShort"
      :dsh-market-official-text="dshMarketOfficialText"
      :dsh-market-ping="dshMarketPing"
      :dsh-market-ping-busy="dshMarketPingBusy"
      :dsh-market-ping-of="dshMarketPingOf"
      :dsh-market-ping-run="dshMarketPingRun"
      :dsh-market-use-fastest="dshMarketUseFastest"
      :dsh-market-load="dshMarketLoad"
      :dsh-market-allow-builds="dshMarketAllowBuilds"
      :dsh-market-dismiss-builds="dshMarketDismissBuilds"
      :dsh-market-retry="dshMarketRetry"
      :dsh-market-dismiss-retry="dshMarketDismissRetry"
      :dsh-market-retry-now="dshMarketRetryNow"
      :dsh-market-installed-fold="dshMarketInstalledFold"
      :dsh-market-toggle-installed-fold="dshMarketToggleInstalledFold"
      :dsh-market-installed-list="dshMarketInstalledList"
      :dsh-market-installed-summary="dshMarketInstalledSummary"
      :dsh-market-installed-note-map="dshMarketInstalledNoteMap"
      :dsh-market-preview-uninstall="dshMarketPreviewUninstall"
      :dsh-market-folds="dshMarketFolds"
      :dsh-market-toggle-fold="dshMarketToggleFold"
      :dsh-market-keyword="dshMarketKeyword"
      :dsh-market-category="dshMarketCategory"
      :dsh-market-category-split="dshMarketCategorySplit"
      :dsh-market-category-text="dshMarketCategoryText"
      :dsh-market-category-count="dshMarketCategoryCount"
      :dsh-market-cat-expand="dshMarketCatExpand"
      :dsh-market-toggle-cat-expand="dshMarketToggleCatExpand"
      :dsh-market-pick-category="dshMarketPickCategory"
      :dsh-market-set-keyword="dshMarketSetKeyword"
      :dsh-market-state="dshMarketState"
      :dsh-market-set-state="dshMarketSetState"
      :dsh-market-only-update="dshMarketOnlyUpdate"
      :dsh-market-toggle-only-update="dshMarketToggleOnlyUpdate"
      :dsh-market-only-compat="dshMarketOnlyCompat"
      :dsh-market-toggle-only-compat="dshMarketToggleOnlyCompat"
      :dsh-market-compat-count="dshMarketCompatCount"
      :dsh-market-sort="dshMarketSort"
      :dsh-market-sort-desc="dshMarketSortDesc"
      :dsh-market-sort-label="dshMarketSortLabel"
      :dsh-market-sort-tip="dshMarketSortTip"
      :dsh-market-pick-sort="dshMarketPickSort"
      :dsh-market-page-list="dshMarketPageList"
      :dsh-market-page-items="dshMarketPageItems"
      :dsh-market-list="dshMarketList"
      :dsh-market-page-no="dshMarketPageNo"
      :dsh-market-page-count="dshMarketPageCount"
      :dsh-market-page-to="dshMarketPageTo"
      :dsh-market-update-count="dshMarketUpdateCount"
      :dsh-market-update-tip="dshMarketUpdateTip"
      :dsh-market-has-update="dshMarketHasUpdate"
      :dsh-market-check-latest-page="dshMarketCheckLatestPage"
      :dsh-market-latest-busy="dshMarketLatestBusy"
      :dsh-market-latest-targets="dshMarketLatestTargets"
      :dsh-market-latest-text="dshMarketLatestText"
      :dsh-market-latest-tip="dshMarketLatestTip"
      :dsh-market-latest-summary="dshMarketLatestSummary"
      :dsh-market-latest-stales="dshMarketLatestStales"
      :dsh-market-latest-of="dshMarketLatestOf"
      :dsh-market-compat-checking="dshMarketCompatChecking"
      :dsh-market-check-compat="dshMarketCheckCompat"
      :dsh-market-compatable="dshMarketCompatable"
      :dsh-market-compat-class="dshMarketCompatClass"
      :dsh-market-compat-tag-text="dshMarketCompatTagText"
      :dsh-market-compat-tip="dshMarketCompatTip"
      :dsh-market-compat-of="dshMarketCompatOf"
      :dsh-market-plan="dshMarketPlan"
      :dsh-market-plan-cancel="dshMarketPlanCancel"
      :dsh-market-ticking="dshMarketTicking"
      :dsh-market-elapsed-text="dshMarketElapsedText"
      :dsh-market-action-label="dshMarketActionLabel"
      :dsh-market-phase-text="dshMarketPhaseText"
      :dsh-market-last-cmd="dshMarketLastCmd"
      :dsh-market-log-tail="dshMarketLogTail"
      :dsh-market-pending="dshMarketPending"
      :set-dsh-market-log-el="setDshMarketLogEl"
      :dsh-market-force-plan="dshMarketForcePlan"
      :dsh-market-confirm="dshMarketConfirm"
      :dsh-market-preview-install="dshMarketPreviewInstall"
      :dsh-market-preview-install-exact="dshMarketPreviewInstallExact"
      :dsh-market-exactable="dshMarketExactable"
      :dsh-market-version-text="dshMarketVersionText"
      :dsh-market-pin-text="dshMarketPinText"
      :dsh-market-plain-dep="dshMarketPlainDep"
      :dsh-market-plain-dep-tip="dshMarketPlainDepTip"
      :dsh-market-base-ver="dshMarketBaseVer"
      :dsh-market-hit-at="dshMarketHitAt"
      :dsh-restart-now="dshRestartNow"
      :dsh-patch-profile="dshPatchProfile"
    />
    <!-- [dsh] Codex 本地会话统计：读 ~/.codex/sessions 的 rollout JSONL，纯本地、不联网。
         上方 7 张卡都属于 dsh，这张不是 —— 用一条纯分界线隔开即可，不写字：
         写字会和紧邻的卡标题「Codex 会话统计」重复，反而更啰嗦。
         用户在「管理显示内容」里给开发者 Tab 拖过卡片顺序后就不再画这条线：
         它代表「dsh 组 / 非 dsh 组」的固定分组，一旦卡片被自由重排，这层分组已不存在，
         留着会变成一条夹在任意两张卡之间的野生横线。 -->
    <hr v-if="!searchActive && activeTab === 'dev' && !(cfg.cardOrder.dev || []).length" class="group-sep">
    <!-- [dsh] Codex 本地会话统计：模板已迁至 CodexView.vue。父级用一条 hr.group-sep 隔开
         （依赖 searchActive / activeTab，留父级）。fmtTokens / codexWinText / codexDayLabel
         与图表档位仍留父级（跨卡共享），按 props 下传；本卡是否有窗口数据经 emit('windows') 上抛，
         并入父级的倒计时心跳 codexTickNeed。 -->
    <CodexView
      v-if="cardOn('dev', 'codex')"
      :class="cardCls('codex')"
      :services="services"
      :ranges="DSH_USAGE_RANGES"
      :fmt-tokens="fmtTokens"
      :codex-win-text="codexWinText"
      :codex-day-label="codexDayLabel"
      @windows="onCodexWindows"
    />

    <!-- [帮助] 关于与更新：模板已迁至 AboutView.vue。更新检查状态与 doCheckUpdate
         留在父级（onMounted 里有启动时自动检查一次，不随卡片可见性而跑），这里用 emit 触发 -->
    <AboutView
      v-if="cardOn('help', 'about')"
      :class="cardCls('about')"
      :cfg="cfg"
      :services="services"
      :app-version="appVersion"
      :update-checking="updateChecking"
      :update-msg="updateMsg"
      :has-update="hasUpdate"
      :update-ok="!!(updateResult && updateResult.ok)"
      @patch="patchCfg"
      @doc="openDoc"
      @check-update="doCheckUpdate"
    />

    <!-- [帮助] GitHub 加速（hosts 方案）：已抽成独立组件，显隐仍由本页的 Tab / 搜索态决定 -->
    <AccelView
      v-if="cardOn('help', 'ghAccel')"
      :class="cardCls('ghAccel')"
      :cfg="cfg"
      :services="services"
      :active-tab="activeTab"
      @patch="patchCfg"
    />
    <!-- 调试工具：不注册成卡片（否则会出现在「管理显示内容」与搜索结果里，违背「生产 UI 不出现」）。
         只在「开发者」Tab、非搜索态、**且运行在 uTools 开发模式**下渲染；入口本身还要 config.debugTools 打开才显示。
         三条只读自检各自一行、结论就地写在行内；「演练提醒」只投递不写幂等位，「注入旧数据」会真写入。 -->
    <DevView
      v-if="!liteOn && devMode && !searchActive && activeTab === 'dev'"
      :services="services"
      :debug-on="cfg.debugTools"
      :row="dbg.row"
      @toggled="patchCfg({ debugTools: $event })"
      @focus-check="dbg.focusCheck()"
      @todo-check="dbg.todoCheck()"
      @timer-check="dbg.timerCheck()"
      @todo-due="dbg.todoDue($event)"
      @inject="dbg.injectLegacy()"
    />
    </div>

    <!-- 导入裁剪弹层：宿主选完文件（还没落盘）才显示，确认后才写盘 -->
    <SkinCropper
      v-if="skinCrop"
      :data-url="skinCrop.dataUrl"
      :name="skinCrop.name"
      @confirm="onSkinCropConfirm"
      @cancel="skinCrop = null"
    />
    <SoundTrimmer
      v-if="soundTrim"
      :data-url="soundTrim.dataUrl"
      :name="soundTrim.name"
      :role="soundTrim.role"
      :vol="cfg.vol"
      @confirm="onSoundTrimConfirm"
      @cancel="soundTrim = null"
    />

    <!-- 设置页启动片头：可选、默认关闭；挂到 body 保证盖住吸顶条与弹层 -->
    <Teleport to="body">
      <BootIntro v-if="bootIntroOpen" :video-url="bootIntroVideoUrl" :reduce="bgLayerRef?.reduced ?? false"
                 @closing="onBootIntroClosing" @done="finishBootIntro" />
    </Teleport>

    <!-- 首次运行引导：新装用户进设置页时弹一次，保存凭据或跳过都置位 guideDone，之后不再弹。
         凭据输入框是引导表单自己的草稿（组件内 form），提交后一律清空 —— 与卡内「草稿用完即清」
         同一口径，明文不留在页面上；「存过没 / 末四位」与测试结果取凭据卡那份（同一实现）。 -->
    <FirstRunGuide
      v-if="showGuide"
      api-key=""
      platform-token=""
      :has-api-key="guideSecretView.hasApiKey"
      :has-platform-token="guideSecretView.hasPlatformToken"
      :enter-mode="cfg.enterMode"
      :saving="guideSaving"
      :testing="credentialsRef?.testing ?? false"
      :test-results="credentialsRef?.testResults ?? []"
      :flash-msg="guideFlash.msg"
      :flash-err="guideFlash.err"
      :reopen="guideReopen"
      :saved="guideSaved"
      @save="onGuideSave"
      @test="onGuideTest"
      @skip="onGuideSkip"
      @browse-skins="onGuideBrowseSkins"
      @doc="openDoc"
    />

    <!-- 自定义显示管理弹窗 -->
    <DisplayManager
      v-if="showDisplayManager && !liteOn"
      :visible="showDisplayManager"
      :cfg="cfg"
      :tabs="TABS"
      :search-index="SEARCH_INDEX"
      :flash-msg="displayFlash.msg"
      :flash-err="displayFlash.err"
      @close="showDisplayManager = false"
      @update="onDisplayManagerUpdate"
    />
  </div>
</template>
