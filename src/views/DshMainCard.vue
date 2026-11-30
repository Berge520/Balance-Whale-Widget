<script lang="ts" setup>
/*
 * 「开发者」Tab → AI coding assistant（dsh）主控卡（P2 第二刀第五张，从 App.vue 原位搬出）。
 *
 * 只搬模板、不搬状态：dsh 的运行快照 / 折叠态 / 动作都由 composables/useDsh 持有 ——
 * 展开「运行详情」要去查版本、出错要自动开日志、轮询要写回快照，父级与 useDsh 内部都有读者。
 * 只有两样东西收在组件里：
 *   1) 卡头自身的开合（dshMainFold）—— useDsh 里没人读；
 *   2) 日志面板的 DOM —— 由本组件经 setDshLogEl 回传给 useDsh 的自动滚底 watch。
 */
import { nextTick, ref, watch } from 'vue'
import { useFold } from '../composables/useFold'
import { msgCls, type Flash } from '../composables/useFlash'

// 这些形状都由 composables/useDsh 的返回值推断而来，宿主类型里没有独立导出，故就地声明
type DshResult = { msg: string; err: boolean }
type DshNoteItem = { text: string; from?: string }
type DshNotes = { ok?: boolean; empty?: boolean; reason?: string; url?: string; truncated?: { listMax: number }; sections?: { title: string; items: DshNoteItem[] }[]; versions?: unknown[] }
type DshVersionOption = { v: string; label: string }

const props = defineProps<{
  cardOn: (tab: string, key: string) => boolean
  cardCls: (key: string) => Record<string, boolean>
  dsh: any
  dshStateText: string
  dshBusy: boolean
  dshFlash: Flash
  // 与 useDsh 的 dshValueFlash 同形：借用 Flash 的计时器字段，只带 text / err / key
  dshValueFlash: { key: string; text: string; err: boolean }
  dshConfirm: string
  dshHasUpdateTip: string
  dshWebHint: boolean
  dshVersionOptions: DshVersionOption[]
  dshAutoRefresh: boolean
  dshCurText: string
  dshLatestText: string
  dshLatestLabel: string
  dshVerMismatch: string
  dshQueryFailed: boolean
  dshVersionsQueried: boolean
  dshNodeText: string
  dshNotes: DshNotes
  dshNotesRow: boolean
  dshNotesLatest: boolean
  dshNotesSummary: string
  dshNotesOk: boolean
  dshHasNotes: boolean
  dshNotesFresh: () => boolean
  dshFolds: { versions: boolean; notes: boolean; trouble: boolean; advanced: boolean; help: boolean }
  dshLogOpen: boolean
  // 动作与配置：全部仍由父级 / useDsh 持有，这里只负责调
  dshDo: (act: 'start' | 'restart' | 'stop' | 'update') => void
  dshOpenPage: () => void
  dshToggleAutoRefresh: () => void
  dshToggleVersions: () => void
  dshToggleNotes: () => void
  dshLoadNotes: (force?: boolean) => void
  dshQueryVersions: () => void
  dshStatus: (force?: boolean) => void
  dshLocatePrefix: () => void
  dshCopyUrl: () => void
  dshClearLog: () => void
  dshCopyLog: () => void
  dshToggleTrouble: () => void
  dshToggleAdvanced: () => void
  dshToggleHelp: () => void
  dshLogToggle: () => void
  dshConfirmCancel: () => void
  dshMaintain: (act: 'remove-plugin' | 'clean-npx' | 'clear-lock') => void
  // 端口输入框的 @change 会把 Event 传进来，useDsh 的 dshSetPort 不接参数但能多收一个
  dshSetPort: (e: Event) => void
  dshPickDir: () => void
  dshAutoDir: () => void
  openDoc: (url: string) => void
  setDshLogEl: (el: HTMLElement | null) => void
  patchCfg: (p: Record<string, any>) => void
  // 与宿主同源的展示常量 / 配置对象（就地读写，不另存副本）
  cfg: any
  defaultPort: number
  isWin: boolean
}>()

// 结果横幅的关闭按钮要清掉父级的 dshResult：不吃 props 直接改，走 v-model 上抛
const result = defineModel<DshResult | null>('result', { required: true })

// 卡头开合：useDsh 里没有任何读者，收在组件内（照诊断卡 helpOpen 的做法）
const mainFold = useFold('dshMain', true)

