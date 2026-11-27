<script lang="ts" setup>
import { computed } from 'vue'
import { msgCls } from '../composables/useFlash'
import { useGhAccelStatus } from '../composables/useGhAccelStatus'
import { useGhAccelActions } from '../composables/useGhAccelActions'
import { useGhAccelOps } from '../composables/useGhAccelOps'
import { useGhAccelSources } from '../composables/useGhAccelSources'
import { useGhAccelIpTable } from '../composables/useGhAccelIpTable'
// 三张折叠区整块下沉（模板 + 专属样式随组件走）：
//   日志（含最近一次 IP 获取来源表）/ 编辑 IP 表 / 获取方式（来源勾选与行序优先级）
import GhAccelLogFold from './GhAccelLogFold.vue'
import GhAccelIpsFold from './GhAccelIpsFold.vue'
import GhAccelSourcesFold from './GhAccelSourcesFold.vue'
import type { WhaleServices } from '../types/services'

// GitHub 加速（hosts 方案）整块功能：状态 / 开关 / IP 表 / 连接检测 / 操作日志。
// 从设置页 App.vue 抽出的独立 Tab 组件 —— 这块自成一体（不读写其它 Tab 的状态），
// 抽出来能显著削掉 App.vue 的 template 体积。
// 与父级的接口刻意保持最小：cfg 整体传入（内含 ghAccel* 字段，响应式链路不变），
// 落盘统一走 emit('patch')，与父级 patchCfg 同义。
const props = defineProps<{
  cfg: any
  // 主窗 preload 注入的宿主 API：按依赖注入传入，避免子组件去读全局。
  // 父级持有的是 Partial（preload 可能缺方法），故这里同样放宽
  services: Partial<WhaleServices>
  // 当前选中的 Tab：本组件只在选中「帮助」时才需要刷新 hosts 实际状态
  activeTab: string
}>()
const emit = defineEmits<{
  (e: 'patch', p: Record<string, any>): void
}>()

// 统一的消息态（Flash）：定义收口在 composables/useFlash.ts，各卡不再各持一份。

// —— GitHub 加速（hosts 方案）：状态 / 开关 / IP 表 / 检测连接 ——
// 状态卡 / 表龄心跳 / 冲突 / 探测 / 待办文案 / 折叠态整段已沉到
// composables/useGhAccelStatus.ts（AccelView 有行数棘轮）。
const {
  ghAccelFlash, ghAccelBusy, ghAccelAgeText, ghAccelStale,
  ghAccelActual, ghAccelLoadErr, ghAccelConflicts, ghAccelConflictWriters,
  ghAccelProbe, ghAccelProbing,
  ghPendingStart, ghPendingText, ghPendingEnd,
  ghAccelIpsFold, ghAccelSrcFold, ghAccelCardFold, ghAccelLoaded, ghAccelIntroFold,
  ghAccelTrace, ghTraceSrcCls,
} = useGhAccelStatus({
  getCfg: () => props.cfg,
  getActiveTab: () => props.activeTab,
})
// 整卡折叠：首次展开才拉 hosts 状态与源表清单（读文件 + 扫冲突不便宜，没人看不付这份成本）
function toggleGhAccelCard() {
  ghAccelCardFold.open = !ghAccelCardFold.open
  if (!ghAccelCardFold.open || ghAccelLoaded.value) return
  ghAccelLoaded.value = true
  refreshGhAccel()
  // 社区源表清单（渲染「源表优先级」用）只随版本变化，拉一次就够
  loadGhAccelSources()
}
// 宿主 API 走 props.services（由父级注入），不在此组件内直接引用全局变量
const api = computed(() => props.services)

