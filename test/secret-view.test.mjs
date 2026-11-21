/**
 * secret-view.js 的运行时单测（node --test，零依赖、无 utools 桩）。
 *
 * 为什么单测：scripts/check-shared.mjs 的「getSecrets 不返回明文密钥」只是**静态正则**，
 * 它只能拦住「把 s.password 原样塞回返回对象」这一种写法。逻辑一旦改成「maskSecret 返回原串」
 * 或「viewSecrets 里 apiKey: p.apiKey」，正则照样全绿 —— 明文就回来了。所以掩码这件事
 * 必须由运行时断言钉死：任何情况下返回值里都不得出现完整密钥。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadLib } from './helpers/lib.mjs'

const { maskSecret, viewMail, viewSecrets } = loadLib('secret-view')

const MASK = '••••••••'
const KEY = 'sk-1234567890abcdefghijklmn'
const TOKEN = 'tk_abcdefghijklmnopqrstuvwxyz'
const PASS = 'smtp-auth-code-9527'

test('maskSecret：空值与缺省一律回空串（页面据此判「没存过」）', () => {
  for (const v of ['', null, undefined]) assert.equal(maskSecret(v), '')
})

test('maskSecret：长密钥只留末四位，且不包含明文前段', () => {
  const m = maskSecret(KEY)
  assert.equal(m, MASK + 'klmn')
  assert.ok(!m.includes(KEY))
  assert.ok(!m.includes(KEY.slice(0, 8)))
})

test('maskSecret：长度 ≤ 8 的短密钥整串遮住（掩码本身不得泄露大半）', () => {
  for (const v of ['a', '12345678']) {
    assert.equal(maskSecret(v), MASK)
    assert.ok(!maskSecret(v).includes(v))
  }
  // 9 位开始才给末四位（边界）
  assert.equal(maskSecret('123456789'), MASK + '6789')
})

test('maskSecret：数字 / 对象等非字符串入参不抛错且不泄露原值', () => {
  assert.equal(maskSecret(0), MASK)
  assert.equal(maskSecret(123456789012), MASK + '9012')
})

test('viewMail：服务器 / 端口 / 账号照常返回，授权码只回 hasPass', () => {
  const v = viewMail({ mailHost: 'smtp.example.com', mailPort: '587', mailSecure: false, mailUser: 'me@example.com', mailPass: PASS })
  assert.deepEqual(v, {
    mailHost: 'smtp.example.com',
    mailPort: 587,
    mailSecure: false,
    mailUser: 'me@example.com',
    hasPass: true,
  })
  // 整个返回对象序列化后不得出现授权码明文
  assert.ok(!JSON.stringify(v).includes(PASS))
})

test('viewMail：缺省值兜底（端口 465 / 加密开 / 空账号）且非对象入参不抛错', () => {
  assert.deepEqual(viewMail(null), { mailHost: '', mailPort: 465, mailSecure: true, mailUser: '', hasPass: false })
  assert.deepEqual(viewMail(undefined), { mailHost: '', mailPort: 465, mailSecure: true, mailUser: '', hasPass: false })
  // 端口非法（0 / NaN / 负）一律回 465，不能把 0 原样给页面
  assert.equal(viewMail({ mailPort: 0 }).mailPort, 465)
  assert.equal(viewMail({ mailPort: -1 }).mailPort, 465)
  assert.equal(viewMail({ mailPort: 'abc' }).mailPort, 465)
})

test('viewSecrets：完整凭据输入 → 输出只含布尔与掩码，整串明文绝不出现在结果里', () => {
  const v = viewSecrets({
    apiKey: KEY,
    platformToken: TOKEN,
    models: { deepseek: 'msk-aaaaaaaaaaaa1111', glm: '', openai: 'sk-bbbbbbbbbbbb2222' },
    notifyMail: { mailHost: 'smtp.example.com', mailPort: 465, mailSecure: true, mailUser: 'u', mailPass: PASS },
  })
  assert.equal(v.hasApiKey, true)
  assert.equal(v.hasPlatformToken, true)
  assert.equal(v.apiKeyMask, MASK + 'klmn')
  assert.equal(v.platformTokenMask, MASK + 'wxyz')
  // models 的值必须是 true，而不是密钥本体（空串的模型不进视图）
  assert.deepEqual(v.models, { deepseek: true, openai: true })
  assert.equal(v.notifyMail.hasPass, true)
  const json = JSON.stringify(v)
  for (const plain of [KEY, TOKEN, PASS, 'msk-aaaaaaaaaaaa1111', 'sk-bbbbbbbbbbbb2222']) {
    assert.ok(!json.includes(plain), `视图里泄露了明文：${plain}`)
  }
})

test('viewSecrets：空凭据 / 非对象入参 → 全 false + 空掩码，不出错', () => {
  const empty = {
    hasApiKey: false,
    hasPlatformToken: false,
    apiKeyMask: '',
    platformTokenMask: '',
    models: {},
    notifyMail: { mailHost: '', mailPort: 465, mailSecure: true, mailUser: '', hasPass: false },
  }
  assert.deepEqual(viewSecrets(null), empty)
  assert.deepEqual(viewSecrets({}), empty)
  assert.deepEqual(viewSecrets({ models: null }), empty)
})
