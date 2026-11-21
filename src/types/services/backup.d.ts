// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// 设置备份 / 恢复与按项清除本地数据。
export interface ClearDataResult {
  ok: boolean
  // 各项是否被清除（按项清除的结果回显）
  cleared?: {
    // 凭据（API Key / 平台 Token）
    secrets: boolean
    // 挂件设置
    config: boolean
    // 账本用量记录
    ledger: boolean
    // 窗口位置与更新缓存
    window: boolean
    // 自定义音效（音频文件 + 元信息）
    sounds: boolean
    // 自定义挂件形象（图片文件 + 元信息）
    skins: boolean
    // 自定义气泡图片（图片文件 + 元信息）
    bubbles: boolean
    // 按压气泡（文案 / 队列 / 开关重置为默认 + 配图清除）
    bubble: boolean
    // 待办清单与专注记录（whale:todo + whale:focus 一起清）
    todo: boolean
  }
  error?: string
}

// 备份导出结果
export interface BackupExportResult {
  ok: boolean
  canceled?: boolean
  path?: string
  withSecrets?: boolean
  // 内嵌的气泡图张数（未勾选「包含气泡图素材」或一张都没读到时为 0）
  bubbles?: number
  bubblesBytes?: number
  exportedAt?: string
  error?: string
}

// 备份预览（选择文件后解析出来，尚未写入）
export interface BackupPreviewResult {
  ok: boolean
  canceled?: boolean; path?: string
  exportedAt?: string; appVersion?: string
  noMark?: boolean // 来源不明（无 kind / app）→ 界面提示后再恢复
  noPasswordHint?: boolean // 备份含加密凭据 → 恢复时须填密码，否则整次预检失败
  has?: { config: boolean; ledger: boolean; window: boolean; timer: boolean; holidays: boolean; bubbles: boolean; todo: boolean; focus: boolean; secrets: boolean }
  error?: string
}

// 备份恢复结果
export interface BackupApplyResult {
  ok: boolean
  applied?: string[]
  skipped?: string[]
  errors?: string[]
  widgetRebuilt?: boolean
  error?: string
}