// —— 操作日志（清单 / 轮询 / 实时步骤 / 清空） ——
// 整段已沉到 composables/useGhAccelOps.ts（AccelView 有行数棘轮）；
// 清日志后要重算来源追踪，故注入 refreshTrace。
const {
  ghAccelLogFold, ghAccelOps, ghAccelRunning, ghAccelOpsDone, ghAccelLiveText,
  ghOpStateText, ghStepMark, ghOpOpen,
  toggleGhAccelLog, toggleGhOp, clearGhAccelLogs, pullGhAccelOps,
} = useGhAccelOps({
  getServices: () => props.services,
  refreshTrace: () => { ghAccelTrace.value = api.value.ghAccelTrace?.() || null },
})

// —— IP 表草稿与校验 ——
// 整段已沉到 composables/useGhAccelIpTable.ts；校验动作的进度文案与日志轮询由父级注入。
const {
  ips, ghAccelTableDirty, ghAccelVerifying, ghAccelVerify,
  ghIpState, ghIpStateText, saveGhAccelIps, doVerifyGhAccelIps, dropBadGhAccelIps,
  addGhAccelRow, removeGhAccelRow,
} = useGhAccelIpTable({
  getCfg: () => props.cfg,
  getServices: () => props.services,
  flash: ghAccelFlash,
  onPatch: (p) => emit('patch', p),
  pendingStart: (key, text) => ghPendingStart(key, text),
  pendingEnd: (key) => ghPendingEnd(key),
  pullOps: pullGhAccelOps,
  getActiveTab: () => props.activeTab,
})

// —— 来源清单与优先级 ——
// 整段已沉到 composables/useGhAccelSources.ts；落盘统一走 emit('patch')。
const {
  ghAccelSrcAllOff, ghAccelNewSrc, ghAccelSrcMsg, ghAccelSrcPending,
  ghAccelSrcMax, ghAccelEffectiveOrder, ghAccelSrcRows,
  loadGhAccelSources, moveGhAccelRow, addGhAccelSource, removeGhAccelSource, toggleGhAccelSource,
} = useGhAccelSources({
  getCfg: () => props.cfg,
  getServices: () => props.services,
  onPatch: (p) => emit('patch', p),
})

// IP 表草稿（ips）与校验结论已沉到 composables/useGhAccelIpTable.ts（构造点见上）。
// 草稿行的输入由「编辑 IP 表」折叠区（GhAccelIpsFold.vue）上抛到这里写回 ——
// 草稿表归本组件的域持有（useGhAccelActions 也要读它），子组件不改 props 里的行对象。
function onIpInput(i: number, field: 'domain' | 'ip', value: string) {
  const row = ips.value[i]
  if (row) row[field] = value
}

async function refreshGhAccel() {
  if (!api.value.ghAccelStatus) {
    // preload 缺这个方法时不能静默 return：否则界面永远停在「读取中…」
    ghAccelLoadErr.value = '当前宿主版本不支持读取 hosts 状态'
    return
  }
  ghAccelLoadErr.value = ''
  try {
    // 宿主读 hosts 走异步 fs（同进程直调，同步读会冻住渲染线程），故这里必须 await
    const s = await api.value.ghAccelStatus()
    ghAccelActual.value = { on: s.on, broken: !!s.broken, degraded: !!s.degraded, active: s.active || [], hostsPath: s.hostsPath || '' }
    ghAccelConflicts.value = (await api.value.ghAccelScanConflicts?.()) || []
    ghAccelTrace.value = api.value.ghAccelTrace?.() || null
    pullGhAccelOps() // 日志与状态同一处刷新：切到帮助 Tab / 操作结束后都能看到最新记录
  } catch (err) {
    // 失败必须落到界面上：空 catch 会让「实际状态」永久显示「读取中…」，
    // 用户误以为还在加载，折叠摘要也只能回落到配置意图（看起来「已开启」，实际 hosts 可能没写）
    ghAccelLoadErr.value = err instanceof Error ? err.message : String(err || '未知错误')
  }
}
// 开关绑定 cfg.ghAccelOn（意图），实际生效与否由 hosts 文件现算；失败/取消时开关回弹
// 日志拉取 / 轮询 / 清空整段已沉到 composables/useGhAccelOps.ts（构造点见上）。
// —— 写入编排（开关 / 重写 / 刷新 / 探测） ——
// 整段已沉到 composables/useGhAccelActions.ts（AccelView 有行数棘轮）；
// 真实副作用都在这里，状态 / IP 表 / 来源 / 日志由各自的域注入。
const {
  setGhAccelSrc, onGhAccelToggleChange,
  doReapplyGhAccel, doGhAccelDisable, doRefreshGhAccelIps, doGhAccelProbe,
} = useGhAccelActions({
  getServices: () => props.services,
  getCfg: () => props.cfg,
  getIps: () => ips.value,
  getSrcAllOff: () => ghAccelSrcAllOff.value,
  flash: ghAccelFlash,
  busy: ghAccelBusy,
  probe: ghAccelProbe,
  probing: ghAccelProbing,
  actual: ghAccelActual,
  tableDirty: ghAccelTableDirty,
  verify: ghAccelVerify,
  pendingStart: (key, text) => ghPendingStart(key, text),
  pendingEnd: (key) => ghPendingEnd(key),
  pullOps: pullGhAccelOps,
  refreshStatus: () => refreshGhAccel(),
  onPatch: (p) => emit('patch', p),
})
// IP 表保存 / 校验 / 行操作整段已沉到 composables/useGhAccelIpTable.ts（构造点见上）。
// 注意：这两个首次读取**不在这里**调用 —— 整卡默认折叠，没人看时不该付这份成本
//（读 hosts 是异步 IO、ghAccelScanConflicts 还要扫全文件）。改为首次展开卡片时触发，
// 见上面的 toggleGhAccelCard()。因此展开前不会有「实际状态」「源表优先级」的数据。
</script>

