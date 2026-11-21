// 音效六槽位的展示常量：槽位清单 / 中文名 / 哪些是提醒音 / 各提醒音的触发时机。
// 从 views/AssetsView.vue 抽出（P2 第六十四批瘦身）：这几个常量此前在 AssetsView 与
// SharedSoundsPanel 里各写一份（同一份词表双写必漂移），现在只留这里的单一来源。
// 刻意不 import useSounds：那边是带状态的音效闭环（导入 / 试听 / 落盘），常量只需纯数据，
// 不该因为取个槽位名就把整包拉进来。三处取值与 useSounds 的导出一致，改动时两处同步。
import type { AlertRole, SoundRole } from '../types/services'

// 六槽位固定顺序：两段音色在前、四类提醒音在后（模板里按此顺序铺开）
export const SOUND_ROLES: SoundRole[] = ['press', 'release', 'low', 'budget', 'peak', 'pass']
// 四类提醒各自的提醒音：留空 = 用内置提醒音（挂件页 ALERT_FALLBACK），导入后跟随音效开关与音量
// 类型是 SoundRole 的提醒子集：它们还要索引 cfg.alertVols（音色两段没有独立音量）
export const ALERT_SOUND_ROLES: AlertRole[] = ['low', 'budget', 'peak', 'pass']
export const SOUND_ROLE_LABEL: Record<SoundRole, string> = {
  press: '按压音效', release: '释放音效',
  low: '低余额提醒音', budget: '预算提醒音', peak: '峰谷提醒音', pass: '穿透提醒音',
}

// 哪些槽位属于提醒音（四类）与哪些只是音色（按压 / 释放）：原先两边各自 indexOf 判断，
// 收成一个集合后模板按槽位名查即可，避免「列了五个却说是四类」这类漂移
export const ALERT_ROLE_SET: ReadonlySet<string> = new Set(ALERT_SOUND_ROLES)
export const isAlertRole = (r: string): r is AlertRole => ALERT_ROLE_SET.has(r)

// 四类提醒音的触发时机：只有提醒音才有「什么时候响」的说法，音色两段没有，故只列提醒四键
export const ALERT_SOUND_WHEN: Record<AlertRole, string> = {
  low: '余额首次跌破预警阈值时',
  budget: '今日用量首次超出预算时',
  peak: '进入峰时段 / 谷时段时',
  pass: '切换鼠标穿透时',
}
