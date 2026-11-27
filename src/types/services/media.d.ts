// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// 背景 / 片头媒体库与「未至之境」视频壁纸。
// 「未至之境」视频壁纸状态（CC BY-NC-SA 4.0，按需下载，仅设置页使用）
export interface BgVideoStatus {
  ok: boolean
  installed: boolean
  // 本地文件字节数（未下载为 0）；size 是预期体积
  bytes: number
  size: number
  // 还留着上一版 2.58s 短片段（whale-blink-loop.mp4）：UI 据此提示「更新为完整版」
  legacy: boolean
  license: string
  author: string
  source: string
  licenseUrl: string
  error?: string
}

export interface BgVideoData {
  ok: boolean
  dataUrl?: string
  bytes?: number
  error?: string
}

export interface BgVideoDownloadResult {
  ok: boolean
  skipped?: boolean
  bytes?: number
  source?: string
  error?: string
  // 用户中途点了「取消下载」：ok 为 false，但不是故障
  cancelled?: boolean
}

// 背景 / 片头媒体库（用户导入的图片 / 视频）
export interface MediaItem {
  id: string
  name: string
  ext: string
  type: 'image' | 'video'
  size: number
  at: number
  // 图片缩略图 data URL（设置页 canvas 生成）；视频为空
  thumb?: string
}

export interface MediaList {
  ok: boolean
  items: MediaItem[]
  error?: string
}

export interface MediaPickResult {
  ok: boolean
  canceled?: boolean
  error?: string
  name?: string
  ext?: string
  type?: 'image' | 'video'
  size?: number
  ticket?: string // 一次性票号：真实路径留在宿主，导入时回传给 mediaImport 换路径
  dataUrl?: string // 图片预览用；视频不返回内容
}

export interface MediaImportResult {
  ok: boolean
  item?: MediaItem
  error?: string
}

export interface MediaDataResult {
  ok: boolean
  dataUrl?: string
  type?: 'image' | 'video'
  size?: number
  error?: string
}