// 日志面板 DOM 回传给 useDsh：它那边的 watch 靠这个节点把日志滚到底部。
// <pre> 是 v-if 的，收起 / 展开会换节点，所以用 watch 而不是 onMounted 一次性回传。
const logEl = ref<HTMLElement | null>(null)
watch(logEl, (el) => props.setDshLogEl(el), { immediate: true })
// 实时进度区的日志 <pre>：输出追加式，用户关心尾部，有新输出就滚到底。
// DOM 与滚底都收在卡片内（进度子域只管算 core* 字段写进快照，不碰 DOM）。
const coreLogEl = ref<HTMLElement | null>(null)
watch(() => props.dsh.coreLogTail, () => {
  nextTick(() => { const el = coreLogEl.value; if (el) el.scrollTop = el.scrollHeight })
})

// 高级选项里的下拉 / 勾选框：原来直接 v-model 在父级 cfg 上，搬进组件后就是改 props
// （vue/no-mutating-props 是 error 级）。改成组件内草稿 + watch 回填：改动先落草稿，
// @change 时再把草稿塞进 patchCfg；父级回推配置（别的卡改了同一键 / 恢复默认）时草稿跟着同步。
// 也不做「输入中不回推」的分支：这些控件没有「边打字边预览」的语义，回填是预期行为。
const verDraft = ref(props.cfg.dshVersion || '')
const registryDraft = ref(props.cfg.dshRegistry || '')
const openInDraft = ref(props.cfg.dshOpenIn || 'builtin')
const noOpenDraft = ref(!!props.cfg.dshNoOpen)
const reinstallDraft = ref(!!props.cfg.dshReinstall)
const keepAliveDraft = ref(!!props.cfg.dshKeepAlive)
const autoRestartDraft = ref(!!props.cfg.dshAutoRestart)
const elevatedDraft = ref(!!props.cfg.dshElevated)
watch(() => props.cfg.dshVersion, (v) => { verDraft.value = v || '' })
watch(() => props.cfg.dshRegistry, (v) => { registryDraft.value = v || '' })
watch(() => props.cfg.dshOpenIn, (v) => { openInDraft.value = v || 'builtin' })
watch(() => props.cfg.dshNoOpen, (v) => { noOpenDraft.value = !!v })
watch(() => props.cfg.dshReinstall, (v) => { reinstallDraft.value = !!v })
watch(() => props.cfg.dshKeepAlive, (v) => { keepAliveDraft.value = !!v })
watch(() => props.cfg.dshAutoRestart, (v) => { autoRestartDraft.value = !!v })
watch(() => props.cfg.dshElevated, (v) => { elevatedDraft.value = !!v })
</script>

