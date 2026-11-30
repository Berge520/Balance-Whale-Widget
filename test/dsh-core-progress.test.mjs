// dsh 主控卡「启动/重启/更新」实时进度回显契约。
//
// 两类断言并存：
//   · dsh-progress-core.ts 是**零依赖纯函数**，直接 import 跑真实行为（Node 24 原生类型剥离）。
//     能真跑就别只匹配源码文本 —— 文本断言在实现重写后容易变成永真式。
//   · 组件 / composable 层拿不到运行时（依赖 Vue 与宿主），只能做源码结构断言。
import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import {
  tailOf, elapsedText, phaseOf, phaseOfLatest, changed,
} from '../src/composables/dsh/dsh-progress-core.ts'
import { isPageVisible } from '../src/utils/page-visibility.ts'

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

test('tailOf：去 \\r、去尾部空行、只留尾部 N 行（真实行为）', () => {
  // npm/pnpm 用 \r 刷进度条，清完 \r 会留一串尾部空行；不清就截尾 = 用户看到一片空白
  assert.equal(tailOf('a\nb\nc\n', 2), 'b\nc')
  assert.equal(tailOf('a\r\nb\r\nc', 2), 'b\nc')
  assert.equal(tailOf('a\nb\n\n\n\n', 5), 'a\nb')
  // 全部是空行时返回空串，不能返回 undefined 或抛错
  assert.equal(tailOf('\n\n\n', 5), '')
  assert.equal(tailOf('', 5), '')
  // 行数不足时原样返回，不补空行
  assert.equal(tailOf('only', 10), 'only')
  // 空入参兜底
  assert.equal(tailOf(null, 3), '')
})

test('elapsedText：60 秒分档（真实行为）', () => {
  assert.equal(elapsedText(0), '0 秒')
  assert.equal(elapsedText(59), '59 秒')
  assert.equal(elapsedText(60), '1 分 0 秒')
  assert.equal(elapsedText(125), '2 分 5 秒')
  // 非法输入不抛、不产出 NaN（Number(sec) || 0 把 NaN 收敛成 0）
  assert.equal(elapsedText(NaN), '0 秒')
  // 负数不进上层分支（s < 60 恒真），直接按秒回报 —— 不断言具体文案，
  // 只钉「不抛错、不含 NaN」这条底线
  assert.doesNotMatch(elapsedText(-5), /NaN/)
})

test('phaseOf：规则优先级（与日志行序无关，市场域用它）', () => {
  const rules = [[/foo/, 'FOO'], [/bar/, 'BAR']]
  // foo 在 bar 前面，且规则里 foo 先登记 → 返回 FOO
  assert.equal(phaseOf('foo\nbar', rules, 'none'), 'FOO')
  // 即使 bar 在日志更靠后，规则优先级仍取 foo
  assert.equal(phaseOf('bar\nfoo', rules, 'none'), 'FOO')
  // 都不中 → 兜底
  assert.equal(phaseOf('baz', rules, 'none'), 'none')
  assert.equal(phaseOf('', rules, 'none'), 'none')
})

test('phaseOfLatest：取最近一行（主控域用它，这是关键差异）', () => {
  const rules = [[/foo/, 'FOO'], [/bar/, 'BAR']]
  // 与 phaseOf 的关键差异：bar 在更靠后 → 取 BAR
  assert.equal(phaseOfLatest('foo\nbar', rules, 'none'), 'BAR')
  assert.equal(phaseOfLatest('bar\nfoo', rules, 'none'), 'FOO')
  // 空行被跳过，不会挡住更早的有效行
  assert.equal(phaseOfLatest('foo\n\n\n', rules, 'none'), 'FOO')
  assert.equal(phaseOfLatest('', rules, 'none'), 'none')
  // 真实场景：更新途中尾部同时含「先结束」与「开始更新」，必须报后者
  const real = [[/更新：先结束/, '结束旧dsh'], [/开始更新/, '下载安装']]
  assert.equal(phaseOfLatest('更新：先结束正在运行的 dsh\n开始更新：pkg@1.2.3', real, '兜底'), '下载安装')
  // 若误用 phaseOf，会错误地停在「结束旧dsh」——这条就是当初实测误判的形态
  assert.equal(phaseOf('更新：先结束正在运行的 dsh\n开始更新：pkg@1.2.3', real, '兜底'), '结束旧dsh')
})

