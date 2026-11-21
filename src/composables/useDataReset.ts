/*
 * 「清除数据 / 恢复备份」之后的回显刷新。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 清除与恢复本身都内聚在 PrivacyView.vue / BackupView.vue（由它们调 services.clearAllData / backup*），
 * 这里只做「动作成功后把父级全局状态拉回一致」——cfg、账本、各素材卡片、凭据脱敏视图、背景层。
 *
 * 外部触点全部注入：域内不反向引用 App.vue，也不自己读宿主（getConfig 由调用点取）。
 */
export function useDataReset(opts: {
  services: () => any
  applyConfig: (c: any) => void
  credentialsRef: { value: any }
  bgLayerRef: { value: any }
  mediaRefreshTick: { value: number }
  usageHistory: { value: any[] }
  refreshHistory: () => void
  refreshSounds: () => void
  refreshSkin: () => void
  refreshBubbles: () => void
}) {
  // 清除本地数据：按勾选项清除，需二次确认，避免误触
  // 清除数据（勾选与二次确认）已内聚到 PrivacyView.vue，由它调用 services.clearAllData；
  // 这里只做「清除成功后的回显刷新」——要读父级全局状态（cfg / 账本 / 各素材卡片）；
  // 凭据的草稿与脱敏视图归凭据卡所有，经它的 defineExpose reset() 归零。
  // picked 由组件按同一语义拆好：素材三项（sounds/skins/bubbles）同开关一起下发。
  function onDataCleared(picked: { secrets: boolean; config: boolean; ledger: boolean; window: boolean; sounds: boolean; skins: boolean; bubbles: boolean; media: boolean; bubble: boolean; todo: boolean }) {
    if (picked.secrets) opts.credentialsRef.value?.reset()
    // 清音效/形象可能改了音色与形象（自定义 → 内置），因此与清设置一样要重新套用配置；
    // 「按压气泡」重置了文案/开关（也在配置里），同样要重新套用；媒体清空会回退背景/片头
    if (picked.config || picked.sounds || picked.skins || picked.bubble || picked.media) {
      opts.applyConfig(opts.services().getConfig?.())
    }
    if (picked.media) { opts.bgLayerRef.value?.onMediaChanged(); opts.mediaRefreshTick.value++ }
    if (picked.ledger) opts.usageHistory.value = []
    else opts.refreshHistory()
    if (picked.sounds) opts.refreshSounds() // 音效卡片（音色「自定义」）回显为「未导入」
    if (picked.skins) opts.refreshSkin()   // 形象画廊回显为空（只剩「＋ 导入」）
    if (picked.bubbles || picked.bubble) opts.refreshBubbles() // 气泡图网格回显为空（「按压气泡」也清了配图）
  }
  // —— 备份与恢复（「数据」页独立卡片）——
  // 导出 / 读取 / 勾选 / 恢复全部内聚到 BackupView.vue（由它调用 services.backup*）；
  // 这里只做「恢复成功后的回显刷新」——要读父级全局状态（cfg / 账本）；
  // 凭据按脱敏视图重来这件事归凭据卡（defineExpose reloadView）。
  function onBackupApplied(applied: string[]) {
    if (applied.indexOf('config') >= 0) opts.applyConfig(opts.services().getConfig?.())
    if (applied.indexOf('ledger') >= 0) opts.refreshHistory()
    if (applied.indexOf('secrets') >= 0) opts.credentialsRef.value?.reloadView()
  }

  return { onDataCleared, onBackupApplied }
}