<template>
  <section v-if="cardOn('dev', 'dshMain')" class="card dsh-card" :class="cardCls('dshMain')" data-search="dshMain">
    <div class="card-head">
      <h2 class="card-toggle" @click="mainFold.open = !mainFold.open">
        <span class="caret">{{ mainFold.open ? '▾' : '▸' }}</span>AI coding assistant（dsh）
        <!-- 收起态摘要：状态本来就是启动后自动查的（不额外读盘），所以这里直接报，不像其他卡要等首次展开 -->
        <span v-if="!mainFold.open" class="card-sum">{{ dshStateText }}</span>
      </h2>
    </div>
    <template v-if="mainFold.open">
    <p class="hint">在挂件菜单「dsh」分组或本卡里启动 / 重启 / 结束 / 更新 dsh，并打开 Web UI（默认 <code>http://127.0.0.1:{{ defaultPort }}</code>，端口见「高级选项」）。优先用全局安装，没有才装到插件目录。</p>

    <label class="field row">
      <span class="label">状态</span>
      <span class="ver">{{ dshStateText }}<span v-if="dsh.nodeVersion"> · Node {{ dsh.nodeVersion }}</span><span v-if="dshHasUpdateTip" class="tag tag-new">{{ dshHasUpdateTip }}</span></span>
    </label>
    <div class="btn-row">
      <button class="utils-btn utils-primary" :disabled="dsh.running || dsh.external || !!dsh.portOther || dshBusy" @click="dshDo('start')">启动</button>
      <button class="secondary utils-btn utils-secondary" :disabled="(!dsh.running && !dsh.external) || dshBusy" @click="dshDo('restart')">重启</button>
      <button class="secondary utils-btn utils-secondary" :disabled="(!dsh.running && !dsh.external) || dshBusy" @click="dshDo('stop')">结束</button>
      <!-- 打开 Web UI 的可用性与「重启 / 结束」同源：没在跑就没有页面可开（点了只会拿到一句打开失败）。
           跑起来时升成主操作实心色，并叠 dsh-web-hint 的脉动招揽 —— 它是 dsh 起来后最常点的下一步，
           同排四个按钮里只有它该被一眼看到（动效手法参考 AccelView 的 .btn-busy） -->
      <button class="utils-btn dsh-web-btn" :class="[dsh.running || dsh.external ? 'utils-primary' : 'utils-secondary', { 'dsh-web-hint': dshWebHint }]" :disabled="(!dsh.running && !dsh.external) || dshBusy" @click="dshOpenPage">打开 Web UI</button>
    </div>
    <!-- 装哪个版本 + 更新，是同一条动作链的两个环节，所以放同一行；
         版本下拉原先在「高级选项」里，一次「装指定版本」要横跨三个折叠区才走完 -->
    <div class="field row dsh-update-row">
      <span class="label">更新版本</span>
      <!-- select 自身就显示选中项，不必再往 label 里拼「已选」；这里只标「已安装」，
           用户不展开下拉也能一眼看出当前实装的是哪一版（判断要不要更新的基准） -->
      <select v-model="verDraft" @change="patchCfg({ dshVersion: verDraft })">
        <option v-for="o in dshVersionOptions" :key="o.v" :value="o.v">{{ o.label }}</option>
      </select>
      <!-- 既无全局也无插件安装时实际走的是安装流程，按钮文案别再写「更新」误导。
           按钮上**不挂**任何版本 / 更新标签：「有没有新版、会装到哪一版」已由上方状态行与
           下方「实际使用」行各说一次，按钮上再挂一次就是同屏第三遍，正是先前读起来自相矛盾的来源 -->
      <button class="secondary utils-btn utils-secondary" :disabled="dshBusy" @click="dshDo('update')">
        {{ dsh.resolved || dsh.globalVersion ? '更新' : '安装' }}
      </button>
    </div>
    <!-- 启动/重启/更新的实时进度区：放卡头（不在「运行详情」折叠里）——早先日志 <pre> 只在
         运行详情内，用户没展开就点更新时日志根本不在视野里。这里 1Hz 刷命令/阶段/日志尾，
         让等待可见。命令与输出始终占位，不整块 v-if 掉（元素时有时无会让人怀疑没在跑）。 -->
    <div v-if="dsh.coreTicking" class="dsh-core-progress" role="status" aria-live="polite">
      <p class="dsh-core-progress-head">
        <span class="mkt-spin" aria-hidden="true"></span>
        正在{{ dsh.coreAction || '执行' }}…已等 {{ dsh.coreElapsed }}
      </p>
      <p class="hint dsh-core-progress-phase">{{ dsh.corePhase }}</p>
      <p class="dsh-core-progress-cmd">
        <span class="dsh-core-progress-k">执行的命令</span>
        <code v-if="dsh.coreLastCmd">{{ dsh.coreLastCmd }}</code>
        <span v-else class="hint">尚未产生：宿主还没到起 npm 那一步（见下方「实时输出」）</span>
      </p>
      <p class="dsh-core-progress-k">实时输出</p>
      <pre v-if="dsh.coreLogTail" ref="coreLogEl" class="dsh-core-progress-log">{{ dsh.coreLogTail }}</pre>
      <pre v-else class="dsh-core-progress-log dsh-core-progress-log-empty">（暂无输出，稍等片刻）</pre>
      <p class="hint">完整日志见下方「运行详情」→「查看 dsh 日志」（此处只显示最后 12 行）。关页不会中断安装（由宿主托管），但会看不到结果。</p>
    </div>
    <label class="field row check">
      <span class="label">进入开发者页自动刷新版本 <em>（每次切到本 Tab 重查 npm，约 1–3 秒；不勾用缓存）</em></span>
      <input type="checkbox" :checked="dshAutoRefresh" @change="dshToggleAutoRefresh" />
    </label>
    <!-- 安装 / 更新的终态横幅：紧贴「更新版本」行，用户点完不用往下滚就能看到结果。
         成功 / 失败都做成整块高对比底色 + 左侧色条，与卡底 12px 的 .msg 细字区分开 ——
         那条只留给「改端口、复制地址」这类瞬时回执 -->
    <div v-if="result" class="dsh-result" :class="result.err ? 'err' : 'ok'">
      <span class="dsh-result-icon" aria-hidden="true">{{ result.err ? '✕' : '✓' }}</span>
      <span class="dsh-result-text">{{ result.msg }}</span>
      <button class="dsh-result-close utils-btn" title="关闭提示" @click="result = null">×</button>
    </div>
    <p v-if="dsh.external" class="hint">{{ dsh.port }} 上有<strong>别的终端</strong>启动的 dsh（pid {{ dsh.externalPid }}）：「结束」会结束它，「重启」会按当前版本重新启动。</p>
    <p v-else-if="dsh.portOther" class="hint">{{ dsh.port }} 被 {{ dsh.portOther }} 占用（不是 dsh），插件不会结束它，以免误杀。</p>

    <!-- 运行详情（只读）：版本对照 / 最近命令 / 页面地址 / 日志，展开时自动查一次最新版本。
         标题不叫「诊断信息」：「dsh 环境诊断」那张卡才是排查启动失败的检查项，
         两块都带「诊断」二字时用户分不清点哪个，这里本质是运行状态详情 -->
    <div class="fold">
      <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="dshFolds.versions" @click="dshToggleVersions">
        {{ dshFolds.versions ? '收起运行详情' : '运行详情（版本 / 命令 / 地址 / 日志）' }}
      </button>
      <div v-if="dshFolds.versions" class="guide">
        <label class="field row">
          <span class="label">实际使用</span>
          <!-- 合并展示：版本号 + 「已是最新 / 有新版本：x.y.z」。
               原先只写版本号，用户得回头看上面的状态行才知道有没有更新，且拿不到「更新会装到哪一版」 -->
          <span class="ver">{{ dshCurText }}</span>
        </label>
        <label class="field row">
          <span class="label">全局安装</span>
          <span class="ver">{{ dsh.globalVersion || '无' }}<span v-if="dsh.globalVersion && !dsh.globalWritable" class="tag">只读，更新会弹一次{{ isWin ? 'UAC' : '提权' }}</span></span>
        </label>
        <label class="field row">
          <span class="label">插件目录</span>
          <span class="ver">{{ dsh.installed || '未安装' }}</span>
        </label>
        <label class="field row">
          <span class="label">npm latest</span>
          <!-- 只留版本号 + 与实装的一致性结论（dshLatestLabel）：「点更新会装到这个版本」是常驻说明，
               已由下方的 dshVerMismatch（两者不同才出现）按实际情况给出对比句，比常驻标签更准也更省视觉噪音。
               版本号本身既是事实也是对照基准（上面「实际使用」可能比它旧），不能省 -->
          <span class="ver">{{ dshLatestText }}<template v-if="dshLatestLabel"> · {{ dshLatestLabel }}</template></span>
        </label>
        <!-- 版本说明。入口**不依赖取数结果**：只要版本列表已查到就渲染折叠行，
             点开才去取说明。反过来（有结果才给入口）会让用户永远看不到这一块。
             已是最新时不摆折叠行，直接一行结论。
             按钮**不塞进 .field.row**：那一行的右侧位是给「实际使用 / npm latest」这类**只读值**用的，
             在这里会显成一个与其他行右对齐文本齐平的胶囊、看着像值不像按钮。
             与「运行详情」「dsh 故障排查」同款：独占一行、挂 .link-btn.utils-btn.utils-secondary -->
        <button v-if="dshNotesRow && !dshNotesLatest" class="link-btn utils-btn utils-secondary notes-toggle" @click="dshToggleNotes">
          {{ dshFolds.notes ? '收起版本说明' : '版本说明' }}<template v-if="dshNotesSummary"> · {{ dshNotesSummary }}</template>
        </button>
        <div v-if="dshFolds.notes && !dshNotesLatest" class="guide notes-box">
          <!-- 出网声明放在结果之前：说明是点开才去取，且只读公开的 release 列表 -->
          <p class="hint notes-trunc">说明来自 GitHub 的公开 release 列表，取数会请求 <code>api.github.com</code>（失败时经 <code>gh-proxy.com</code> 或 <code>ungh.cc</code> 镜像）。</p>
          <div v-if="dshHasNotes">
            <div v-for="sec in dshNotes.sections" :key="sec.title" class="notes-sec">
              <div class="notes-sec-title">{{ sec.title }}（{{ sec.items.length }}）</div>
              <div v-for="(it, i) in sec.items" :key="sec.title + '#' + i" class="notes-item">
                <span class="notes-item-text">· {{ it.text }}</span>
                <!-- 右标来源版本：区间内多条 release 并成一节，不标就分不清这条是哪版起的 -->
                <span v-if="it.from" class="notes-item-from">{{ it.from }}</span>
              </div>
            </div>
            <!-- 实装版本早于列表下界（列表只留最近 N 个）时区间是残缺的，如实说明，不假装完整 -->
            <p v-if="dshNotes.truncated" class="hint notes-trunc">仅覆盖最近 {{ dshNotes.truncated.listMax }} 个版本</p>
            <!-- 外链交给底座打开（复用 openDoc，走 services.openExternal），不拼平台命令 -->
            <button v-if="dshNotes.url" class="link-btn utils-btn utils-secondary" @click="openDoc(dshNotes.url)">在浏览器查看完整发布页</button>
          </div>
          <!-- 取数中：轻提示，以及一个可重试的按钮（网络抖动时不用等轮询兜底） -->
          <p v-else-if="dsh.notesBusy" class="hint notes-busy">正在获取说明…</p>
          <!-- 取失败：如实说，并给重试入口。这是「没拿到答案」，与「已是最新」是两回事。
               同样只认属于当前版本的结论 —— 换版本后旧那条失败提示会一直挂着误导人 -->
          <div v-else-if="dshNotes && dshNotes.ok === false && dshNotesFresh()" class="notes-sec">
            <p class="hint notes-trunc">获取版本说明失败：{{ dshNotes.reason || '未知原因' }}</p>
            <button class="link-btn utils-btn utils-secondary" @click="dshLoadNotes(true)">重试</button>
          </div>
          <!-- 区间非空、但正文一条都解析不出来（上游改了 markdown 结构 / 那几个版本没写 release 正文）。
               必须有这一档收尾：否则会一路落到下面的「正在获取说明…」，取数明明已经结束却一直转圈 ——
               用户看到的就是「卡住了」。如实说没有可展示的条目并给发布页入口，比装作还在加载有用 -->
          <div v-else-if="dshNotes && dshNotesOk && dshNotesFresh() && !dshNotes.empty" class="notes-sec">
            <p class="hint notes-trunc">这 {{ dshNotes.versions ? dshNotes.versions.length : 0 }} 个版本没有可显示的说明。</p>
            <button v-if="dshNotes.url" class="link-btn utils-btn utils-secondary" @click="openDoc(dshNotes.url)">在浏览器查看完整发布页</button>
          </div>
          <!-- 还没取过（首次展开）：主动取一次 -->
          <p v-else class="hint notes-busy">正在获取说明…</p>
        </div>
        <!-- 已是最新：查过且区间为空。给一句明确的结论 -->
        <label v-else-if="dshNotesLatest" class="field row">
          <span class="label">版本说明</span>
          <span class="hint notes-latest">已是最新版本</span>
        </label>
        <label class="field row">
          <span class="label">最近命令</span>
          <span class="cmdline">{{ dsh.lastCmd || '（还没执行过）' }}</span>
        </label>
        <label class="field row">
          <span class="label">页面地址</span>
          <span class="cmdline">{{ dsh.webUrl || ('http://127.0.0.1:' + dsh.port + '（未捕获 token，dsh 启动后自动获取）') }}</span>
        </label>
        <!-- 复制 / 定位的反馈就近显示：dshValueFlash 同时只挂一条，故四处共用同一行；
             成功与失败都只靠颜色区分（内容对「复制」是同一句、对「定位」是同一句），
             卡底只留错误与需用户决策的提示，见 dshValueTip 处的说明 -->
        <label v-if="dshValueFlash.text" class="field row">
          <span class="label"></span>
          <span class="ver" :class="dshValueFlash.err ? 'err' : 'ok'">{{ dshValueFlash.text }}</span>
        </label>
        <p v-if="dshVerMismatch" class="hint">{{ dshVerMismatch }}</p>
        <!-- 主按钮行只留「改变状态」的动作：查询会重打一次 npm，日志开合是这一块的主视角。
             其余三个（刷新状态 / 定位 dsh 目录 / 复制地址）都是「顺手一下」的辅助动作，
             降成下面一行的文字按钮 —— 否则 8 个等宽按钮并列，主次完全看不出来，还容易误点「清空」。 -->
        <div class="btn-row">
          <!-- 查询按钮**常驻**：结果虽已显示在「npm latest」行里，但那份缓存无过期时间
              （whale:dshVersions 与有 12h TTL 的 whale:update 不同），上游发了新版也不会自己变。
              原先「查过就藏按钮」在缓存陈旧时把用户逼进死角 —— 界面显示几周前的版本号，
              既不自动重查、也没有任何入口手动重查，用户只能删库重来。
              现在任何时刻都能点一次刷新，文案按四态区分「查过没有」：
              查过→重新查询（这是常态，不再用疑问口吻催人）、查询中→查询中…（禁用）、
              失败→重试（带上失败原因由 dshValueFlash 提示）、没查过→查询可用版本 -->
          <button class="secondary utils-btn utils-secondary" :disabled="dsh.busy === 'versions'" @click="dshQueryVersions">
            {{ dsh.busy === 'versions' ? '查询中…' : (dshQueryFailed ? '重试：查询可用版本' : (dshVersionsQueried ? '重新查询可用版本' : '查询可用版本')) }}
          </button>
          <!-- 日志按钮都带 dsh 前缀：帮助 Tab 里另有一处「复制诊断日志 / 打开日志文件」，
               那是插件自身的 whale-debug.log，与这里的 dsh 子进程日志是两回事 -->
          <button class="secondary utils-btn utils-secondary" :aria-expanded="dshLogOpen" @click="dshLogToggle">{{ dshLogOpen ? '收起 dsh 日志' : '查看 dsh 日志' }}</button>
        </div>
        <div class="btn-row row-link">
          <button class="link-btn utils-btn utils-secondary" @click="dshStatus(true)">刷新状态</button>
          <button v-if="dsh.prefix" class="link-btn utils-btn utils-secondary" @click="dshLocatePrefix">定位 dsh 目录</button>
          <button class="link-btn utils-btn utils-secondary" :disabled="!dsh.webUrl && !dsh.url" @click="dshCopyUrl">复制地址</button>
          <!-- 清空也走二段确认：与「删除插件目录的 dsh」「清理 npx 旧缓存」同一套手势，
               日志是排查现场，误点一下就没了（且清掉后无法恢复） -->
          <button v-if="dshLogOpen" class="link-btn utils-btn utils-secondary" @click="dshClearLog">
            {{ dshConfirm === 'clear-log' ? '确认清空 dsh 日志？' : '清空 dsh 日志' }}
          </button>
          <button v-if="dshLogOpen" class="link-btn utils-btn utils-secondary" @click="dshCopyLog">复制 dsh 日志</button>
          <span v-if="dshValueFlash.key === 'log'" class="ver" :class="dshValueFlash.err ? 'err' : 'ok'">{{ dshValueFlash.text }}</span>
        </div>
        <pre v-if="dshLogOpen" ref="logEl" class="log-box">{{ dsh.log || '（暂无日志：启动或更新 dsh 后再看）' }}</pre>
      </div>
    </div>

    <!-- 故障排查：与「运行详情」紧邻、都在主控卡头部 —— 这两块是「出问题时才看」的，
         早先故障排查被排在卡尾（运行详情 → 高级选项 → 使用说明 → 故障排查），
         真出问题时用户根本滚不到。标题带 dsh 前缀：帮助 Tab 里另有一块也叫「故障排查」，
         讲的是插件自身（whale-debug.log），不写前缀会让人以为是一回事。 -->
    <div class="fold">
      <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="dshFolds.trouble" @click="dshToggleTrouble">{{ dshFolds.trouble ? '收起 dsh 故障排查' : 'dsh 故障排查' }}</button>
      <div v-if="dshFolds.trouble" class="guide">
        <p class="guide-use"><strong>结束 / 重启：</strong>也作用于别的终端启动的 dsh；端口被非 dsh 占用时拒绝执行，避免误杀。</p>
        <p class="guide-use"><strong>首次安装较慢：</strong>需下载约 500 个包，国内建议把「npm 注册源」改为淘宝镜像；状态行会显示已等待秒数。</p>
        <p class="guide-use"><strong>占用空间：</strong>「删除插件目录的 dsh」清掉插件装的那份（有全局安装时用不到）；「清理 npx 旧缓存」清掉 npx 缓存里的旧版本副本。</p>
        <p class="guide-use"><strong>装 / 卸 / 更新插件报错、或市场卡片刷不出来：</strong>多半是 profile 写锁残留 —— 进程被强杀时锁未释放，后续操作卡在等锁上（报错为 <code>timed out waiting for the writer lock</code>）。点下方按钮清理；仅在持锁进程已不存在时才清，锁被占用时会拒绝并说明原因。</p>
        <div class="btn-row">
          <button class="secondary utils-btn utils-secondary" :disabled="!dsh.installed || dshBusy" @click="dshMaintain('remove-plugin')">
            {{ dshConfirm === 'remove-plugin' ? '确认删除插件目录的 dsh？' : '删除插件目录的 dsh' }}
          </button>
          <button class="secondary utils-btn utils-secondary" :disabled="dshBusy" @click="dshMaintain('clean-npx')">
            {{ dshConfirm === 'clean-npx' ? '确认清理 npx 旧缓存？' : '清理 npx 旧缓存' }}
          </button>
          <button class="secondary utils-btn utils-secondary" @click="dshMaintain('clear-lock')">
            {{ dshConfirm === 'clear-lock' ? '确认清理残留写锁？' : '清理残留写锁' }}
          </button>
          <button v-if="dshConfirm" class="secondary utils-btn utils-secondary" @click="dshConfirmCancel">取消</button>
        </div>
      </div>
    </div>

    <!-- 操作失败与 dsh.error 合成一条：用户要读的是一句「出了什么事」，
         两个 .msg 叠在卡底会出现两行红字、且与 dsh.error「日志已打开就隐藏」的取值无关；
         合成后判断只落在 dsh.error 上，收起日志也不会突然换一种显示方式 -->
    <p v-if="dsh.error && dshLogOpen" class="msg err">dsh 报错：{{ dsh.error }}（详见下方日志）</p>
    <p v-else-if="dsh.error" class="msg err">dsh 报错：{{ dsh.error }}</p>
    <p v-if="dshFlash.msg" class="msg" :class="msgCls(dshFlash)">{{ dshFlash.msg }}</p>

    <div class="fold">
      <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="dshFolds.advanced" @click="dshToggleAdvanced">{{ dshFolds.advanced ? '收起高级选项' : '高级选项（端口 / 注册源 / Node 目录 / 行为）' }}</button>
      <div v-if="dshFolds.advanced" class="guide">
        <!-- 「dsh 版本」已移到上面的「更新版本」行：它是安装/更新的入参，属于动作的一部分；
             留在这里会让一次「装指定版本」横跨三个折叠区（运行详情查版本 → 这里选版本 → 上面点更新），
             而另外几项（端口 / 注册源 / Node 目录 / 行为）是设一次就不动的环境配置，才是名副其实的高级选项 -->
        <label class="field row">
          <span class="label">Web UI 端口 <em>（默认 3080，改后需重启 dsh）</em></span>
          <input
            class="num"
            type="number"
            min="1"
            max="65535"
            step="1"
            :value="cfg.dshPort"
            @change="dshSetPort"
          />
        </label>
        <p class="hint">3080 <template v-if="isWin">属 Windows/Hyper-V 动态端口段，被预留时</template><template v-else>若被其它程序占用</template> dsh 会启动失败（<code>EADDRINUSE</code>）。换 4080 等端口即可；非法值（0 或超出 1–65535）退回 3080。</p>
        <label class="field row">
          <span class="label">npm 注册源</span>
          <select v-model="registryDraft" @change="patchCfg({ dshRegistry: registryDraft })">
            <option value="">官方（registry.npmjs.org）</option>
            <option value="https://registry.npmmirror.com">淘宝镜像（registry.npmmirror.com）</option>
          </select>
        </label>
        <p class="hint">安装 / 更新 / 查询 dsh 版本都会请求这个源；安装会下载约 500 个依赖包。</p>
        <label class="field row">
          <span class="label">Node.js 目录</span>
          <span class="ver">{{ dshNodeText }}</span>
        </label>
        <div class="btn-row">
          <button class="secondary utils-btn utils-secondary" @click="dshPickDir">选择目录</button>
          <button v-if="cfg.dshNodeDir" class="secondary utils-btn utils-secondary" @click="dshAutoDir">改为自动探测</button>
        </div>
        <label class="field row">
          <span class="label">打开 Web UI 时用 <em>（只影响「打开 Web UI」弹在哪；内置浏览器打不开就选系统默认）</em></span>
          <select v-model="openInDraft" @change="patchCfg({ dshOpenIn: openInDraft })">
            <option value="builtin">uTools 内置浏览器（不跳出 uTools）</option>
            <option value="external">系统默认浏览器</option>
          </select>
        </label>
        <label class="field row check">
          <span class="label">启动时不自动打开浏览器 <em>（勾选后命令追加 --no-open，启动后点「打开 Web UI」查看）</em></span>
          <input type="checkbox" v-model="noOpenDraft" @change="patchCfg({ dshNoOpen: noOpenDraft })" />
        </label>
        <label class="field row check">
          <span class="label">更新前重新下载 <em>（先删插件目录里的那份再装；用全局那份时不生效）</em></span>
          <input type="checkbox" v-model="reinstallDraft" @change="patchCfg({ dshReinstall: reinstallDraft })" />
        </label>
        <label class="field row check">
          <span class="label">uTools 退出后保留 dsh <em>（不勾选＝退出时自动结束，避免占端口）</em></span>
          <input type="checkbox" v-model="keepAliveDraft" @change="patchCfg({ dshKeepAlive: keepAliveDraft })" />
        </label>
        <label class="field row check">
          <span class="label">dsh 崩溃后自动重启 <em>（最多 3 次，1/2/4 秒退避；手动结束 / 重启 / 更新不触发）</em></span>
          <input type="checkbox" v-model="autoRestartDraft" @change="patchCfg({ dshAutoRestart: autoRestartDraft })" />
        </label>
        <!-- 以管理员身份启动：只在 Windows 出现（非 Windows 没有 UAC，也没有 runas 这条路） -->
        <label v-if="isWin" class="field row check">
          <span class="label">以管理员身份启动 <em>（给需要管理员权限的 dsh 插件用；改后需重启 dsh）</em></span>
          <input type="checkbox" v-model="elevatedDraft" @change="patchCfg({ dshElevated: elevatedDraft })" />
        </label>
        <p v-if="isWin && cfg.dshElevated" class="hint">开启后<strong>每次启动都弹一次 UAC</strong>；点「否」回落为普通权限启动（不会半启动）。运行中无法就地提权，故以 runas 起新实例、旧实例退出。结束这种实例同样要管理员权限，会再弹一次 UAC；「重启 / 更新」等于两次弹窗。<span v-if="dsh.admin">当前 uTools 已是管理员，启动时不再弹。</span><br /><strong>uTools 退出时不会自动结束这种实例</strong>（免得退出流程被 UAC 卡住），它会继续运行并占用端口；下次提示「端口已被占用」时点「结束」手动清掉（同样弹 UAC）。<br />想完全免弹窗，可改用「以最高权限运行」的计划任务启动 dsh；思路、<code>schtasks</code> 参数、凭证风险与回滚见 <code>docs/guide-dsh-admin.md</code>（系统层配置，本插件不代为创建）。</p>
      </div>
    </div>

    <div class="fold">
      <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="dshFolds.help" @click="dshToggleHelp">{{ dshFolds.help ? '收起使用说明' : '使用说明' }}</button>
      <div v-if="dshFolds.help" class="guide">
        <p class="guide-use"><strong>启动：</strong>直接 <code>node &lt;那份 dsh&gt;/lib/bin.js web [--no-open]</code>（有全局用全局，否则用插件目录的），不经 npx，不会堆缓存副本。</p>
        <p class="guide-use"><strong>更新：</strong>结束 dsh → 重装「更新版本」里选定的版本（自动＝latest）→ 原本在跑就用新版重启；有全局安装时更新的是全局那份（<code>npm i -g</code>）。</p>
        <p class="guide-use"><strong>dsh 数据：</strong>工作目录为用户主目录，配置与数据由 dsh 自管（默认 <code>~/.dsh</code>），插件不改动。</p>
      </div>
    </div>
    </template>
  </section>
</template>
