<script lang="ts" setup>
/*
 * 「开发者」Tab → dsh 插件开关 / 批量隔离卡（P2 第二刀第五张，从 App.vue 原位搬出）。
 *
 * 与其余 dsh 卡同一个搬法：只搬模板、不搬状态。dshIsolate* / dshPatch* / dshBackup* 全部由
 * useDsh（→ useDshIsolate / useDshPatchBackup）持有，父级 toggleDevCard('dshIsolate')
 * 那处非模板调用点照旧走同一个 devFolds.dshIsolate。
 *
 * 原模板里有几处就地写父级 reactive（折叠开合、待确认计划、保留份数 / 改名的输入草稿），
 * 搬进组件后会被 vue/no-mutating-props 拦下，故各自收敛成 useDsh 里的动作函数（*Toggle* /
 * *Input / *Cancel），这里只调用、不写值。
 * msgCls 直接就地 import（模板里要用，不再经 props 转一趟）。
 */
import { msgCls, type Flash } from '../composables/useFlash'
// 宿主 API 的结果形状一律从 types/services 取（单一来源），不在这里另抄一份局部类型
import type { DshBackupListResult, DshBackupSnapshot, DshIsolateCandidate, DshIsolateCandidatesResult, DshIsolatePlan, DshPatchItem } from '../types/services'

// 分组 / 子层是自己算出来的视图结构（useDshIsolate 的 dshIsolateGroups / dshIsolateSubLevels 同形）
type IsoGroup = { key: string; label: string; hint: string; items: DshIsolateCandidate[] }
type IsoSubLevel = { key: string; label: string; hint: string; head: boolean; items: DshIsolateCandidate[] }
type IsoState = { list: boolean; help: boolean }

defineProps<{
  cardOn: (tab: string, key: string) => boolean
  cardCls: (key: string) => Record<string, boolean>
  open: boolean
  loaded: boolean
  toggle: () => void
  dshIsolate: DshIsolateCandidatesResult | null
  // 批量隔离自己的回执（与逐条开关的 dshPatchFlash 分开两条消息行，见原注释）
  dshIsolateFlash: Flash
  dshIsolateBusy: boolean
  dshIsolateFolds: IsoState
  dshIsolateSummary: string
  dshIsolatePicked: Set<string>
  dshIsolateGroups: IsoGroup[]
  dshIsolateTierFolds: Record<string, boolean>
  dshIsolateGroupBy: string
  dshIsolatePlan: { changedCount: number; plans: DshIsolatePlan[] } | null
  dshPatchFlash: Flash
  dshPatchPending: string
  dshBackups: DshBackupListResult | null
  dshBackupFlash: Flash
  dshBackupFolds: { list: boolean }
  dshKeepDraft: number | null
  dshKeepBusy: boolean
  dshRestoreConfirm: string
  dshRenameFor: string
  dshRenameText: string
  dshDeleteConfirm: string
  maxBatch: number
  isImeComposing: (e: Event) => boolean
  dshIsolateRefresh: (e?: Event) => void
  dshBackupCreate: (e?: Event) => void
  dshIsolatePreview: (e?: Event) => void
  dshIsolateAll: () => void
  dshIsolateNoneDisabled: () => void
  dshIsolateTogglePick: (id: string) => void
  dshIsolateSetGroupBy: (v: 'tier' | 'state' | 'both') => void
  dshIsolateToggleTier: (key: string) => void
  dshIsolateGroupCount: (g: IsoGroup) => number
  dshIsolateSubLevels: (g: IsoGroup) => IsoSubLevel[]
  dshIsolateActionText: (a: string) => string
  dshIsolateConfirm: () => void
  dshIsolatePlanCancel: () => void
  dshIsolateFoldsToggleList: (e?: Event) => void
  dshIsolateFoldsToggleHelp: () => void
  dshPatchToggle: (it: DshPatchItem) => void
  dshBackupToggleList: () => void
  dshKeepDraftInput: (v: string) => void
  dshSaveKeep: () => void
  dshPruneNow: () => void
  dshBackupTime: (s: DshBackupSnapshot) => string
  dshBackupReasonText: (r: string) => string
  dshBackupRestore: (dirName: string) => void
  dshToggleKnownGood: (s: DshBackupSnapshot) => void
  dshRenameStart: (s: DshBackupSnapshot) => void
  dshDeleteSnapshot: (dirName: string) => void
  dshRenameTextInput: (v: string) => void
  dshRenameSave: () => void
  dshRenameCancel: () => void
}>()
</script>

