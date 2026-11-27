// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// 挂件形象画廊、可选下载的内置形象与导入结果。
// 自定义挂件形象元信息（名称仅用于展示；图片本体由宿主按 ext 从本地读成 data URL）
export interface SkinMeta {
  id: string
  name: string
  ext: string
  at: number
  // 图片体积（字节，宿主读取时派生；文件缺失为 0），供「自定义素材」卡片展示
  size: number
}

// 画廊里的一张：元信息 + 缩略图。缩略图缺失（老数据/生成失败）时小图回落到原图，大图为空串
export interface SkinGalleryItem extends SkinMeta {
  thumb: string
  // 由「内置形象按需下载」装进来的那张（lib/skin-packs.js / lib/assets-packs.js）：不占 20 张导入配额，
  // 设置页据此显示「官方」角标并与用户自己导入的区分
  builtin: boolean
  // 是否参与「随机」抽签（缺省 true）。false 表示用户显式取消了这张的参与资格
  random: boolean
}

export interface SkinGallery {
  // 挂件当前使用的那张的 id；画廊为空时为空串
  current: string
  items: SkinGalleryItem[]
}

// 可下载的内置形象（挂 Release，设置页形象区据此渲染「未装 / 已装」）
export interface SkinPackItem {
  id: string
  size: number
  installed: boolean
}

export interface SkinPackList {
  ok: boolean
  items: SkinPackItem[]
  totalSize: number
  installedCount: number
}

export interface SkinPackDownloadResult {
  ok: boolean
  // 本次真正落盘的 id（已装过的不在内）
  installed?: string[]
  // 已装过而跳过的 id、以及清单里对不上的文件名
  skipped?: string[]
  total?: number
  // 逐张失败的原因（一张坏不连累整包）
  errors?: string[]
  error?: string
  // 本次实际命中的下载源 URL 与落地字节数（供结果提示写明「经哪个源下了多大」）
  source?: string
  bytes?: number
  // 用户中途点了「取消下载」：ok 为 false，但不是故障（界面按「已取消」呈现，不报红）
  cancelled?: boolean
}

export interface SkinImportResult {
  ok: boolean
  id?: string
  name?: string
  ext?: string
  canceled?: boolean
  error?: string
}

// 选择图片文件（不落盘）：dataUrl 供设置页显示裁剪框，用户确认后才由 importSkinFromData 写入
export interface SkinPickResult {
  ok: boolean
  name?: string
  ext?: string
  dataUrl?: string
  ticket?: string
  canceled?: boolean
  error?: string
}