test('changed：严格比较（真实行为）', () => {
  assert.equal(changed(1, 1), false)
  assert.equal(changed(1, 2), true)
  assert.equal(changed('a', 'a'), false)
  assert.equal(changed('a', 'b'), true)
  assert.equal(changed('', ''), false)
  assert.equal(changed(false, false), false)
  assert.equal(changed(undefined, ''), true)
})

test('isPageVisible：无 document 环境退回 true（真实行为）', () => {
  // node:test 里没有 document，这正是要兜住的场景：跑测试不能抛
  assert.equal(typeof document, 'undefined')
  assert.equal(isPageVisible(), true)
})

test('两个 1Hz 进度表都必须带可见性闸门与变更检测（与 usePolling 同款约定）', () => {
  for (const rel of ['src/composables/dsh/useDshCoreProgress.ts', 'src/composables/dsh/useDshMarketProgress.ts']) {
    const src = read(rel)
    assert.match(src, /isPageVisible\(\)/, rel + ' 缺可见性闸门')
    assert.match(src, /import \{[^}]*isPageVisible[^}]*\}/, rel + ' 没 import isPageVisible')
    assert.match(src, /import \{[^}]*changed[^}]*\}/, rel + ' 没 import changed')
    // 闸门必须在读宿主之前：隐藏时不该再发 IPC
    const gate = src.indexOf('isPageVisible()')
    const readHost = src.indexOf('services.dsh.progress')
    assert.ok(gate > 0 && readHost > 0 && gate < readHost, rel + ' 闸门必须在读宿主之前')
  }
})

test('两处 250ms 下载轮询也要让路（比 1Hz 还密 4 倍，下载大包要跑几分钟）', () => {
  // 素材下载进度轮询
  const dl = read('src/composables/useDownloadProgress.ts')
  assert.match(dl, /import \{ isPageVisible \} from '\.\.\/utils\/page-visibility'/)
  assert.match(dl, /isPageVisible\(\)\) return/, '下载进度 tick 缺可见性闸门')
  const dlGate = dl.indexOf('isPageVisible()')
  const dlRead = dl.indexOf('downloadProgress?.()')
  assert.ok(dlGate > 0 && dlRead > 0 && dlGate < dlRead, '闸门必须在读宿主之前')
  // 跳读但不停表：终态要靠真读到才判定，擅自停表会让进度盒永久挂着
  assert.doesNotMatch(dl, /isPageVisible\(\)\) \{ dlTickStop/, '隐藏时不许顺手停表')

  // 背景视频下载轮询
  const bg = read('src/components/PageVisualCard.vue')
  assert.match(bg, /import \{ isPageVisible \} from '\.\.\/utils\/page-visibility'/, '背景视频卡片没 import')
  assert.match(bg, /if \(!isPageVisible\(\)\) return/)
  const bgGate = bg.indexOf('isPageVisible()')
  const bgRead = bg.indexOf('props.services.downloadProgress?.()')
  assert.ok(bgGate > 0 && bgRead > 0 && bgGate < bgRead, '闸门必须在读宿主之前')
})

