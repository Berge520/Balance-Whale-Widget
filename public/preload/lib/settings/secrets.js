/*
 * settings 域模块：凭据与通知自测（设置页「DeepSeek 密钥」卡 / 「通知与提醒」卡的测试按钮）。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4 · P1 宿主切面），方法体一字未改。
 * 依赖只向上（store / api / notify / secret-view 叶子）。
 *
 * 七个方法：getSecrets / saveSecrets / saveMailSecrets / sendTestMail / testNotify /
 * testApiKey / testPlatformToken。
 * 只有 saveSecrets 收尾要踢余额缓存（密钥变了必须重拉），那属装配层的闭包，故走工厂注入；
 * 回调包成箭头函数，别让工厂求值期就去取能力层。
 *
 * ⚠️ testPlatformToken 的「no usage 判空态」是硬契约（见 test/models-today-empty.test.mjs），
 * 搬到这里只是换文件，语义别改。
 */
const {
  readConfig, readSecrets, writeSecrets,
} = require('../store')
const { fetchBalanceWith, fetchPlatformUsage } = require('../api')
const { sendMail, mailSubject, notifySystem, sendMailAsync } = require('../notify')
const { viewSecrets, viewMail } = require('../secret-view') // 脱敏视图：getSecrets 只回 has* 与末四位掩码，明文不出宿主

module.exports = function createSecretsDomain(deps) {
  const { resetBalanceCache } = deps

  return {
    getSecrets() { // 脱敏视图（不文明文），要联网校验走 testApiKey / testPlatformToken
      return viewSecrets(readSecrets())
    },
    saveSecrets(secrets) {
      const next = Object.assign(readSecrets(), secrets || {})
      writeSecrets(next)
      resetBalanceCache() // 密钥变更后强制重新拉取
      return { hasApiKey: !!next.apiKey, hasPlatformToken: !!next.platformToken }
    },
    // 邮件通知的凭据（SMTP 服务器/端口/账号/授权码）：单独一个入口，因为它进的是加密存储，
    // 而 saveSecrets 的调用方（备份恢复/DeepSeek 密钥卡）只会传 apiKey/platformToken。
    // 另外 notifyMail 传 undefined 会被 writeSecrets 判为「沿用现值」—— 设置页每次提交的是完整对象，不受影响。
    saveMailSecrets(mail) {
      const cur = readSecrets()
      const m = mail && typeof mail === 'object' ? mail : {}
      // 授权码留空 = 沿用已保存的（设置页回填的是掩码，用户没重新输入时不能当成「清空」）
      if (m.mailPass === undefined || m.mailPass === '') m.mailPass = cur.notifyMail.mailPass
      writeSecrets(Object.assign({}, cur, { notifyMail: m }))
      return viewMail(readSecrets().notifyMail) // 回执同样脱敏（授权码只回 hasPass）
    },
    // 发一封测试邮件：直接使用传入的 SMTP 配置（设置页「保存前先测一下」的场景），
    // 不落库、不动余额缓存。返回 { ok } 或 { ok:false, error }，错误原样给用户看
    async sendTestMail(mail) {
      const cur = readSecrets()
      const m = Object.assign({}, mail || {})
      if (m.mailPass === undefined || m.mailPass === '') m.mailPass = cur.notifyMail.mailPass
      // 发件人/收件人来自配置（非明文凭据区）。设置页会随参数带过来；这里退回读配置，
      // 免得「表单填了但漏传」时只得到一句「发件邮箱格式不正确」，看不出该去哪儿补
      if (!m.mailFrom) m.mailFrom = readConfig().mailFrom
      if (!m.mailTo) m.mailTo = readConfig().mailTo
      if (!String(m.mailFrom || '').trim()) return { ok: false, error: '还没填「发件人」，请在下方配置区补上（一般与账号一致）' }
      if (!String(m.mailTo || '').trim()) return { ok: false, error: '还没填「收件人」，请在下方配置区补上' }
      const body = '这是一封来自小鲸鱼余额挂件的测试邮件。\n\n收到它说明邮件通知已配置成功，' +
        '之后低余额、今日预算、余额大幅波动、计时到点等提醒都会发到这里。'
      return sendMail(m, mailSubject(body), body)
    },
    // 通知渠道自测：按当前开着的渠道各送一条，让用户确认「开关 + 配置」真的能送达。
    // 系统通知走同一条 notifySystem（同步），邮件走 sendMailAsync（异步、要等服务器回包），
    // 因此两者分开回执。刻意不做 notify 那套「每天一次」去重 —— 点一下就该有一条
    async testNotify() {
      const cfg = readConfig()
      const body = '这是一条来自小鲸鱼余额挂件的测试通知。\n\n看到它说明通知渠道配置成功，' +
        '之后低余额、今日预算、余额大幅波动、计时到点等提醒都会从这里送达。'
      if (cfg.notifyMailOn === true && (!String(cfg.mailFrom || '').trim() || !String(cfg.mailTo || '').trim())) {
        return { ok: false, on: [], error: '邮件通知已开，但「发件人 / 收件人」还没填，请先在下方补上' }
      }
      // 邮件走 sendMailAsync —— 与自动提醒**同一条**路径，这样测通了就一定能收到真实提醒。
      // 早先这里另拼一份参数，结果漏了收件人，测出来「失败」而实际配置是好的
      let mail = null
      if (cfg.notifyMailOn === true) {
        mail = sendMailAsync(cfg, body)
      }
      const on = []
      let sysOk = false
      if (cfg.notifySystemOn !== false) {
        try { sysOk = notifySystem('测试通知：通知渠道正常') === true } catch (err) { sysOk = false }
        on.push('系统通知')
      }
      if (mail) on.push('邮件')
      if (!on.length) return { ok: false, on, error: '系统通知与邮件通知都关着，没有可测试的渠道' }
      if (mail) {
        const r = await mail
        if (!r.ok) return { ok: false, on, system: sysOk, error: r.error }
      }
      return { ok: true, on, system: sysOk }
    },
    // 验证 API Key（不落库）。**空参 = 测已保存的那把**：页面只有脱敏视图，手里没有明文
    testApiKey(apiKey) {
      return fetchBalanceWith(String(apiKey || '').trim() || readSecrets().apiKey)
    },
    // 验证平台 Token（不落库）：成功返回 { amount, tokens }，失败 { error }；空参同 testApiKey
    testPlatformToken(platformToken) {
      return fetchPlatformUsage(String(platformToken || '').trim() || readSecrets().platformToken, readConfig().tokenPrice).then((r) => {
        // 「今日无用量」说明接口已连通，不算失败
        if (r && r.error === 'no usage') return { amount: 0, tokens: 0, empty: true }
        return r
      })
    },
  }
}