<template>
  <!-- 根元素固定为 .gh-accel 容器（本组件始终渲染，显隐交给外层的 v-if="activeTab === 'help'"）：
       这样 CSS 变量与 scoped 样式有一个稳定的宿主节点，卡片本身仍是 .card，视觉不变 -->
  <div class="gh-accel">
    <!-- [帮助] GitHub 加速（hosts 方案）：走系统 hosts 直连，不装常驻进程 -->
    <!-- data-search 是设置页「卡片搜索」的滚动锚点：搜「加速」命中后点标签要能滚到这张卡。
         必须挂在 .card 上（.card 才有 scroll-margin-top 预留吸顶条高度）；
         挂在组件根 .gh-accel 上会滚到卡外的容器顶，被吸顶条盖住卡头 -->
    <section class="card" data-search="ghAccel">
    <!-- 标题行即折叠开关：整卡默认收起，展开才去读 hosts / 源表（见 toggleGhAccelCard）。
         不用 .fold 那套（它样式与其它折叠区一致、字重偏轻）—— 这里要的是卡片的主标题，
         所以就地做成一行 h2 + 右侧箭头，视觉上与其它卡片的 <h2> 对齐 -->
    <h2 class="gh-accel-head" @click="toggleGhAccelCard">
      <span>GitHub 加速</span>
      <!-- 折叠时把「已生效 / 未生效」透出来：收起来也要能一眼确认 accelerated 状态，
           否则用户必须展开才知道加速开着没有（这正是整卡折叠最大的信息损失）。
           数据没加载过时按配置意图显示，避免露一个空的「读取中…」；
           但读取失败时不能再冒充配置意图（那会让用户以为「已开启」就真的生效了） -->
      <span v-if="!ghAccelCardFold.open" class="gh-accel-sum">
        <span class="gh-accel-sum-state" :class="ghAccelActual ? (ghAccelActual.on ? 'on' : 'off') : (ghAccelLoadErr ? 'off' : (cfg.ghAccelOn ? 'on' : 'off'))">
          {{ ghAccelActual
            ? (ghAccelActual.on ? '已生效（' + ghAccelActual.active.length + ' 个域名）' : '未生效')
            : (ghAccelLoadErr ? '状态读取失败' : (cfg.ghAccelOn ? '已开启' : '未开启')) }}
        </span>
      </span>
      <span class="gh-accel-caret">{{ ghAccelCardFold.open ? '▾' : '▸' }}</span>
    </h2>
    <div v-if="ghAccelCardFold.open">
    <!-- 原理说明默认折叠：卡片首屏只留标题 + 开关 + 实时进度，降低普通用户的理解成本 -->
    <div class="fold">
      <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="ghAccelIntroFold" @click="ghAccelIntroFold = !ghAccelIntroFold">
        {{ ghAccelIntroFold ? '收起说明' : '这是什么 / 有什么影响' }}
      </button>
      <div v-if="ghAccelIntroFold" class="guide">
        <p class="hint">改写系统 <strong>hosts</strong>，让 GitHub 域名直连可用 IP，浏览器 / git / 下载全生效，不占常驻进程。写入需一次 <strong>UAC 确认</strong>，关闭即删块，不动原有内容。只写通过 HTTPS 探测与证书校验的 IP，同域名写多个备用。</p>
        <p class="hint">IP 失效时<strong>关一次开关再开</strong>即按新表重写。首次开启会把原 hosts 备份到<strong>插件数据目录 <code>whale-hosts-backup</code></strong>；卸载不会清理系统 hosts，请先关闭。</p>
        <p class="hint">开启 / 刷新时会出网：拉取社区源表（<code>raw.hellogithub.com</code>、<code>hosts.gitcdn.top</code>）、向公共 DNS 查询（<code>223.5.5.5</code>、<code>1.1.1.1</code>、<code>dns.google</code>），并对 <code>github.com</code> 做连通性自检。请求只含要解析的域名，不含任何本机数据。</p>
      </div>
    </div>
    <label class="field row check">
      <span class="label">启用 GitHub 加速</span>
      <!-- 勾选即写 config（走的仍是父级 patch），随后由 toggleGhAccel 真正落 hosts；
           失败 / 取消 UAC 时函数内部会把开关回弹，所以这里不用等回推 -->
      <input
        type="checkbox"
        :class="{ 'gh-toggle-busy': !!ghPendingText('toggle') }"
        :checked="cfg.ghAccelOn"
        :disabled="ghAccelBusy"
        @change="onGhAccelToggleChange"
      />
      <!-- 开关的就地进度：checkbox 没有文字可改，只变灰的话用户不知道在干什么。
           开启这一路会连跑「刷新候选 → 写 hosts → 验证连通性」多个阶段，最坏十几秒，
           所以这里必须把当前阶段写出来（文案由 ghPendingStart('toggle', ...) 推进） -->
      <span v-if="ghPendingText('toggle')" class="gh-toggle-state">
        <span class="gh-live-dot"></span>{{ ghPendingText('toggle') }}
      </span>
    </label>
    <!-- 实时进度：开启是最耗时的操作（DoH 解析 + 上百个候选探测，最坏数秒），
         之前只在收起的日志区里看得到，用户点完勾选会觉得「卡住了」。
         这里贴在最上方常驻显示当前在做什么、探测到第几条 -->
    <p v-if="ghAccelLiveText" class="msg gh-live">
      <span class="gh-live-dot"></span>{{ ghAccelLiveText }}
    </p>
    <label class="field row">
      <span class="label">实际状态</span>
      <span class="ver" v-if="ghAccelActual">
        {{ ghAccelActual.on ? '已生效（' + ghAccelActual.active.length + ' 个域名）' : '未生效' }}
      </span>
      <span class="ver err" v-else-if="ghAccelLoadErr">读取失败</span>
      <span class="ver" v-else>读取中…</span>
    </label>
    <!-- 读取失败必须显式说清楚，并给就近的重试入口：失败时上面的状态要么是「读取失败」，
         要么是「读到了状态、但后续（冲突扫描等）失败」—— 后者也要提醒它可能不是最新 -->
    <p v-if="ghAccelLoadErr" class="msg err">
      读取 hosts 实际状态失败：{{ ghAccelLoadErr }}<template v-if="ghAccelActual">（上方显示的可能不是最新状态）</template>
      <button class="link-btn utils-btn utils-secondary" @click="refreshGhAccel">重试</button>
    </p>
    <label class="field row">
      <span class="label">上次刷新</span>
      <span class="ver">{{ ghAccelAgeText() }}</span>
    </label>
    <p v-if="ghAccelStale" class="msg err">IP 表超过 7 天未刷新（CDN IP 会变）。开启时优先 DoH 实时解析、源表仅作回退，多半仍可用；要彻底更新请点「刷新 IP 表」再「重新写入 hosts」。</p>
    <!-- github.com 不在已写入的块里：主站仍走被污染的 DNS，这正是「已生效但打不开」的常见原因 -->
    <p v-if="ghAccelActual?.on && ghAccelActual.active && !ghAccelActual.active.includes('github.com')" class="msg err">
      块里<strong>没有 github.com</strong>，主站仍走 DNS 可能打不开。请「刷新 IP 表」后再「重新写入 hosts」。
    </p>
    <!-- 块被挤出文件最前：其它工具在本插件之后又写了 hosts，first-match 被抢、加速失效 -->
    <p v-if="ghAccelActual?.on && ghAccelActual.degraded" class="msg err">
      本插件的 hosts 块被其它工具<strong>挤到文件后段</strong>（可能之后又写过 hosts），其条目会抢先解析。点「重新写入 hosts」把块移回最前。
    </p>
    <!-- 块残缺：头标记在、尾标记不在（被其它工具或编辑器截断）。此时块内容不生效，
         反而留下残留 —— 残留里若有失效 IP 会把域名解析到死地址，必须提示清掉 -->
    <p v-if="ghAccelActual?.broken" class="msg err">
      本插件的标记块<strong>只有开头没有结尾</strong>（可能被其它工具或编辑器截断），内容不生效且留残留。点「重新写入 hosts」可修复。
    </p>
    <p class="hint" v-if="ghAccelActual && ghAccelActual.hostsPath">hosts 文件：<code>{{ ghAccelActual.hostsPath }}</code></p>
    <!-- 冲突提示：其它工具常驻 127.0.0.1 条目；本插件块写在文件最前，first-match 优先生效 -->
    <!-- 故此处不是警告而是提示：无需先关对方 -->
    <!-- 能按特征认出「是哪类工具」时把结论带上，省得用户对着 hosts 里一行 127.0.0.1 发愣；
         认不出就用中性说法，绝不瞎猜（猜错会把用户引到错误的软件设置里翻） -->
    <p v-if="ghAccelConflicts.length" class="msg err">
      检测到第三方条目<span v-if="ghAccelConflictWriters">（像是 {{ ghAccelConflictWriters }} 写的）</span><span v-else>（可能是其它加速工具写的）</span>：{{ ghAccelConflicts.map(c => c.domain).join('、') }}。本插件块写在最前、优先生效，可直接用；要彻底替换，请先在对方设置里关闭 GitHub 加速。
    </p>
    <div class="btn-row">
      <button class="secondary utils-btn utils-secondary" :class="{ 'btn-busy': ghPendingText('probe') }" :disabled="ghAccelProbing" @click="doGhAccelProbe">
        {{ ghPendingText('probe') || '检测连接' }}
      </button>
      <button class="secondary utils-btn utils-secondary" :class="{ 'btn-busy': ghPendingText('refresh') }" :disabled="ghAccelBusy" @click="doRefreshGhAccelIps">
        {{ ghPendingText('refresh') || '刷新 IP 表' }}
      </button>
      <!-- 「重新写入」按**实际状态**显示，不能只看意图 cfg.ghAccelOn：
           开启失败 / 取消 UAC 时意图会回弹成 false，但上一次成功的块可能仍在 hosts 里 ——
           此时实际已生效，却因为意图是 false 而看不到「重新写入」，页面上也没有别的入口重写 -->
      <button v-if="ghAccelActual?.on || cfg.ghAccelOn" class="secondary utils-btn utils-secondary" :class="{ 'btn-busy': ghPendingText('reapply') }" :disabled="ghAccelBusy" @click="doReapplyGhAccel">
        {{ ghPendingText('reapply') || '重新写入 hosts' }}
      </button>
    </div>
    <p v-if="ghAccelProbe" class="msg" :class="ghAccelProbe.ok ? 'ok' : 'err'">
      {{ ghAccelProbe.ok ? 'github.com 可达，耗时 ' + ghAccelProbe.ms + 'ms' + (ghAccelProbe.status ? '（HTTP ' + ghAccelProbe.status + '）' : '') : '无法访问 github.com：' + (ghAccelProbe.error || '未知错误') }}<template v-if="ghAccelProbe.ok && !ghAccelActual?.on"> —— 开启前已可达（可能靠其它加速工具或代理），hosts 直连可能绕开代理，建议开启后再测对比</template>
    </p>
    <!-- 探测失败但块里确实有 github.com：写入的那个 IP 刚失效，重写一次让插件重新探测换 IP。
         这里内联「重新写入」+「关闭加速」两个就近出口：用户此刻正卡在「开着却打不开」，
         让他回顶部找复选框是本末倒置 -->
    <p v-if="ghAccelProbe && !ghAccelProbe.ok && ghAccelActual?.on && ghAccelActual.active.includes('github.com')" class="msg err">
      写入的 github.com IP 当前不可达（可能刚失效），点「重新写入 hosts」换一个可用 IP。
      <button class="link-btn utils-btn utils-secondary" :disabled="ghAccelBusy" @click="doReapplyGhAccel">重新写入 hosts</button>
      <button class="link-btn utils-btn utils-secondary" :disabled="ghAccelBusy" @click="doGhAccelDisable">关闭加速</button>
    </p>
    <p v-if="ghAccelFlash.msg" class="msg" :class="msgCls(ghAccelFlash)">{{ ghAccelFlash.msg }}</p>
    <!-- GitHub 加速日志 + IP 来源追踪：整段下沉到 views/GhAccelLogFold.vue（操作记录 / 步骤展开 / 来源表） -->
    <GhAccelLogFold :open="ghAccelLogFold"
                    :ops="ghAccelOps"
                    :running="ghAccelRunning"
                    :ops-done="ghAccelOpsDone"
                    :state-text="ghOpStateText"
                    :step-mark="ghStepMark"
                    :trace-src-cls="ghTraceSrcCls"
                    :op-open="ghOpOpen"
                    :trace="ghAccelTrace"
                    :effective-order="ghAccelEffectiveOrder"
                    @toggle="toggleGhAccelLog"
                    @toggle-op="toggleGhOp"
                    @clear-logs="clearGhAccelLogs" />
    <!-- 编辑 IP 表：整段下沉到 views/GhAccelIpsFold.vue（草稿行 / 校验 / 清除不可用）。
         草稿表仍归父级 useGhAccelIpTable（useGhAccelActions 要读它判「表是否改过」） -->
    <GhAccelIpsFold :open="ghAccelIpsFold"
                    :rows="ips"
                    :verifying="ghAccelVerifying"
                    :verify="ghAccelVerify"
                    :pending-text="ghPendingText"
                    :state-of="ghIpState"
                    :state-text="ghIpStateText"
                    @toggle="ghAccelIpsFold = !ghAccelIpsFold"
                    @edit-row="onIpInput"
                    @remove-row="removeGhAccelRow"
                    @add-row="addGhAccelRow"
                    @save="saveGhAccelIps"
                    @verify="doVerifyGhAccelIps"
                    @drop-bad="dropBadGhAccelIps" />
    <!-- 获取方式（高级）：整段下沉到 views/GhAccelSourcesFold.vue（勾选 / 行序优先级 / 自定义源） -->
    <GhAccelSourcesFold :open="ghAccelSrcFold"
                        :rows="ghAccelSrcRows"
                        :all-off="ghAccelSrcAllOff"
                        :new-src="ghAccelNewSrc"
                        :msg="ghAccelSrcMsg"
                        :pending="ghAccelSrcPending"
                        :max="ghAccelSrcMax"
                        :set-src="setGhAccelSrc"
                        :toggle-source="toggleGhAccelSource"
                        @toggle="ghAccelSrcFold = !ghAccelSrcFold"
                        @update:new-src="ghAccelNewSrc = $event"
                        @add-source="addGhAccelSource"
                        @remove-source="removeGhAccelSource"
                        @move="moveGhAccelRow" />
    </div>
    </section>
  </div>