test('切走 Tab 必须停表（否则更新途中切走 → 轮询停 → dshSettle 不跑 → 进度表永远空转）', () => {
  const src = read('src/composables/dsh/useDshStatus.ts')
  const fn = src.slice(src.indexOf('function dshSyncPolling()'), src.indexOf('watch(activeTab'))
  // 非 dev Tab 分支：停轮询之后必须停表
  const leaveBranch = fn.slice(0, fn.indexOf('return'))
  assert.match(leaveBranch, /dshPolling\.stop\(\)/, '切走要停轮询')
  assert.match(leaveBranch, /dshCoreTickStop\(\)/, '切走必须同时停 1Hz 进度表')
  // 只停表、不能清 dshAsync.active（动作还在跑，切回来要能接着显示）
  assert.doesNotMatch(leaveBranch, /dshAsync\.active = false/, '切走不许清 active')
  // 切回来且动作仍在跑 → 恢复进度表（resume=true：保留已耗时与日志尾，不重置）
  assert.match(fn, /if \(dshAsync\.active\) dshCoreTickStart\(dshAsync\.action \|\| '', true\)/)
  // 起表回调要能从快照域拿到（后置注入）
  assert.match(src, /let dshCoreTickStart: \(action: string, resume\?: boolean\) => void/)
  assert.match(src, /dshCoreTickStart\?: \(action: string, resume\?: boolean\) => void/)
})

test('恢复进度表不能重置已耗时与日志尾（resume 语义）', () => {
  const src = read('src/composables/dsh/useDshCoreProgress.ts')
  const fn = src.slice(src.indexOf('function dshCoreTickStart'), src.indexOf('function dshCoreTickStop'))
  // 必须接受 resume 参数并只在非 resume 时重置 —— 切走 2 分钟再切回不能显示「已等 0 秒」
  assert.match(fn, /function dshCoreTickStart\(action: string, resume = false\)/)
  assert.match(fn, /if \(!resume\) \{/)
  const resetBlock = fn.slice(fn.indexOf('if (!resume) {'), fn.indexOf('dsh.coreTicking = true'))
  assert.match(resetBlock, /dshCoreStartedAt = Date\.now\(\)/)
  assert.match(resetBlock, /dsh\.coreElapsed = '0 秒'/)
  assert.match(resetBlock, /dsh\.coreLogTail = ''/)
  // 重置必须全部包在 if (!resume) 里：任何一行跑到块外，恢复时都会被清掉
  const outside = resetBlock.slice(resetBlock.lastIndexOf('}') + 1)
  assert.doesNotMatch(outside, /dsh\.core(Elapsed|LogTail|LastCmd|Phase) =/, '重置字段必须全在 !resume 分支内')
})

test('isPageVisible 的文件头注释必须与实际接入情况一致（防「宣传了没做的」）', () => {
  const util = read('src/utils/page-visibility.ts')
  // 注释里点名的每一处，源码里都必须真的 import 了 isPageVisible。
  // 注释用不带扩展名的模块名（如 useDownloadProgress），别拿完整文件名去比。
  const claimed = [
    ['src/composables/useDownloadProgress.ts', 'useDownloadProgress'],
    ['src/components/PageVisualCard.vue', 'PageVisualCard'],
    ['src/composables/dsh/useDshCoreProgress.ts', 'useDshCoreProgress'],
    ['src/composables/dsh/useDshMarketProgress.ts', 'useDshMarketProgress'],
  ]
  for (const [rel, name] of claimed) {
    assert.ok(util.includes(name), `page-visibility 注释里没提到已接入的 ${name}`)
    assert.match(read(rel), /isPageVisible/, `${rel} 没有真的接入，但注释声称接入了`)
  }
  // 反向：注释里列进「未接入」的，源码里必须真的没接
  const notClaimed = [
    ['src/composables/dsh/useDshNotes.ts', 'useDshNotes'],
    ['src/composables/useCodexWindows.ts', 'useCodexWindows'],
    ['src/composables/useGhAccelOps.ts', 'useGhAccelOps'],
  ]
  for (const [rel, name] of notClaimed) {
    assert.ok(util.includes(name), `page-visibility 的「未接入」清单里没提到 ${name}`)
    assert.doesNotMatch(read(rel), /isPageVisible/, `${rel} 已接入，但注释把它列成了「未接入」`)
  }
})

test('dshDo 的延迟刷新必须走 laterStatus（裸 setTimeout 在卸载后仍会执行）', () => {
  const src = read('src/composables/dsh/useDshActions.ts')
  const start = src.indexOf('function dshDo')
  const end = src.indexOf('function dshClearLog')
  assert.ok(start > 0 && end > start, '定位 dshDo 函数体失败')
  const body = src.slice(start, end)
  // 裸 setTimeout 挡不住组件卸载：token 只挡「被新动作取代」
  assert.doesNotMatch(body, /window\.setTimeout/, 'dshDo 内不许裸 setTimeout')
  assert.match(body, /laterStatus\(\(\) => \{ if \(token === dshAsync\.token\) dshStatus\(\) \}, ms\)/)
})

test('市场忙碌期间主控动作按钮置灰（两条链路抢同一份 profile）', () => {
  const panel = read('src/composables/dsh/useDshMainPanel.ts')
  // dshBusy 必须并入市场忙碌 getter
  assert.match(panel, /dshBusy = computed\(\(\) =>[^\n]*dshMarketBusyOf\(\)/)
  assert.match(panel, /dshMarketBusyOf\?: \(\) => boolean/)
  // 主文件按 getter 后置注入，取市场域的真实 busy ref
  const main = read('src/composables/useDsh.ts')
  assert.match(main, /dshMarketBusyOf: \(\) => dshMarketDomain\.dshMarketBusy\.value/)
})

test('宿主日志文案与前端阶段规则的耦合有注释钉住', () => {
  const host = read('public/preload/lib/dsh.js')
  // update() 前要有「文案被前端阶段判定当判据」的提示，改词时能被看见
  const idx = host.indexOf('function update()')
  const before = host.slice(Math.max(0, idx - 800), idx)
  assert.match(before, /DSH_CORE_PHASE_RULES|阶段判定/, 'update() 前缺少文案耦合提示')
})

test('市场进度复用公共纯逻辑，但仍保留被测试钉死的函数名与 taskkill 规则', () => {
  const src = read('src/composables/dsh/useDshMarketProgress.ts')
  assert.match(src, /import \{[^}]*tailOf[^}]*elapsedText[^}]*phaseOf[^}]*\} from '\.\/dsh-progress-core'/)
  // 这三个函数名被 dsh-market-progress.test.mjs 钉死，不能抽走
  for (const fn of ['function dshMarketTailOf', 'function dshMarketElapsedText', 'function dshMarketPhaseText']) {
    assert.match(src, new RegExp(fn.replace(/ /g, '\\s+')))
  }
  // taskkill 兜底必须在「pnpm 正在执行」之前，且规则仍在本文件
  assert.match(src, /taskkill\|已结束外部启动的 dsh\|kill -TERM/)
})

