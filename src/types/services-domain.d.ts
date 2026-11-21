// 域命名空间视图（docs/spec/13-evolution.md §13.3「契约先行」）
//
// `window.services.<域>.<键>` 是 `window.services.<平铺方法>` 的**同引用折叠**：宿主侧
// （public/preload/lib/settings.js 的 module.exports）只把已有方法挂到域对象上，不新建实现、
// 不改变行为。平铺旧名保留为兼容别名，新代码只走命名空间路径。
//
// 这里的参数表 / 返回类型照抄 WhaleServices 上的既有平铺声明，不另立第二份契约；
// 两边的对应关系由 test/ipc-parity.test.mjs 的 DOMAIN_VIEWS 表钉住（改名 / 漏项 / 指错都会红）。
//
// 单独成文件是为了服务体积棘轮：services.d.ts 已改为按域拆分的聚合入口，本文件继续单独放 dsh 域视图。
// 直接引域文件而不是聚合入口 './services'：聚合入口会再导出 services-api，
// 而本文件的 ServicesDshView 又被 services-api 引用，走聚合就成环了。
import type {
  DshBackupCreateResult,
  DshBackupListResult,
  DshBackupMetaResult,
  DshBackupPruneResult,
  DshBackupRestoreResult,
  DshExportCreateResult,
  DshExportPreviewResult,
  DshIsolateApplyResult,
  DshIsolateCandidatesResult,
  DshPatchListResult,
  DshPatchToggleResult,
} from './services/dsh-config'
import type { DshDiagnoseResult, DshDumpResult, DshUsageResult } from './services/dsh-inspect'
import type {
  DshHostCompatCheckResult,
  DshMarketCatalogResult,
  DshMarketCheckUpdatesResult,
  DshMarketInstallResult,
  DshMarketPingEntry,
  DshMarketRegistryLatestResult,
  DshMarketStatusResult,
  DshMarketUninstallResult,
} from './services/dsh-market'
import type {
  DshDirPickResult,
  DshLockClearResult,
  DshLockStale,
  DshProgress,
  DshStatus,
} from './services/dsh-status'
export interface ServicesDshView {
  // 用量统计
  usageSummary(): DshUsageResult
  clearUsageCache(): void
  // 只读诊断 / 配置转储
  diagnose(opts?: { force?: boolean }): Promise<DshDiagnoseResult>
  clearDiagnoseCache(): void
  dumpConfig(opts?: { force?: boolean; profile?: string }): Promise<DshDumpResult>
  clearDumpCache(): void
  // 进程与安装
  status(): DshStatus
  progress(): DshProgress
  start(): DshStatus
  stop(): DshStatus
  restart(): DshStatus
  update(): DshStatus
  openWeb(): string
  openHome(): { ok: boolean; path: string }
  listVersions(): DshStatus
  loadNotes(force?: boolean): unknown
  clearLog(): DshStatus
  removePlugin(): DshStatus
  cleanNpxCache(): DshStatus
  // 插件市场
  marketCatalog(opts?: { force?: boolean; url?: string; mirror?: boolean; registry?: string; official?: boolean }): Promise<DshMarketCatalogResult>
  marketRegistries(): { id: string; url: string; label: string }[]
  marketPing(opts?: { registries?: { id: string; url: string; label: string }[] }): Promise<{ ok: boolean; list: DshMarketPingEntry[] }>
  marketStatus(opts?: { profile?: string }): DshMarketStatusResult
  marketInstall(opts: { profile?: string; spec: string; npm?: string; name?: string; version?: string; needsBuild?: boolean; dryRun?: boolean; exact?: boolean; targetVersion?: string; force?: boolean }): Promise<DshMarketInstallResult>
  marketUninstall(opts: { profile?: string; npm?: string; spec?: string; id?: string; name?: string; remove?: boolean; dryRun?: boolean }): Promise<DshMarketUninstallResult>
  marketCheckUpdates(opts?: { profile?: string; catalog?: DshMarketCatalogResult }): DshMarketCheckUpdatesResult
  marketRegistryLatest(opts?: { items?: { pkg?: string; key?: string }[]; registry?: string }): Promise<DshMarketRegistryLatestResult>
  marketUpdate(opts: { profile?: string; spec: string; npm?: string; name?: string; version?: string; dryRun?: boolean; force?: boolean }): Promise<DshMarketInstallResult>
  hostCompatCheck(opts?: { entries?: { name?: string; spec?: string; npm?: string }[]; packages?: string[]; registry?: string }): Promise<DshHostCompatCheckResult>
  hostVersion(): string
  // 写锁（孤儿检测只读；清理只删宿主复核为孤儿的）
  lockStale(opts?: { profile?: string }): DshLockStale
  lockClear(opts?: { profile?: string }): DshLockClearResult
  // Node 安装目录（文件夹选择器）
  pickNodeDir(): DshDirPickResult
  // 用户层 patch 条目开关（写前自动建快照）与一键隔离
  patchList(opts?: { profile?: string }): DshPatchListResult
  patchToggle(opts: { profile?: string; id: string; disabled: boolean }): DshPatchToggleResult
  isolateCandidates(opts?: { profile?: string }): Promise<DshIsolateCandidatesResult>
  isolateApply(opts: { profile?: string; ids: string[]; dryRun?: boolean }): DshIsolateApplyResult
  // 快照备份（与下面的全量导出是两回事）
  backupList(): DshBackupListResult
  backupCreate(opts?: { profile?: string; name?: string }): DshBackupCreateResult
  backupRestore(opts: { dirName: string; dryRun?: boolean }): DshBackupRestoreResult
  backupRemove(dirName: string): { ok: boolean; error?: string }
  backupSetMeta(opts: { dirName: string; name?: string; knownGood?: boolean }): DshBackupMetaResult
  backupPrune(opts?: { keep?: number }): DshBackupPruneResult
  backupSetKeep(n: number): { ok: boolean; error?: string; keep?: number }
  // 全量导出
  exportPreview(opts?: { includeCred?: boolean; skipModules?: boolean }): Promise<DshExportPreviewResult>
  exportCreate(opts?: { includeCred?: boolean; skipModules?: boolean }): DshExportCreateResult
  exportReveal(): { ok: boolean; error?: string }
}