</template>

<style scoped>
/* 设计令牌（--fg / --accent / --line / --ok / --err 等）全部来自 main.css 的 :root，
   本组件不再自带副本 —— 改配色只改那一处。
   （此前这里写「scoped 隔离导致父级变量拿不到」，该说法不成立：scoped 只给选择器加
   [data-v-x]，不影响 CSS 变量的 DOM 继承命中。） */
.gh-accel {
  display: block;
}
/* 通用控件样式：原本由 App.vue 的 scoped 样式提供，组件拆分后 scoped 隔离掉了，
   这里按本组件用到的部分补齐一份（.card / .field / .label / .btn-row / .msg / .guide / .fold 等） */
.gh-accel .card {
  background: var(--card-bg);
  border: 1px solid var(--card-border);
  border-radius: 12px;
  padding: 16px;
  margin-bottom: 16px;
}
.gh-accel .card h2 {
  margin: 0 0 12px;
  font-size: 14px;
  font-weight: 600;
  color: var(--fg-dim);
}
/* 标题行即整卡折叠开关：做成可点的一整行（鼠标移到卡片任何位置都不会误触，
   只有这一行响应），hover 时给右侧箭头与摘要一点反馈，暗示「这里可以点」 */
.gh-accel .gh-accel-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  cursor: pointer;
  user-select: none;
}
/* 折叠时摘要就是唯一的状态信息，所以它是 h2 的子项、不再自带 margin；
   展开时（v-if 隐藏）不占位，标题回到和其它卡一模一样的形态 */
