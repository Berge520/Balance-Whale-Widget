// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// 自定义气泡图片（点鲸鱼随机显示一张）。
// 自定义气泡图片元信息（点鲸鱼抽到「动图组」时随机显示一张；无「当前用哪张」概念）
export interface BubbleMeta {
  id: string
  name: string
  ext: string
  at: number
  // 图片体积（字节，宿主读取时派生；文件缺失为 0），供「自定义素材」卡片展示
  size: number
  // 设置页网格用的小图（data URL，缺失时为空串）
  thumb: string
}

export interface BubbleList {
  items: BubbleMeta[]
}

export interface BubbleImportResult {
  ok: boolean
  id?: string
  name?: string
  ext?: string
  canceled?: boolean
  error?: string
}

// 选择气泡图片（不落盘）：dataUrl 供设置页生成缩略图，用户确认后才由 importBubbleFromData 写入
export interface BubblePickResult {
  ok: boolean
  name?: string
  ext?: string
  dataUrl?: string
  canceled?: boolean
  error?: string
}
