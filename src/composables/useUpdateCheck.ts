/*
 * 「关于与更新」的版本信息与检查更新整域。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨），
 * 本域只依赖宿主注入的两个能力（getVersion / checkUpdate），没有其它外部状态。
 *
 * 宿主能力按函数形状注入而非整个 services：这里只用到这两个，注入面越窄越好测。
 */
import { computed, ref } from 'vue'

export function useUpdateCheck(opts: {
  getVersion?: () => string | undefined
  checkUpdate?: (force?: boolean) => any
}) {
  const appVersion = ref('')
  const updateChecking = ref(false)
  const updateResult = ref<any>(null)
  const updateMsg = ref('')
  // 手动检查出「有新版本」时把结果行变成可点入口（点了直接去插件市场更新）
  const hasUpdate = computed(() => !!(updateResult.value && updateResult.value.ok && updateResult.value.hasUpdate))

  // 宿主 getVersion 由 preload 注入；取不到（旧宿主）时留空，界面按「—」展示
  function loadVersion() {
    appVersion.value = opts.getVersion?.() || ''
  }

  function doCheckUpdate(force: boolean) {
    if (!opts.checkUpdate) return
    updateChecking.value = true
    updateMsg.value = ''
    Promise.resolve(opts.checkUpdate(force))
      .then((r: any) => {
        updateResult.value = r || null
        if (!r || !r.ok) updateMsg.value = '检查失败：' + ((r && r.error) || '未知错误')
        // 版本比较的基准是 GitHub 主线（见宿主 api.checkUpdate），可能领先于 uTools 市场 ——
        // 所以只说「发现新版本」，不引导去别处下载：市场要等审核通过才同步，用户此刻能做的只有等
        else if (r.hasUpdate) updateMsg.value = '发现新版本 v' + r.latest + '（当前 v' + r.current + '），等待插件市场审核通过后即可在此更新'
        else updateMsg.value = '已是最新版本'
      })
      .catch((err: any) => {
        updateMsg.value = '检查失败：' + String(err?.message || err)
      })
      .finally(() => { updateChecking.value = false })
  }

  return { appVersion, updateChecking, updateResult, updateMsg, hasUpdate, loadVersion, doCheckUpdate }
}
