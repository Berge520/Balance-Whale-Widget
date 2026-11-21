// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// 自定义音效槽位与共享音效的元信息。
// 音效槽位：press / release 是「音色」的按压与释放两段（有内置回落）；
// low / budget / peak / pass 是四类提醒（低余额 / 今日预算 / 峰谷切换 / 鼠标穿透）各自的提醒音，留空用内置提醒音。
// 自己导入的段是「一段一槽位」（旧的多段数据只取第一段展示，见 App.vue 的 soundLabel）；
// 共享音效库的段则按段自带 roles 挂到若干槽位，一个槽位因此可同时播「导入的 1 段 + 池里的 N 段」
export type SoundRole = 'press' | 'release' | 'low' | 'budget' | 'peak' | 'pass'

// 四类提醒音的槽位名（alertVols 的键）：SoundRole 的子集 —— 提醒音有独立音量，音色两段没有
export type AlertRole = Extract<SoundRole, 'low' | 'budget' | 'peak' | 'pass'>

// 自定义音效元信息（名称仅用于展示；音频本体由宿主按 file 从本地读）
export interface SoundMeta {
  name: string
  ext: string
  at: number
  // 落盘文件名（userData/whale-sounds 下）：删除 / 试听按它定位
  file: string
  // 音频体积（字节，宿主读取时派生；文件缺失为 0），供「自定义素材」卡片展示
  size: number
  // 仅 shared 槽位的段有：这段要参加哪些槽位的播放（空 / 缺省 = 不参加）
  roles?: SoundRole[]
}

export interface SoundImportResult {
  ok: boolean
  role?: string
  name?: string
  ext?: string
  canceled?: boolean
  error?: string
}

// 选择音频文件（不落盘）：dataUrl 供设置页解码波形、试听与裁剪，用户确认后才由 importSoundFromData 写入
export interface SoundPickResult {
  ok: boolean
  name?: string
  ext?: string
  dataUrl?: string
  canceled?: boolean
  error?: string
}
