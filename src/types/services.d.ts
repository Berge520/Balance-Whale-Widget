// 仅用于设置页（src/App.vue）的类型提示与校验，运行时实现见 public/preload/services.js（域视图见 services-domain.d.ts）
//
// 本文件只做聚合：具体类型按域拆在 ./services/*.d.ts（docs/spec/13-evolution.md §13.5 第十五刀）。
// 设置页与 composables 继续从 '../types/services' 导入，路径与导出名保持不变；
// 新增类型请落到对应域文件，不要往本文件里塞。
export * from './services/bubble'
export * from './services/config'
export * from './services/models'
export * from './services/codex'
export * from './services/secrets'
export * from './services/usage'
export * from './services/system'
export * from './services/todo-focus'
export * from './services/sounds'
export * from './services/skins'
export * from './services/packs'
export * from './services/media'
export * from './services/bubbles'
export * from './services/gh-accel'
export * from './services/backup'
export * from './services/dsh-inspect'
export * from './services/dsh-config'
export * from './services/dsh-market'
export * from './services/dsh-status'
export * from './services/services-api'