<template>
    <!-- [dsh] 插件开关 / 批量隔离（E2 + E3 合并卡）
         合并理由：两卡改的是**同一个文件、同一个 profile、同一套快照**，差别只在粒度与候选范围。
         而候选范围不一致是会让人迷路的 —— E2 只列 patch 里已有的 12 条，用户想禁的第三方插件
         往往不在其中，在 E2 卡里根本找不到，得切到 E3 卡才行，而 E2 卡完全没提示这一点。 -->
    <section v-if="cardOn('dev', 'dshIsolate')" class="card dsh-card" :class="cardCls('dshIsolate')" data-search="dshIsolate">
      <div class="card-head">
        <h2 class="card-toggle" @click="toggle">
          <span class="caret">{{ open ? '▾' : '▸' }}</span>dsh 插件开关
          <span v-if="!open" class="card-sum">
            <template v-if="loaded">{{ dshIsolateSummary }}</template>
            <template v-else>点击展开读取</template>
          </span>
        </h2>
      </div>
      <template v-if="open">
        <p class="hint">
          改的是用户层 patch（<code>cordis.patch.yml</code>）。<strong>两种改法</strong>：
          行尾按钮<strong>逐条</strong>即时改；或勾选后点「预览改动」→「确认隔离」<strong>批量改</strong>。
          <strong>未勾选的条目不会改动</strong> —— 批量那侧的「隔离」不是「全部禁用」。
        </p>
        <p class="hint">
          ⚠️ 候选 = <strong>patch 里已有的条目</strong> ∪ <strong>组装树里读到的插件</strong>。
          后者写进去等于<strong>新加</strong>一条 patch，带前端界面的插件这样禁不掉
          （加载入口在 <code>package.json</code> 的 <code>dependencies</code> 里）；
          纯服务端插件（cost-meter / modlens / mnemon 等）才可靠生效。
          <br>⚠️ <strong>写入前强制建快照</strong>，建不出来就中止，不会改完无法回滚。
          <br>⚠️ <strong>启用需重启</strong>：patch 热重载是<strong>单向</strong>的 —— 加 <code>disabled</code> 即时生效，
          但<strong>删掉不恢复</strong>，所以「启用」后要重启 dsh。
        </p>
        <div class="btn-row">
          <button class="utils-btn utils-primary" :disabled="dshIsolateBusy" @click="dshIsolateRefresh()">{{ dshIsolateBusy ? '读取中…' : '刷新清单' }}</button>
          <button class="secondary utils-btn utils-secondary" @click="dshBackupCreate()">立即备份</button>
          <button class="secondary utils-btn utils-secondary" :disabled="dshIsolateBusy" @click="dshIsolatePreview()">预览改动</button>
        </div>
        <!-- ⚠️ 「说明」不能放进上面那个 .btn-row：.btn-row 的 `flex: 1` 会展开成 `flex-basis: 0`，
             而 .link-btn 的 `padding: 0` 让「文字撑出宽度」这条退路也没了 —— 两者相加宽度恒为 0，
             按钮看得见却点不到（点击落到邻座的「预览改动」上）。
             所以独立成 .fold 一行；位置放在整卡最后 —— 本 Tab 多数卡（主控 / 转储 / 用量 / 开关 / 市场 / Codex）
             都把「说明」收在末尾（导出卡没有说明、诊断卡的说明嵌在「已安装」分支内，是两处例外）。
             说明是补充信息，不该插在「候选 → 预览 → 确认」这条动作链中间。 -->
        <!-- 两个回执各自一条：逐条开关归 dshPatchFlash，批量隔离归 dshIsolateFlash，
             快照（还原/删除/命名/清理）归列表内的 dshBackupFlash（见下方快照折叠区）—— 三件事
             三行，否则点「禁用」会在同一条消息行里覆盖掉上一句「已隔离：改了 N 条」。 -->
        <p v-if="dshPatchFlash.msg" class="msg" :class="msgCls(dshPatchFlash)">{{ dshPatchFlash.msg }}</p>
        <p v-if="dshIsolateFlash.msg" class="msg" :class="msgCls(dshIsolateFlash)">{{ dshIsolateFlash.msg }}</p>

        <label v-if="dshIsolate?.ok" class="field row">
          <span class="label">写入位置</span>
          <span class="ver" :title="dshIsolate.file">{{ dshIsolate.file }}</span>
        </label>

        <template v-if="dshIsolate && !dshIsolate.ok">
          <p class="hint">{{ dshIsolate.error || '读取候选失败，请稍后重试。' }}</p>
        </template>

        <template v-else-if="dshIsolate">
          <p v-if="!dshIsolate.items?.length" class="hint">
            没有可隔离的候选：patch 里还没有条目，也未从组装树读到插件。
          </p>

          <template v-else>
            <div class="fold">
              <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="dshIsolateFolds.list" @click="dshIsolateFoldsToggleList()">
                {{ dshIsolateFolds.list ? '收起候选' : '展开候选' }}（已勾 {{ dshIsolatePicked.size }} / 共 {{ dshIsolate.items.length }} 条）
              </button>
              <!-- 用小胶囊样式而不是 .btn-row：上一行是 12px 的下划线链接，
                   放进 .btn-row 会被 `flex: 1` 撑成两个等宽大按钮，一行小链接配一行大按钮，
                   视觉重量差太多（同类小控件见下面的分组轴切换） -->
              <div class="iso-axis iso-pick-row">
                <button class="iso-axis-btn" @click="dshIsolateAll()">全选</button>
                <button class="iso-axis-btn" :title="'只勾当前确定启用中的条目（超过 ' + maxBatch + ' 条时会自动停在上限）'" @click="dshIsolateNoneDisabled()">只选启用中的</button>
              </div>
            </div>
            <!-- 一次写入有上限（MAX_BATCH）。超过就必须说清楚，否则用户以为「全选 = 全禁」，
                 而实际只写进去前 100 条 —— 这正是早先候选被截断时的静默失效形态。
                 现在宿主是「超限直接拒绝」而不是截断，所以这里说「会被拦下」而不是「会分批」 -->
            <p v-if="dshIsolatePicked.size > maxBatch" class="hint">
              ⚠️ 已勾 <strong>{{ dshIsolatePicked.size }}</strong> 条，超过单次上限
              <strong>{{ maxBatch }}</strong> 条，点「预览改动」会被拦下。
              先点「只选启用中的」缩小范围；已禁用的无需再禁。
            </p>
            <div v-if="dshIsolateFolds.list" class="patch-list">
              <!-- 分组轴切换放在列表内部：它只对下面这堆候选有意义，列表没展开时露在外面就是个悬空控件。
                   也避开了 .btn-row 的 `flex: 1` —— 进去会被无差别撑成大按钮 -->
              <div class="iso-axis">
                <span class="iso-axis-label">分组</span>
                <button
                  class="iso-axis-btn"
                  :class="{ 'iso-axis-on': dshIsolateGroupBy === 'tier' }"
                  @click="dshIsolateSetGroupBy('tier')"
                >
                  按来源
                </button>
                <button
                  class="iso-axis-btn"
                  :class="{ 'iso-axis-on': dshIsolateGroupBy === 'state' }"
                  @click="dshIsolateSetGroupBy('state')"
                >
                  按启用状态
                </button>
                <button
                  class="iso-axis-btn"
                  :class="{ 'iso-axis-on': dshIsolateGroupBy === 'both' }"
                  @click="dshIsolateSetGroupBy('both')"
                >
                  按来源+状态
                </button>
              </div>
              <!-- 单轴（按来源 / 按状态）与双轴（按来源+状态）共用这一层渲染：
                   单轴时 dshIsolateSubLevels 回一个「无头层」直接把 g.items 交出去；
                   双轴时外层组 items 恒空、条数都在子组里，每个子组各成一个带头层。
                   两层共用同一段行模板（含徽章与行尾开关按钮）——
                   早先这两层各抄了一份一模一样的行模板，改一处漏一处，加个徽章得改两遍。 -->
              <template v-for="g in dshIsolateGroups" :key="g.key">
                <div class="iso-tier">
                  <button class="link-btn utils-btn utils-secondary" @click="dshIsolateToggleTier(g.key)">
                    {{ dshIsolateTierFolds[g.key] ? '▸' : '▾' }} {{ g.label
                    }}（{{ dshIsolateGroupCount(g) }} 条）
                  </button>
                  <span class="iso-tier-hint">{{ g.hint }}</span>
                </div>
                <template v-if="!dshIsolateTierFolds[g.key]">
                  <template v-for="lvl in dshIsolateSubLevels(g)" :key="lvl.key">
                    <!-- 双轴时的内层组头：用 iso-tier-sub 与主组头拉开层级。
                         单轴时 dshIsolateSubLevels 只回一个「无头层」（head 为 false），不渲染组头。 -->
                    <div v-if="lvl.head" class="iso-tier iso-tier-sub">
                      <button class="link-btn utils-btn utils-secondary" @click="dshIsolateToggleTier(lvl.key)">
                        {{ dshIsolateTierFolds[lvl.key] ? '▸' : '▾' }} {{ lvl.label }}（{{ lvl.items.length }} 条）
                      </button>
                      <span class="iso-tier-hint">{{ lvl.hint }}</span>
                    </div>
                    <template v-if="!lvl.head || !dshIsolateTierFolds[lvl.key]">
                      <label
                        v-for="it in lvl.items"
                        :key="it.id"
                        class="patch-item iso-item"
                        :class="{ 'patch-off': it.disabled === true }"
                      >
                        <input type="checkbox" :checked="dshIsolatePicked.has(it.id)" @change="dshIsolateTogglePick(it.id)">
                        <span class="patch-id" :title="it.source === 'patch' ? `patch 第 ${it.line} 行` : `不在 patch 里，隔离会新加一条${it.bundle ? '（来自 ' + it.bundle + '）' : ''}`">{{ it.id }}</span>
                        <span v-if="it.source === 'plugin'" class="patch-tag">新加</span>
                        <span v-if="it.hasConfig" class="patch-tag">带 config</span>
                        <span v-if="it.expression" class="patch-tag" title="启用状态由 !!js 表达式决定，市场不会覆盖它">表达式</span>
                        <span
                          class="patch-state"
                          :class="it.disabled === true ? 'state-off' : it.disabled === false ? 'state-on' : 'state-unknown'"
                        >{{ it.disabled === true ? '已禁用' : it.disabled === false ? '启用中' : '状态未知' }}</span>
                        <!-- 行尾即时开关：只有「已经在 patch 里」的条目才给。
                             不在 patch 里的（source=plugin）想禁只能靠批量那条路 —— 宿主 dshPatchToggle 要求该 id
                             已在 patch 中存在，单条切换做不到「新加」，硬给按钮必然报「patch 里没有这条」。
                             状态未知的也不给：连它现在开没开都不知道，就不该让一键把它翻过去。 -->
                        <button
                          v-if="it.source === 'patch' && it.disabled !== undefined"
                          class="secondary patch-btn utils-btn utils-secondary"
                          :disabled="!!dshPatchPending"
                          @click.prevent="dshPatchToggle({ id: it.id, disabled: it.disabled, hasConfig: it.hasConfig, line: it.line })"
                        >{{ dshPatchPending === it.id ? '写入中…' : (it.disabled ? '启用' : '禁用') }}</button>
                      </label>
                    </template>
                  </template>
                </template>
              </template>
            </div>
          </template>

          <!-- 待确认的改动计划：写之前把「会动哪几行」逐条摆出来，这是 §5.2 的硬要求 -->
          <template v-if="dshIsolatePlan">
            <p class="hint">
              将改动 <strong>{{ dshIsolatePlan.changedCount }}</strong> 条（行号按<strong>改动前</strong>的文件算）：
            </p>
            <div class="patch-list">
              <div v-for="p in dshIsolatePlan.plans" :key="p.id" class="patch-item" :class="{ 'patch-off': p.action === 'noop' }">
                <span class="patch-id">{{ p.id }}</span>
                <span class="patch-tag">{{ dshIsolateActionText(p.action) }}</span>
                <span class="patch-state">{{ p.line ? `第 ${p.line} 行` : '追加到末尾' }}</span>
              </div>
            </div>
            <div class="btn-row">
              <button class="danger utils-btn utils-danger" :disabled="dshIsolateBusy" @click="dshIsolateConfirm()">{{ dshIsolateBusy ? '写入中…' : '确认隔离（先建快照）' }}</button>
              <button class="secondary utils-btn utils-secondary" @click="dshIsolatePlanCancel()">取消</button>
            </div>
          </template>
        </template>

        <!-- 快照：写前自动建的那些 + 手动备份的，都在这里回滚。
             放在候选与「待确认计划」之后 —— 快照是**事后回滚**用的，不是写入流程的一环。
             早先它夹在说明与候选之间，把「预览改动 → 确认隔离」这条动作链硬生生截断，
             用户从预览滚到确认要跨过整块快照管理（份数/还原/命名/删除/清理）。 -->
        <div class="fold">
          <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="dshBackupFolds.list" @click="dshBackupToggleList()">
            {{ dshBackupFolds.list ? '收起快照' : '展开快照' }}（{{ dshBackups?.snapshots?.length || 0 }} 份，保留最近 {{ dshBackups?.max ?? 20 }} 份）
          </button>
          <div v-if="dshBackupFolds.list">
            <p v-if="dshBackups && !dshBackups.ok" class="hint">{{ dshBackups.error || '快照列表读取失败。' }}</p>
            <template v-else>
              <!-- 保留份数：已知良好与手动命名的快照不参与轮转，所以实际留的会比这个数多 -->
              <div class="bak-keep">
                <span class="label">保留份数</span>
                <input
                  class="bak-keep-input"
                  type="number"
                  :min="dshBackups?.keepMin ?? 1"
                  :max="dshBackups?.keepMax ?? 200"
                  :value="dshKeepDraft ?? (dshBackups?.max ?? 20)"
                  @input="dshKeepDraftInput(($event.target as HTMLInputElement).value)"
                />
                <button class="secondary patch-btn utils-btn utils-secondary" :disabled="dshKeepDraft === null || dshKeepBusy" @click="dshSaveKeep()">
                  {{ dshKeepBusy ? '保存中…' : '保存' }}
                </button>
                <button class="secondary patch-btn utils-btn utils-secondary" @click="dshPruneNow()">立即清理</button>
                <span class="hint bak-keep-note">「已知良好」与手动命名的备份不计入此数</span>
              </div>

              <p v-if="!dshBackups?.snapshots?.length" class="hint">还没有快照。</p>
              <template v-else>
                <p class="hint" :title="dshBackups.root">存放在 <code>whale-dsh-backup/</code>（与 dsh 配置同目录，可自行删除）</p>
                <!-- 快照卡自己的回执，**必须挨着列表**：还原 / 删除 / 命名的按钮都在列表里，
                     回执却挂在整卡顶部（上面那条 dshPatchFlash）—— 点完按钮视线落在列表底部，
                     颜色相近的 12px 小字在视野之外，等于没有回执（2026-09-24 用户报
                     「快照点击恢复不知道成没成功」）。两条都画：恢复的是「有没有成功」，
                     顶部那条是「patch 现在几条」。 -->
                <p v-if="dshBackupFlash.msg" class="msg bak-flash" :class="msgCls(dshBackupFlash)">{{ dshBackupFlash.msg }}</p>
                <div v-for="s in dshBackups.snapshots" :key="s.dirName" class="bak-item" :class="{ 'bak-known': s.knownGood }">
                  <div class="bak-line">
                    <span class="bak-time">{{ dshBackupTime(s) }}</span>
                    <span v-if="s.knownGood" class="bak-known-tag" title="不会被自动清理">已知良好</span>
                    <!-- 快照文件被外部删过/改过时标出来，并把「还原」置灰 —— 让用户在这里就看到
                         「这份还原不了」，而不是点下去等宿主报错（那次点击是白点的） -->
                    <span v-if="s.damaged" class="bak-damaged-tag" title="快照文件已缺失或被修改，无法还原">已损坏</span>
                    <span v-if="s.name" class="bak-name" :title="s.name">{{ s.name }}</span>
                    <span v-if="s.reason" class="bak-reason">{{ dshBackupReasonText(s.reason) }}</span>
                    <span class="bak-meta">{{ s.present }}/{{ s.total }} 个文件</span>
                  </div>
                  <!-- 系统记的「这是对谁做的什么操作」：市场那条链路里同名原因会堆成十几份，
                       光看原因（如「市场安装前」×12）分不出哪份是为了回滚哪个包，所以把
                       宿主拼好的 note（形如「安装 dshmarket@1.65.1」）独立一行说出来。
                       ⚠️ 为什么与上面那行分开而不是并排（2026-09-25 用户反馈「能不能更明确点」）：
                       并排时它只是时间戳后面一枚 11px 小徽章，与「已知良好」「3/3 个文件」
                       混在一条线上，读起来像又一个状态标签而不是一句话；换成独立一行 +
                       前置的「记录」标签，才能一眼看出这是「动作 + 包名 + 版本」的完整陈述。
                       ⚠️ 与上面的 name **同时显示而非互斥**：name 是用户起的名，
                       改过名的快照照样要看得出它当初是给哪个包建的。 -->
                  <p v-if="s.note" class="bak-note-row">
                    <span class="bak-note-tag">记录</span>
                    <span class="bak-note" :title="s.note">{{ s.note }}</span>
                  </p>
                  <div class="bak-actions">
                    <button
                      class="secondary patch-btn utils-btn utils-secondary"
                      :class="{ 'bak-confirm': dshRestoreConfirm === s.dirName }"
                      :disabled="s.damaged"
                      :title="s.damaged ? '快照文件已缺失或被修改，无法还原' : ''"
                      @click="dshBackupRestore(s.dirName)"
                    >{{ dshRestoreConfirm === s.dirName ? '确认还原' : '还原' }}</button>
                    <button class="secondary patch-btn utils-btn utils-secondary" @click="dshToggleKnownGood(s)">{{ s.knownGood ? '取消标记' : '标为已知良好' }}</button>
                    <button class="link-btn utils-btn utils-secondary" @click="dshRenameStart(s)">{{ s.name ? '改名' : '命名' }}</button>
                    <button class="link-btn bak-del utils-btn utils-secondary" :class="{ 'bak-confirm': dshDeleteConfirm === s.dirName }" @click="dshDeleteSnapshot(s.dirName)">
                      {{ dshDeleteConfirm === s.dirName ? '确认删除' : '删除' }}
                    </button>
                  </div>
                  <div v-if="dshRenameFor === s.dirName" class="bak-rename">
                    <input
                      class="bak-rename-input"
                      type="text"
                      maxlength="40"
                      placeholder="给这份快照起个名字（如「装插件前」）"
                      :value="dshRenameText"
                      @input="dshRenameTextInput(($event.target as HTMLInputElement).value)"
                      @keyup.enter="!isImeComposing($event) && dshRenameSave()"
                      @keyup.esc="!isImeComposing($event) && dshRenameCancel()"
                    />
                    <button class="secondary patch-btn utils-btn utils-secondary" @click="dshRenameSave()">保存</button>
                    <button class="link-btn utils-btn utils-secondary" @click="dshRenameCancel()">取消</button>
                  </div>
                </div>
              </template>
            </template>
          </div>
        </div>

        <div class="fold">
          <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="dshIsolateFolds.help" @click="dshIsolateFoldsToggleHelp()">{{ dshIsolateFolds.help ? '收起说明' : '说明' }}</button>
          <div v-if="dshIsolateFolds.help" class="guide">
            <p class="guide-use"><strong>清单为何有 200 多条：</strong>候选 = <strong>patch 里已有的条目</strong> ∪ <strong>组装树里读到的插件</strong>。只列前者会让你想禁的第三方插件找不到入口；后者写进去等于<strong>新加</strong>一条 patch。实测常有 200 条以上，用上方分组轴收窄。</p>
            <p class="guide-use"><strong>候选为何读组装树：</strong>写入<strong>不存在的 id</strong> 时，dsh 只在 stderr 打一行 <code>patch: entry "X" not found</code>、退出码 0、启动照常，即「写坏了不报错」。所以候选取真实存在的条目，让你<strong>勾不到拼错的 id</strong>；读不到组装树时降级为只有 patch 条目。</p>
            <p class="guide-use"><strong>禁用怎么写：</strong>已有条目只改该行的 <code>disabled</code>；没有就在文件末尾追加 <code>- id: X</code> + <code>disabled: true</code>（后者覆盖前者，末尾优先级最高）。整份文件<strong>不重新序列化</strong>，注释、引号风格、键顺序原样保留。</p>
            <p class="guide-use"><strong>单条与批量：</strong>行尾按钮立即写入一条；「预览改动」是 <strong>dryRun</strong>，只算不写，确认后才写。批量改多条时行号会顺延，故<strong>从后往前</strong>改、<strong>一次写盘</strong>，不会半截写入。</p>
            <p class="guide-use"><strong>「隔离」不是「全禁」：</strong>只操作<strong>显式勾选</strong>的条目，改动范围可追溯到一份真实读到的清单。</p>
            <p class="guide-use"><strong>一次最多写 100 条：</strong>超过会被拦下并提示缩小范围（点「只选启用中的」最快）。<strong>是拒绝，不是分批</strong>，不会出现「以为全禁、其实只写前 100 条」的静默失效。</p>
            <p class="guide-use"><strong>三个分组轴：</strong>「按来源」看这条属于谁（你的 patch / 第三方插件 / dsh 官方框架），「按启用状态」看现在开没开，「按来源+状态」叠起来看。官方框架默认折叠，避免淹没要操作的插件。</p>
            <p class="guide-use"><strong>「状态未知」：</strong>宿主没读到该条目的 dump 状态（组装树读取降级）时显示<strong>黄色虚线</strong>，不标成「启用中」；「只选启用中的」也只勾<strong>确定</strong>的条目。</p>
            <p class="guide-use"><strong>已禁用的条目：</strong>勾了也不重复写，计划里标「已是禁用（不动）」，回执说「改了 N 条」而非「N 条已隔离」。</p>
            <p class="guide-use"><strong>为什么每次备份：</strong>dsh 对写坏的 patch <strong>不报错</strong>，所以写完<strong>回读磁盘校验</strong>，改动前必建快照：宁可不让改，也不能改完不可撤销。</p>
            <p class="guide-use"><strong>还原是整文件覆盖：</strong>热重载单向（删行不恢复），只有让文件回到改动前的完整内容才有效。代价是<strong>会一并回退这份文件上的其他改动</strong>。快照<strong>绝不包含</strong> <code>.credentials.yaml</code> 等凭据。</p>
          </div>
        </div>
      </template>
    </section>
</template>