.gh-accel .gh-accel-sum {
  flex: 0 1 auto;
  min-width: 0;
  font-weight: 400;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.gh-accel .gh-accel-sum-state.on {
  color: var(--ok);
}
.gh-accel .gh-accel-sum-state.off {
  color: var(--fg-faint);
}
/* 箭头钉在行尾，与标题左端拉开距离 —— 卡片窄时摘要换行也不会把它挤走 */
.gh-accel .gh-accel-caret {
  margin-left: auto;
  flex: none;
  color: var(--fg-faint);
  font-size: 11px;
}
.gh-accel .gh-accel-head:hover .gh-accel-caret,
.gh-accel .gh-accel-head:hover span:first-child {
  color: var(--accent);
}
.gh-accel .field {
  display: block;
  margin: 10px 0;
}
.gh-accel .field.row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.gh-accel .field.check {
  justify-content: flex-start;
  /* 标签换行成多行时，复选框跟首行对齐 —— 居中对齐会飘到两行之间，看起来像对错了行 */
  align-items: flex-start;
}
.gh-accel .label {
  font-size: 13px;
  /* 短标签保持 72px 起始宽度、纵向对齐（同组控件左侧对齐）；
     flex-shrink 允许长标签在窄卡片里收缩换行，而不是顶住不缩把整张卡片撑出边界 */
  flex: 0 1 auto;
  min-width: 72px;
  overflow-wrap: anywhere;
}
.gh-accel .field.check .label {
  flex: 1 1 auto;
  min-width: 0;
  line-height: 1.5;
}
.gh-accel input[type='checkbox'] {
  width: 16px;
  height: 16px;
  accent-color: var(--accent);
}
/* 开关就地的进行中提示：紧跟在 checkbox 右侧的一行小字 + 脉动小圆点。
   用 accent 色而非 fg-faint —— 它要能和下方「实时进度」区分开：
   这行说明的是「开关这个动作在跑」，下方那行是「操作内部跑到哪一步」 */
.gh-accel .gh-toggle-state {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--accent);
  /* .field.check 是 align-items:flex-start，checkbox 高 16px、这行小字行高约 16px，
     不加这句在标签换行时会显得浮动；margin-top 让它与 checkbox 视觉居中对齐 */
  margin-top: 1px;
  /* 文案会换行（「正在开启…（可能弹出 UAC 授权窗口）」），窄窗里要能收缩 */
  flex: 0 1 auto;
  min-width: 0;
  overflow-wrap: anywhere;
}
/* 开关本身也该有「正在动」的信号：checkbox 没有文字可改，
   只靠右侧文字的话，视线落在勾选框上时仍会以为界面没响应。
   checkbox 已被 disabled（ghAccelBusy），但 border/box-shadow 不受影响，
   故用描边而非 opacity 表达 */
