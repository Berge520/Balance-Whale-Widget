/*
 * 设置页「首次运行引导」弹层的状态与动作。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 弹层本体在 components/FirstRunGuide.vue，但「存 / 测」复用「数据」Tab 凭据卡的
 * defineExpose（saveDraft / test / expand），落库与「没填 Key 就送到凭据卡」的收尾也都要
 * 动父级全局（cfg / activeTab / 卡片折叠），故这一层留成一个域。
 *
 * 外部触点全部注入：域内不反向引用 App.vue。
 * 构造点必须晚于 cfg（第 524 行）与 patchCfg，早于它的旧状态块已一并搬走。
 */
import { nextTick, reactive, ref, watch } from 'vue'
import { useFlash, type Flash } from './useFlash'

export function useFirstRunGuide(opts: {
  services: () => any
  cfg: any
  patchCfg: (p: Record<string, any>) => unknown
  credentialsRef: { value: any }
  // 凭据卡的卡级折叠态：传 useFold('credentials') 的返回值（响应式对象，不是 ref —— 见下方赋值处）
  credentialsFold: { open: boolean }
  activeTab: { value: string }
  clearSearch: () => void
  browseSkinsTick: { value: number }
}) {
  const cfg = opts.cfg
  const svc = opts.services

  // 「存过没 / 末四位」的展示来源：凭据卡渲染着就取它的（保存 / 清除后即时跟随），
  // 没渲染（引导弹在任何别的 Tab 上）就退化为问宿主 —— 引导弹层读的就是这一份
  const guideSecretView = reactive({ hasApiKey: false, hasPlatformToken: false })
  function readGuideSecretView() {
    const v = opts.credentialsRef.value
    if (v) {
      guideSecretView.hasApiKey = v.hasApiKey
      guideSecretView.hasPlatformToken = v.hasPlatformToken
      return
    }
    try {
      const s = svc().getSecrets?.()
      guideSecretView.hasApiKey = !!(s && s.hasApiKey)
      guideSecretView.hasPlatformToken = !!(s && s.hasPlatformToken)
    } catch (err) { /* 读失败按「没存过」处理：引导照常可填 */ }
  }
  // 组件挂载 / 卸载（切 Tab、卡被合上）时都要重读一次；展开卡内保存后也同步（见 onGuideSave）
  watch(opts.credentialsRef, readGuideSecretView, { immediate: true })

  // 首次运行引导弹层的独立回执
  const guideFlash: Flash = useFlash()
  const guideSaving = ref(false)
  const showGuide = ref(false)
  // 弹层是「首次自动弹出」还是「用户手动重开」：决定标题口径（欢迎使用 / 配置凭据），
  // 也决定关闭时要不要写 guideDone —— 手动重开时它本来就是 true，不必再写
  const guideReopen = ref(false)
  // 本次引导「保存成功」：置位后组件才推进到第三步（完成页）。
  // 为什么不让组件点完「保存」自己跳：保存可能失败（异常落 guideFlash.err），
  // 乐观跳步会让用户在完成页看到「配置已保存」的红字回执，以为已经存上了。
  // 每次打开弹层都要复位 —— 否则上次存成功留下的 true 会让手动重开直接落在完成页
  const guideSaved = ref(false)

  // 保存并结束引导：复用 saveSecrets 那条宿主通道（内部会 Object.assign 合并，不会清掉 models / notifyMail），
  // 同时把「进入方式」一并落库。凭据为空也允许提交 —— 用户可能只想调进入方式，
  // 这时给一句提示而不是拦着（拦着会让他以为必须填密钥才能用）
  function onGuideSave(p: { apiKey: string; platformToken: string; enterMode: string }) {
    guideSaving.value = true
    try {
      // 只传用户真填了的字段（见 CredentialsView 的 saveDraft）：留空 = 不动已存值，
      // 别把回填的脱敏串当明文存回去。组件不在（切到别的 Tab）时为 undefined = 什么都没存
      const r: { hasApiKey?: boolean } | null | undefined = opts.credentialsRef.value?.saveDraft(p.apiKey, p.platformToken)
      // 保存后清掉卡内草稿并重读脱敏视图（「已保存 · 末四位」要跟着变）；组件不在时是空操作
      opts.credentialsRef.value?.afterSave()
      cfg.enterMode = p.enterMode as typeof cfg.enterMode
      opts.patchCfg({ enterMode: p.enterMode })
      svc().finishFirstRunGuide?.()
      // 保存成功**不关弹层**，只把组件推进到第三步（完成页），由用户点「开始使用 / 去挑形象」关闭。
      // 原先这里直接 showGuide = false，于是第三步的完成页与「去挑形象」入口从来没显示过（死代码）。
      // guideReopen 也不动：完成页的标题口径应与打开时一致，否则重开引导的人会突然看到「欢迎使用」
      guideSaved.value = true
      // 判「有没有 Key」只认宿主回执：页面手里没有明文（老用户回填是空串，直接看输入框会误判未配置）。
      // 组件不在（引导弹在别的 Tab 上）时没有任何草稿可存，按当前脱敏视图判
      const hasKey = r ? !!r.hasApiKey : guideSecretView.hasApiKey
      if (!hasKey) {
        // 没填 API Key：引导仍算走完（否则每次打开都弹），但要把用户送到能补的地方。
        // 不再额外弹卡内回执 —— 完成页本身就有「没有填 API Key」的红字说明，
        // 而弹层此时还盖在上面，那条 4 秒后自动消失的回执多半等不到用户看见
        opts.activeTab.value = 'data'
        // credentialsFold 自 2026-12-01 起是 useFold 返回的响应式对象（不是 ref），故直接写 .open。
        // 这正是把凭据卡折叠态收回父级的好处：写它就等于写那张卡唯一的一份折叠状态，
        // 组件侧不需要再靠 expand() 兜底（保留 expand 只为兼容卡内正文的其他展开路径）
        opts.credentialsFold.open = true
        // 「数据」Tab 的凭据卡不一定在渲染（卡被用户藏起来时 cardOn 为假，ref 为空），
        // 所以两处都开：卡级折叠（本行）与卡内正文（expand）—— 任一处在就能露出输入框
        opts.credentialsRef.value?.expand()
      }
    } catch (err: any) {
      guideFlash.msg = String(err?.message || err)
      guideFlash.err = true
    } finally {
      guideSaving.value = false
    }
  }
  // 引导里的「测试连接」：草稿直接交给卡内的 test（不写回卡内草稿，免得关掉弹层后残留明文）。
  // 凭据卡不在「数据」Tab 时没有 ref，此时无处可测也无处展示结果 —— 引导弹层自己会提示先展开凭据卡
  async function onGuideTest(p: { apiKey: string; platformToken: string }) {
    guideFlash.msg = ''
    await opts.credentialsRef.value?.test({ apiKey: p.apiKey, platformToken: p.platformToken })
  }
  // 跳过 / 关闭：只置位 guideDone，不动凭据也不动进入方式 —— 用户明说现在不想配，就别顺手改他的配置。
  // 手动重开（guideReopen）时 guideDone 早已是 true，但仍调一次：语义一致，且宿主侧是幂等写
  function onGuideSkip() {
    try {
      svc().finishFirstRunGuide?.()
    } catch (err) {}
    showGuide.value = false
    guideReopen.value = false
    guideSaved.value = false
  }
  // 手动重开引导（数据 Tab 凭据卡里的入口）：不改 guideDone，纯粹再展示一次 ——
  // 用户回来多半是想换个 Key 或忘了进入方式在哪调
  function onGuideReopen() {
    guideFlash.msg = ''
    guideFlash.err = false
    guideSaved.value = false
    guideReopen.value = true
    showGuide.value = true
  }
  // 引导完成页的「去挑形象」：关掉引导 → 切到「资源」Tab → 展开「形象」卡折叠区 → 滚到该卡。
  // 不在这里直接下形象 —— 下载是设置页形象区的活儿（含进度、失败提示、已装状态），
  // 引导层只负责把用户带到那儿，免得同一套逻辑写两份（历史上这种重复漏过收件人）。
  // 「展开折叠区」是 AssetsView 内部状态（galleryFolds），父级读不到，故用自增计数下发指令；
  // 加一次 nextTick 让「切 Tab + 命令展开」先落地，再量卡片位置滚动。
  function onGuideBrowseSkins() {
    onGuideSkip()
    opts.clearSearch()
    opts.activeTab.value = 'assets'
    opts.browseSkinsTick.value++
    nextTick(() => {
      const el = document.querySelector('[data-search="assetsSkins"]')
      if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'start', behavior: 'smooth' })
    })
  }

  return {
    guideSecretView, guideFlash, guideSaving, showGuide, guideReopen, guideSaved,
    onGuideSave, onGuideTest, onGuideSkip, onGuideReopen, onGuideBrowseSkins,
  }
}
