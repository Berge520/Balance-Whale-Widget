/*
 * settings 域模块：「按项清除本地数据」（P1 宿主切面第二十六域）。
 *
 * 原样从 settings.js 搬出（docs/spec/13-evolution.md §13.4），方法体一字未改，
 * 唯一改动是把原先直接引用的装配层名字改成下方 `deps` 解构出来的同名变量。
 * `errMsg` 例外：它是 `util` 的零依赖叶子，域内直接 require，不占用注入位。
 *
 * 依赖一律注入：本域要碰存储键、磁盘缓存、素材模块、挂件窗与推送 —— 全属装配层闭包与能力层，
 * 域内顶层 require 会把这些拖进设置页首屏，也容易成环。**不得 require settings**。
 *
 * 为什么不并入别的域：它是「跨全部存储项」的编排（配置 / 账本 / 凭据 / 素材 / 待办 / 窗口锚点），
 * 任何单域都只覆盖自己那一片；单独成域后，新增存储键时「往哪加一项」只有一个落笔点。
 */
module.exports = (deps) => {
  const { errMsg } = require('../util')
  const {
    K, utools, logErr, diskCache, holidays, defaultConfig,
    winAlive, clearTimer, resetAnchorCache, resetBalanceCache, clearTodo, clearFocus, resetLedgerCursors,
    readConfig, patchConfig, pushConfig, pushTodo, pushFocusStats, emitTodoChange, emitFocusChange,
    sendToWidget, destroyWidget, ensureWidget, clearMarketCache,
    sounds, skins, bubbles, media, dshUsage, diagnostics, dshDump, clearCodexCache,
  } = deps

  // 按项清除本地数据：opts = { secrets, config, ledger, window, sounds, skins, bubbles, media, bubble, todo }，为 true 的项才会被清除。
  // 各项覆盖的键（务必与新增存储键同步，否则会「清不干净」）：
  //   config  = whale:config + whale:models + whale:timer + whale:cnHolidays（节假日覆盖层属于设置）
  //   ledger  = whale:ledger + whale:codex + whale:dshUsage（用量类派生缓存与账本同源）
  //   window  = whale:window + whale:update + dsh 版本/查询标记/说明正文/自动刷新偏好 + dsh 诊断/转储/市场目录缓存
  //   secrets = whale:secrets（加密，含 API Key / 平台 Token / 模型密钥 / SMTP 凭据）
  //   sounds/skins/bubbles/media = 对应元信息键 + 磁盘文件
  //   todo    = whale:todo + whale:focus（待办清单与专注统计合成一项：都是用户的长期记录，
  //             清清单不该顺手抹掉专注历史、反之亦然，故由用户一次显式勾选、一次清两处）
  //   bubble  = 按压气泡「文案 + 配图」两处的组合语义：重置 config.bubble / config.bubbleOn（文案、队列、开关）
  //             + 清 whale:bubbles 磁盘配图。按压气泡数据天然分散在这里两处，用户要的是「整个功能回到默认」，
  //             故单列一项；它与 config（清整个配置）并非互斥，两个都勾只是多做一次同样的重置，无副作用。
  // 任一项失败都会在返回值 ok:false + error 里点名（以前只打日志恒报成功，用户以为清干净了）
  // 卸载 uTools 插件不会删除这些数据，需要彻底清除时由设置页调用。
  function clearAllData(opts) {
    const o = opts && typeof opts === 'object' ? opts : {}
    const wasVisible = winAlive()
    const failed = []
    const tryRemove = (label, fn) => {
      try { fn() } catch (err) {
        logErr('[whale][settings] 清除' + label + '失败', errMsg(err))
        failed.push(label)
      }
    }
    if (o.secrets) tryRemove('凭据', () => utools.dbCryptoStorage.removeItem(K.secrets))
    if (o.config) {
      tryRemove('配置', () => utools.dbStorage.removeItem(K.config))
      // 模型列表随配置一起没了，运行时快照（余额/额度）留着只会在下次同名重建时冒充新数据
      tryRemove('模型快照', () => diskCache.removeCache('models'))
      clearTimer() // 设置被重置，一并清掉已落库的计时状态
      // 节假日联网覆盖层：它改的是峰谷计费判据（哪几天算节假日），属于「设置」的一部分；
      // 不随设置清掉的话，用户以为自己回到了默认，实际峰谷时段仍按联网表走
      tryRemove('节假日覆盖层', () => holidays.clear())
    }
    if (o.ledger) {
      tryRemove('账本', () => utools.dbStorage.removeItem(K.ledger))
      // 采样游标（上次余额 / 分项 / Key 指纹，落本地磁盘）：与账本同源，账本清了它也得清，
      // 否则下一轮采样会拿旧基准算出一次假用量
      tryRemove('账本采样游标', () => resetLedgerCursors())
      // 用量类派生缓存与账本同源（Codex 会话统计 / dsh 用量），一并清掉才叫「清干净」：
      // 只清账本会留下这两份按天聚合的缓存，重开后设置页仍显示旧用量，像是没清
      tryRemove('Codex 统计缓存', () => clearCodexCache())
      tryRemove('dsh 用量缓存', () => dshUsage.clearDshUsageCache())
    }
    // 自定义音效：音频文件（userData/whale-sounds）+ 元信息，独立于「挂件设置」
    if (o.sounds) {
      tryRemove('自定义音效', () => sounds.clearAll())
      // 音效没了、音色还停在「自定义」就没有音源：回退内置「小黄鸭」。
      // 随 config 一起清时不必处理 —— 整份配置已重置，soundSet 本就是默认值
      if (!o.config) tryRemove('音色回退', () => { if (readConfig().soundSet === 'custom') { patchConfig({ soundSet: 'duck' }); pushConfig() } })
    }
    if (o.skins) {
      tryRemove('自定义形象', () => skins.clearAll())
      // 同音效：自定义形象没了、形象还停在「自定义」就无图可显示，回退默认内置形象
      if (!o.config) tryRemove('形象回退', () => { if (readConfig().skin === 'custom') { patchConfig({ skin: 'DSniang1' }); pushConfig() } })
    }
    if (o.bubbles) {
      // 气泡图没有「当前用哪张」的概念，删光即自动回退内置 rua.webp，不必改配置
      tryRemove('自定义气泡图', () => bubbles.clearAll())
    }
    // 背景/片头媒体：文件 + 元信息；清空后若配置还引用着，media.clearAll 会回退为 off/auto
    if (o.media) {
      tryRemove('背景/片头媒体', () => {
        const r = media.clearAll()
        if (r && r.configChanged) pushConfig()
      })
    }
    // 待办与专注统计：同属用户的长期记录，但两者互相独立 —— 清了清单不该顺手抹掉专注历史，
    // 反之亦然；所以合并成一项「待办与专注记录」一起清，由用户显式勾选。
    if (o.todo) {
      tryRemove('待办', () => clearTodo())
      tryRemove('专注统计', () => clearFocus())
      // 推送失败不影响「已清除」这个事实，只影响挂件即时刷新，留日志即可
      try { pushTodo() } catch (err) { logErr('[whale][settings] 推送空待办失败', err && err.message) }
      // 今日轮数缓存也要一起清：只清读数不推，挂件会一直显示清零前的数字
      try { pushFocusStats() } catch (err) { logErr('[whale][settings] 推送空专注统计失败', err && err.message) }
      emitTodoChange()
      emitFocusChange()
    }
    // 按压气泡（文案 + 配图一起清）：重置 config.bubble / config.bubbleOn 到出厂默认 + 清磁盘配图。
    // 用 patchConfig 的按字段写回（而非删整个 config）——用户勾的可能只是「按压气泡」，
    // 不该顺手把挂件其他设置也清掉；config 项被勾时整份配置已重置，这里的写回等于写回默认值，不冲突。
    if (o.bubble) {
      tryRemove('按压气泡文案', () => {
        const dft = defaultConfig()
        patchConfig({ bubble: dft.bubble, bubbleOn: dft.bubbleOn })
        pushConfig()
      })
      tryRemove('按压气泡配图', () => bubbles.clearAll())
    }
    if (o.window) {
      tryRemove('窗口锚点', () => utools.dbStorage.removeItem(K.win))
      tryRemove('更新检查缓存', () => diskCache.removeCache('update'))
      tryRemove('dsh 版本列表', () => diskCache.removeCache('dsh-versions'))
      // 「查过版本」标记与版本列表同存一份缓存文件，删文件即两者同进退
      // 说明正文缓存也一并清：它按版本号索引，版本列表都清了，留着这份正文没有意义
      // （正文写完虽不可变，但用户点「清除」的意图就是「别再留着这些缓存了」，不该偷偷保留）
      tryRemove('dsh 说明缓存', () => diskCache.removeCache('dsh-notes'))
      // 「自动刷新版本」是设置页侧的纯偏好（宿主不读它），仍留在 dbStorage，单独删
      tryRemove('dsh 自动刷新偏好', () => utools.dbStorage.removeItem(K.dshAutoRefreshVersions))
      // dsh 诊断 / 配置转储 / 市场目录都是缓存：TTL 内会被复用，不清掉会看到旧结果
      // （市场目录还兼「离线兜底」，不清则断网时仍按旧目录展示）
      tryRemove('dsh 诊断缓存', () => diagnostics.clearDshDiagnoseCache())
      tryRemove('dsh 转储缓存', () => dshDump.clearDshDumpCache())
      clearMarketCache()
      resetAnchorCache()
    }
    resetBalanceCache()
    // 配置或窗口锚点被清除后按默认值重建挂件（原本隐藏则保持隐藏）
    if (o.config || o.window) {
      destroyWidget()
      if (wasVisible) ensureWidget()
    }
    // 音效被清除后把「无自定义音效」推给挂件，正在用「自定义」的音色会立刻回退内置音
    if (o.sounds) {
      try {
        sendToWidget('whale:sounds', sounds.getSoundData())
      } catch (err) { logErr('[whale][settings] 重置后推送音效失败', err && err.message) }
    }
    // 同理：自定义形象被清除后推空串，挂件立刻回退内置形象
    if (o.skins) {
      try {
        sendToWidget('whale:skin', skins.getSkinData())
        // 官方图（共享角色/内置）也随「形象」一并清掉：随机图池同步推空
        sendToWidget('whale:shared-skins', skins.getSharedManifest())
      } catch (err) { logErr('[whale][settings] 重置后推送形象失败', err && err.message) }
    }
    // 同理：气泡图被清除后推空数组，挂件立刻回退内置 rua.webp
    if (o.bubbles) {
      try { sendToWidget('whale:bubbles', bubbles.getBubbleData()) } catch (err) { logErr('[whale][settings] 重置后推送气泡失败', err && err.message) }
    }
    // 按压气泡：配图推空 + 配置推新（文案/开关回默认），否则挂件仍按旧文案冒泡、仍抽旧图
    if (o.bubble) {
      try { sendToWidget('whale:bubbles', bubbles.getBubbleData()) } catch (err) { logErr('[whale][settings] 重置后推送气泡失败', err && err.message) }
      if (!o.config) pushConfig()
    }
    return {
      ok: failed.length === 0,
      error: failed.length ? '以下项没能清除，请重试：' + failed.join('、') : undefined,
      cleared: {
        secrets: !!o.secrets, config: !!o.config, ledger: !!o.ledger, window: !!o.window,
        sounds: !!o.sounds, skins: !!o.skins, bubbles: !!o.bubbles, bubble: !!o.bubble,
        todo: !!o.todo,
      },
    }
  }

  return { clearAllData }
}