.gh-accel input[type='checkbox'].gh-toggle-busy {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
  border-radius: 2px;
}
.gh-accel .ver {
  font-size: 13px;
  color: var(--fg-dim);
}
/* 读取失败要能被一眼看到（与成功/未生效的灰色区分开） */
.gh-accel .ver.err {
  color: var(--err);
}
/* .btn-row 骨架已收进 main.css（单一来源），这里不再留副本 */
.gh-accel .msg {
  margin: 10px 0 0;
  font-size: 12px;
}
.gh-accel .msg.ok {
  color: var(--ok);
}
.gh-accel .msg.err {
  color: var(--err);
}
/* 顶部实时进度：用「呼吸的小圆点」传达「还在动」，避免被误认为界面卡死 */
.gh-accel .gh-live {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--fg-faint);
}
.gh-live-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  animation: gh-live-pulse 1s ease-in-out infinite;
}
@keyframes gh-live-pulse {
  0%, 100% { opacity: 0.25; }
  50% { opacity: 1; }
}
/* 尊重系统「减少动态效果」设置：同 .btn-busy，保留脉动但放慢 ——
   小圆点同样承载「还在动」的功能信息，关掉后界面看起来像卡死 */
@media (prefers-reduced-motion: reduce) {
  .gh-live-dot { animation-duration: 2.4s; }
}
.gh-accel .hint {
  margin: 10px 0 0;
  font-size: 12px;
  color: var(--fg-faint);
  line-height: 1.6;
}
.gh-accel .hint code,
.gh-accel .guide code {
  padding: 1px 4px;
  border-radius: 4px;
  background: rgba(127, 127, 127, 0.18);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  word-break: break-all;
}
/* link-btn 基类与 utils 档位都在 main.css（单一来源）。本组件 markup 大量使用
   `link-btn utils-btn utils-secondary` 组合，全局 .link-btn 按设计（源序在后）
   压过 utils 档位，统一渲染为下划线文字链 —— 与 App.vue 的折叠/行内链接观感一致。
   下面两条只覆写与本地布局强耦合的 margin。 */
/* 禁用态不用另写：utils 基类的 button.utils-btn:disabled 已给 opacity + cursor。
   原先这里那条 `.link-btn:disabled { text-decoration: none }` 是给
   「源列表删除」在增删进行中挡连点用的，现在下划线常态就没有，无需再关。 */
.gh-accel .guide {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--input-bg);
  font-size: 12px;
  line-height: 1.6;
  /* guide 里混排表格 / 长 URL / 长来源字符串：作为 flex 子项时 min-width 默认是 auto，
     内容宽会顶穿容器（横向溢出）。显式设 0 让容器能收缩，文字再按各元素自己的换行规则折行 */
  min-width: 0;
  overflow-wrap: anywhere;
}
/* 分组折叠（GitHub 加速日志 / 编辑 IP 表）：组间留白并用分隔线隔开 */
.gh-accel .fold {
  margin-top: 12px;
}
.gh-accel .fold > .link-btn {
  margin-top: 0;
}
.gh-accel .fold + .fold {
  padding-top: 12px;
  border-top: 1px solid var(--line);
}


</style>