test('主控进度域复用公共纯逻辑，用 dshProgress 而非 dshStatus', () => {
  const src = read('src/composables/dsh/useDshCoreProgress.ts')
  assert.match(src, /export function useDshCoreProgress\(/)
  assert.match(src, /from '\.\/dsh-progress-core'/)
  assert.match(src, /services\.dsh\.progress\?\.\(\)/)
  // 绝不探端口：1Hz 起 netstat 会白起几百次
  assert.ok(!/services\.dsh\.status/.test(src), '主控进度域不该读 dshStatus')
  // core* 字段写进共享快照
  for (const k of ['coreElapsed', 'coreLogTail', 'coreLastCmd', 'corePhase']) {
    assert.match(src, new RegExp(`dsh\\.${k} =`))
  }
})

test('主控进度表 start/stop 成对，ticking 挂快照', () => {
  const src = read('src/composables/dsh/useDshCoreProgress.ts')
  assert.match(src, /window\.setInterval\(dshCoreTick, DSH_CORE_TICK_MS\)/)
  assert.match(src, /dsh\.coreTicking = true/)
  assert.match(src, /function dshCoreTickStop\(\)/)
  assert.match(src, /dsh\.coreTicking = false/)
  // 起表先清旧表，但不把 ticking 置回 false（否则 v-if 进度区渲染不出来）
  assert.match(src, /if \(dshCoreTickTimer\) \{ window\.clearInterval\(dshCoreTickTimer\); dshCoreTickTimer = 0 \}/)
})

test('接线：动作域起表，快照域收表 + 卸载停表', () => {
  const actions = read('src/composables/dsh/useDshActions.ts')
  assert.match(actions, /dshCoreTickStart/)
  assert.match(actions, /dshCoreTickStop/) // catch 分支兜底停表
  // 起表只在异步动作分支（stop 是同步语义）
  const settle = read('src/composables/dsh/useDshStatus.ts')
  assert.match(settle, /dshCoreTickStop\(\)/)
  assert.match(settle, /coreTicking: false/)
  // onUnmounted 里也停表
  const unmountBlock = settle.slice(settle.indexOf('onUnmounted'))
  assert.match(unmountBlock, /dshCoreTickStop\(\)/)
})

test('主文件装配：建进度域、注入起/收表、返回进度域', () => {
  const src = read('src/composables/useDsh.ts')
  assert.match(src, /useDshCoreProgress\(\{[^}]*dsh/)
  assert.match(src, /dshCoreTickStart,/) // 注入动作域
  assert.match(src, /dshCoreTickStop/) // 注入快照域（setDshStatusDeps）
  assert.match(src, /\.\.\.dshCoreProgress/) // 返回给卡片
})

test('卡片进度区放卡头不折叠，读 dsh.coreTicking', () => {
  const card = read('src/views/DshMainCard.vue')
  assert.match(card, /v-if="dsh\.coreTicking" class="dsh-core-progress"/)
  assert.match(card, /dsh\.coreElapsed/)
  assert.match(card, /dsh\.corePhase/)
  assert.match(card, /dsh\.coreLastCmd/)
  assert.match(card, /dsh\.coreLogTail/)
  // 进度区在「更新版本」行之后、「自动刷新」开关之前 —— 即卡头常驻区，不在 dshFolds.versions 折叠里
  const updateRow = card.indexOf('dsh-update-row')
  const progress = card.indexOf('dsh-core-progress')
  const autoRefresh = card.indexOf('自动刷新版本')
  assert.ok(updateRow < progress && progress < autoRefresh, '进度区必须在卡头更新行与自动刷新之间')
  // 滚底 watch 收在卡片内（DOM 归卡片，进度子域只算字段）
  assert.match(card, /watch\(\(\) => props\.dsh\.coreLogTail/)
})

test('进度区无障碍与结构和市场卡对齐', () => {
  const card = read('src/views/DshMainCard.vue')
  const market = read('src/views/DshMarketCard.vue')
  // 动态进度区要给读屏一个活区（项目先例：FocusView 的 todo-undo）
  assert.match(card, /class="dsh-core-progress" role="status" aria-live="polite"/)
  // 「实时输出」这行必须是 <p>，与市场卡的 <p class="mkt-progress-k"> 同形；
  // 写成裸 <span>（display:block）结构不对称，也和「执行的命令」那块不一致
  assert.match(card, /<p class="dsh-core-progress-k">实时输出<\/p>/)
  assert.match(market, /<p class="mkt-progress-k">实时输出<\/p>/)
})

test('主控阶段判定用「最近事件」语义（phaseOfLatest），不是规则优先级', () => {
  const src = read('src/composables/dsh/useDshCoreProgress.ts')
  // 必须 import 并调用 phaseOfLatest；用 phaseOf 会把「npm 已在下载」误报成「正在结束旧的 dsh」
  assert.match(src, /import \{[^}]*phaseOfLatest[^}]*\} from '\.\/dsh-progress-core'/)
  // 用局部 tail 变量传参（变更检测需要），关键是走 phaseOfLatest 而非 phaseOf
  assert.match(src, /phaseOfLatest\(tail, DSH_CORE_PHASE_RULES/)
  // 不允许退回整段匹配的 phaseOf（旧实现，日志累积时会误判早阶段）
  assert.ok(!/[^t]phaseOf\(tail/.test(src), '主控阶段判定不许用整段匹配的 phaseOf')
})
