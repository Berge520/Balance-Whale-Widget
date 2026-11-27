// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// 共享素材按需下载、素材包导入导出与下载进度快照。
import type { SoundRole } from './sounds'

// 共享素材（角色图 36 张 / 音效库 45 个，上游 QQ 群素材，挂 Release 按需下）
// 缩略图由设置页内嵌静态资源提供（resources/thumbs/<id>.webp），宿主清单里不带图
export interface SharedSkinItem {
  id: string
  // 中文原名（仅展示；落盘 id 是打包时生成的 ASCII 短哈希）
  name: string
  size: number
  installed: boolean
}

export interface SharedSoundItem {
  id: string
  name: string
  ext: string
  size: number
  installed: boolean
  // shared 槽位里的落盘文件名（已装时非空）。删除要按它定位 —— name 不唯一
  file: string
  // 这段参加的播放槽位（见 setSharedRoles）；未装时为空数组
  roles: SoundRole[]
}

export interface SharedPackList<T> {
  ok: boolean
  items: T[]
  totalSize: number
  installedCount: number
}

export type SharedSkinList = SharedPackList<SharedSkinItem>
export type SharedSoundList = SharedPackList<SharedSoundItem>

export interface SharedPackDownloadResult {
  ok: boolean
  // 单张下载（downloadSharedSkin / downloadSharedSound）的命中项：id + 展示名
  id?: string
  name?: string
  // 本次真正落盘的项目（形象是 id，音效是 id）
  installed?: string[]
  // 已装过而跳过的项、以及清单里对不上的项
  skipped?: string[]
  total?: number
  // 逐项失败的原因（一项坏不连累整包）
  errors?: string[]
  error?: string
  // 本次实际命中的下载源 URL 与落地字节数
  source?: string
  bytes?: number
  // 用户中途点了「取消下载」：ok 为 false，但不是故障（界面按「已取消」呈现，不报红）
  cancelled?: boolean
}

// 素材包下载进度快照（三条资源卡片共用一条只读通道，见宿主 lib/download-progress.js）
export interface DownloadProgress {
  // 'skins' | 'shared-skins' | 'shared-sounds' | 'bg-video'
  pack: string
  // connect / download / verify / install / done / failed / cancelled
  phase: string
  // 已读字节 / 总量（totalKnown 为 false 时 total 不可信，读侧应显「不确定进度」）
  received: number
  total: number
  totalKnown: boolean
  // 当前尝试的下载源（候选链换源时会变）与人话标签
  url: string
  label: string
  // 完成后落地的整包字节数（下载中为 0）
  bytes: number
  // 最后一次更新的时间戳（读侧据此忽略过期的终态）
  at: number
  // 是否还能取消：只有进行中为 true，终态（done / failed / cancelled）为 false
  cancellable?: boolean
}

// 素材包导出结果
export interface AssetsExportResult {
  ok: boolean
  // 用户取消保存对话框
  canceled?: boolean
  path?: string
  exportedAt?: string
  // 包内形象张数、音效段数与气泡图张数
  skins?: number
  sounds?: number
  bubbles?: number
  error?: string
}

// 素材包预览（选择文件后解析出来，尚未写入任何数据）
export interface AssetsPreviewResult {
  ok: boolean
  canceled?: boolean
  path?: string
  exportedAt?: string
  appVersion?: string
  has?: { skins: number; sounds: number; bubbles: number }
  // 包内形象/气泡图文件名（最多 40 条）与音效槽位，仅供预览展示
  skinNames?: string[]
  soundRoles?: string[]
  bubbleNames?: string[]
  error?: string
}

// 素材包导入结果
export interface AssetsApplyResult {
  ok: boolean
  // 形象是「补充」：added = 新增张数，skipped = 因画廊已满（20 张）未导入的张数
  skins?: { added: number; skipped: number }
  // 音效是「同槽位覆盖」：applied = 写入段数
  sounds?: { applied: number }
  // 气泡图也是「补充」：skipped = 因已达上限（8 张）未导入的张数
  bubbles?: { added: number; skipped: number }
  errors?: string[]
  error?: string
}
