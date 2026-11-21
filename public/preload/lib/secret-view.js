/*
 * 凭据脱敏视图（纯函数叶子，零依赖、可无桩单测）。
 *
 * 为什么要有：设置页只需要「有没有存过 / 存的是哪一个」，**不需要也不该拿到明文**。
 * 早先 getSecrets() 把 readSecrets() 的结果原样回传，页面手里就有完整 API Key、平台
 * Token 与 SMTP 授权码（uTools 市场审核 1.16.0 建议整改 2）。回显明文既无必要（输入框
 * 回填后用户看到的是一串圆点，但 DOM 里是真串），也让任何注入到设置页的脚本能直接读走。
 *
 * 因此页面拿到的统一是这份视图：布尔标记 + 末四位掩码。真正需要明文的动作（测试连接）
 * 留在宿主侧做（见 settings.testApiKey / testPlatformToken 的空参回落）。
 *
 * 掩码保留末四位：既足够用户辨认「换没换 key」，又不足以复现密钥。
 */
const MASK = '••••••••'

// 密钥掩码：空串回空（页面据此判「没存过」），过短的密钥整串遮住，避免掩码本身泄露大半
function maskSecret(s) {
  const v = String(s == null ? '' : s)
  if (!v) return ''
  return v.length > 8 ? MASK + v.slice(-4) : MASK
}

// SMTP 凭据视图：服务器 / 端口 / 账号是**配置**（用户要看得到才能核对），授权码只回 hasPass
function viewMail(m) {
  const p = m && typeof m === 'object' ? m : {}
  return {
    mailHost: String(p.mailHost == null ? '' : p.mailHost),
    mailPort: Number(p.mailPort) > 0 ? Number(p.mailPort) : 465,
    mailSecure: p.mailSecure !== false,
    mailUser: String(p.mailUser == null ? '' : p.mailUser),
    hasPass: !!p.mailPass,
  }
}

// 整体视图：models 只留 { id: true }（页面用它判「这个模型配过 key」），值不是密钥本体
function viewSecrets(s) {
  const p = s && typeof s === 'object' ? s : {}
  const src = p.models && typeof p.models === 'object' ? p.models : {}
  const models = {}
  for (const id of Object.keys(src)) {
    if (src[id]) models[id] = true
  }
  return {
    hasApiKey: !!p.apiKey,
    hasPlatformToken: !!p.platformToken,
    apiKeyMask: maskSecret(p.apiKey),
    platformTokenMask: maskSecret(p.platformToken),
    models: models,
    notifyMail: viewMail(p.notifyMail),
  }
}

module.exports = { maskSecret, viewMail, viewSecrets }
