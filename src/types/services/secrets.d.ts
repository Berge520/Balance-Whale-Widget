// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// 凭据脱敏视图、邮件通知凭据与联网自测结果。
import type { WhaleConfig } from './config'

// 邮件通知的 SMTP 凭据（存 dbCryptoStorage.whale:secrets.notifyMail，不进备份）
export interface WhaleMailSecrets {
  mailHost: string
  mailPort: number
  // true = 465 直连 TLS；false = 587/25 明文握手后 STARTTLS 升级
  mailSecure: boolean
  mailUser: string
  mailPass?: string; /** 读回回执只给这个标记：是否已存过授权码（明文不出宿主） */ hasPass?: boolean
}

export interface WhaleMailResult {
  ok: boolean
  error?: string
}

// 测试邮件的入参 = SMTP 凭据 + 收件人相关字段。
// 收件人/发件人来自配置（非加密存储），但发信必须带上，所以一并传（见 sendTestMail）
export type WhaleMailTestInput = Partial<WhaleMailSecrets & Pick<
  WhaleConfig,
  'mailFrom' | 'mailTo' | 'mailFromName' | 'mailSubjectPrefix'
>>

// 通知渠道自测结果：on = 本次实际发过的渠道名（按配置现算）
export interface WhaleNotifyTestResult {
  ok: boolean
  on: string[]
  system?: boolean
  error?: string
}

// 凭据的**读回视图**（getSecrets 返回它）：只给「存过没」与末四位掩码，明文不出宿主；写入方向（saveSecrets 入参）另收明文草稿
export interface WhaleSecrets {
  hasApiKey: boolean; hasPlatformToken: boolean
  apiKeyMask: string; platformTokenMask: string
  models: Record<string, boolean>
  // SMTP 凭据挂在子对象下，**不在顶层** —— 读的时候别直接取 s.mailHost
  notifyMail: WhaleMailSecrets
}

export interface BalanceTestResult {
  ok: boolean
  totalBalance?: number
  currency?: string
  error?: string
  code?: string
  transient?: boolean
}

export interface PlatformUsageTestResult {
  amount?: number
  tokens?: number
  empty?: boolean
  error?: string
}
