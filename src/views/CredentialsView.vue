<script lang="ts" setup>
import { computed, reactive, ref } from 'vue'
import { msgCls, useFlash, type Flash } from '../composables/useFlash'
import { pad2 } from '../utils/format'
import type { WhaleServices } from '../types/services'

// 「数据」Tab 的 DeepSeek 凭据卡：整卡从设置页 App.vue 抽出（模板 + 草稿状态 + 测试逻辑）。
//
// 为什么要抽：「数据」组里这张卡与「清除数据」「备份与恢复」并列，前两张早已各自成视图，
// 只剩它和首次运行引导（FirstRunGuide）共享同一套「存凭据 / 测连接」逻辑。
//
// 划界——**凭据的草稿与展示态全归本组件**：
//   · secrets（本次输入的草稿，提交后清空）、secretView（宿主脱敏视图：存过没 / 末四位）、
//     secretsFlash（卡内回执）、guides（两段教程的展开态）、credentialsFold（卡级折叠）、
//     testing / testResults / lastTestAt（测试连接的运行态）都只服务这张卡，不再外抛。
//   · 宿主只回脱敏视图、明文不出 preload，所以「配过没」只能靠 secretView 判（见 syncSecretView）。
//
// 对外只留两条出口：
//   1. emit('open-doc') —— 教程里的外链走宿主 openExternal，白名单在宿主侧统一收口；
//   2. defineExpose —— 首次运行引导（父级模板里的 FirstRunGuide）要复用同一套「存 / 测」：
//      它读 hasApiKey / hasPlatformToken / testing / testResults，调用 saveDraft 落库、test 测连接；
//      父级在「清除数据 / 恢复备份」后也要把卡内回显刷新回来，故另有 reset / reloadView；
//      引导里「没填 API Key」要自动展开本卡，故另有 expand。
//      为什么不做成 emit 上抛状态：引导弹层与凭据卡不是父子关系，状态上抛就得在 App.vue 里
//      再存一份同样的 reactive，那是把刚搬走的东西又抄回去一份。
const props = withDefaults(defineProps<{
  // 主窗 preload 注入的宿主 API：按依赖注入传入，避免子组件去读全局
  services: Partial<WhaleServices>
  // 初始 / 当前展开态：父级从 useFold('credentials') 取值后传入（卡级默认展开 / 记忆开关由它统管）；
  // 引导收尾时父级经 expand() 也能改开。点击只上抛 toggle-open，父级写 useFold 的单例
  open?: boolean
}>(), { open: false })
const emit = defineEmits<{
  (e: 'open-doc', url: string): void
  (e: 'toggle-open', open: boolean): void
}>()

// 统一的消息态（Flash）：msg=文案、err=是否错误态；模板用 msgCls(f) 生成 class
const secretsFlash: Flash = useFlash()
// 本次输入的草稿（提交后立即清空）；secretView 是「存过没 / 末四位」的展示来源
const secrets = reactive({ apiKey: '', platformToken: '' })
const secretView = reactive({ hasApiKey: false, hasPlatformToken: false, apiKeyMask: '', platformTokenMask: '' })
// 把宿主的脱敏视图同步到本地（null = 已清空）。
// 输入框留空一律视为「不动已存值」—— 脱敏后无法区分「没填」与「想清空」，
// 想删凭据走「数据与隐私」的清凭据，避免一次误点把配好的 key 冲掉
function syncSecretView(s: { hasApiKey?: boolean; hasPlatformToken?: boolean; apiKeyMask?: string; platformTokenMask?: string } | null | undefined) {
  secretView.hasApiKey = !!(s && s.hasApiKey)
  secretView.hasPlatformToken = !!(s && s.hasPlatformToken)
  secretView.apiKeyMask = String((s && s.apiKeyMask) || '')
  secretView.platformTokenMask = String((s && s.platformTokenMask) || '')
}
// 获取教程默认折叠，点「如何获取？」按钮才展开
const guides = reactive({ apiKey: false, token: false })

// 卡级折叠（填一次就不动）：展开态归父级 useFold('credentials') 持有 ——
// 「管理显示内容」里的默认展开 / 收起、记忆开关、批量收起都只认那套单例。
// 2026-12-01 修：此前这里是 reactive({ open: props.open }) 自持内存态，父级也只传一个
// 恒为 false 的 ref，于是弹窗里明明给这张卡渲染了「默认展开 / 收起」按钮，点了一点反应都没有
// （父级改了配置，本组件不注册到 useFold 的 live 表，收不到推送）。改成受控 prop 后与其余 28 张卡同构。
// 注意「切走 Tab 即卸载」这件事不再由本组件兜：父级 useFold 活在 App 层，跨 Tab 不重建。
const credentialsFold = computed(() => ({ open: props.open }))
function toggleCard() {
  emit('toggle-open', !props.open)
}

const testing = ref(false)
const testResults = ref<Array<{ label: string; ok: boolean; msg: string }>>([])
const lastTestAt = ref(0)
const lastTestText = computed(() => {
  if (!lastTestAt.value) return ''
  const d = new Date(lastTestAt.value)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
})
const canTest = computed(() => !testing.value
  && !!(secrets.apiKey.trim() || secrets.platformToken.trim() || secretView.hasApiKey || secretView.hasPlatformToken))

// 挂载即读一次脱敏视图：本卡在「数据」Tab 才渲染，切走再切回会重新挂载（v-if="cardOn(...)"），
// 正好把期间被清掉 / 恢复上来的凭据重新拉一次。父级不再代读（onMounted 那处已删）。
try { syncSecretView(props.services.getSecrets?.()) } catch (err) {}

// 保存凭据草稿：空字段**不下发**（宿主是 Object.assign 合并，空串会把已存值冲掉），
// 落库后回读一次脱敏视图，页面据此更新「存过没 / 末四位」。返回 null = 什么都没填。
// 供卡内「保存凭据」与首次运行引导（经 defineExpose）共用，避免两处拼参数漂移。
function saveDraft(apiKey: string, platformToken: string) {
  const k = String(apiKey || '').trim()
  const t = String(platformToken || '').trim()
  if (!k && !t) return null
  const draft: { apiKey?: string; platformToken?: string } = {}
  if (k) draft.apiKey = k
  if (t) draft.platformToken = t
  const r = props.services.saveSecrets?.(draft)
  try { syncSecretView(props.services.getSecrets?.()) } catch (err) {}
  return r
}
function saveSecrets() {
  const r = saveDraft(secrets.apiKey, secrets.platformToken)
  // 草稿用完即清：留在 DOM 里等于又把明文摆回页面
  secrets.apiKey = ''
  secrets.platformToken = ''
  secretsFlash.msg = r && r.hasApiKey
    ? '已加密保存'
    : r
      ? '已保存（未填写 API Key，挂件将提示未配置）'
      : '输入框留空 = 不改动已保存的凭据'
  setTimeout(() => { secretsFlash.msg = '' }, 3000)
}
// 测试连接：优先测本次草稿，没填的字段回落到宿主已保存的那把（传空参 = 测已存值）。
// draft 由首次运行引导（父级经 defineExpose）传进来：结果同样写进 testResults，
// 引导弹层与卡内读同一份，不各测一遍；也不写回卡内草稿，免得关掉弹层后残留明文
async function test(draft?: { apiKey: string; platformToken: string }) {
  const key = String(draft ? draft.apiKey : secrets.apiKey).trim()
  const token = String(draft ? draft.platformToken : secrets.platformToken).trim()
  // 草稿为空但存过，也照测 —— 页面拿不到明文，只有宿主能拿
  const doKey = !!key || secretView.hasApiKey
  const doToken = !!token || secretView.hasPlatformToken
  if (!doKey && !doToken) return
  const services = props.services
  testing.value = true
  testResults.value = []
  try {
    // API Key → 余额接口（api.deepseek.com）
    if (doKey) {
      if (!services.testApiKey) {
        testResults.value.push({ label: 'API Key', ok: false, msg: '宿主接口不可用' })
      } else {
        const r = await services.testApiKey(key)
        if (r && r.ok) {
          const cur = r.currency === 'CNY' ? '¥' : (r.currency || '')
          testResults.value.push({ label: 'API Key', ok: true, msg: `连接成功 · 当前余额 ${cur} ${Number(r.totalBalance).toFixed(2)}` })
        } else {
          testResults.value.push({ label: 'API Key', ok: false, msg: (r && r.error) || '未知错误' })
        }
      }
    }
    // 平台 Token → 用量接口（platform.deepseek.com）
    if (doToken) {
      if (!services.testPlatformToken) {
        testResults.value.push({ label: '平台 Token', ok: false, msg: '宿主接口不可用' })
      } else {
        const r = await services.testPlatformToken(token)
        if (r && r.amount !== undefined) {
          testResults.value.push({
            label: '平台 Token',
            ok: true,
            msg: r.empty
              ? '连接成功 · 今日暂无用量记录'
              : `连接成功 · 今日用量 ¥ ${Number(r.amount).toFixed(4)}（${Number(r.tokens || 0).toLocaleString()} tokens）`,
          })
        } else {
          testResults.value.push({ label: '平台 Token', ok: false, msg: (r && r.error) || '未知错误' })
        }
      }
    }
  } catch (err: any) {
    testResults.value.push({ label: '测试', ok: false, msg: String(err?.message || err) })
  } finally {
    testing.value = false
    lastTestAt.value = Date.now()
  }
}

// —— 交给父级的出口（首次运行引导复用 + 清除 / 恢复后的回显刷新） ——
// 清草稿：保存成功后父级要把卡内输入框里的明文清掉（与卡内 saveSecrets 同一口径）
function clearDraft() {
  secrets.apiKey = ''
  secrets.platformToken = ''
}
// 清草稿 + 重读脱敏视图：保存成功后展示要跟着宿主更新（「已保存 · 末四位」）
function afterSave() {
  clearDraft()
  try { syncSecretView(props.services.getSecrets?.()) } catch (err) {}
}
// 凭据被清空（清除数据）：草稿、脱敏视图、卡内回执一并归零
function reset() {
  clearDraft()
  syncSecretView(null) // 已清空：掩码与「存过没」一并归零
  secretsFlash.msg = ''
  secretsFlash.err = false
}
// 凭据被外部改写（恢复备份）：草稿清掉，展示按宿主新的脱敏视图重来
function reloadView() {
  clearDraft()
  try { syncSecretView(props.services.getSecrets?.()) } catch (err) {}
}
// 展开本卡：引导收尾时没填 API Key，把用户送到能补的地方
// 走与点标题同一条上抛，父级写 useFold 单例 —— 折叠态只有一份，不再在本组件留副本
function expand() {
  emit('toggle-open', true)
}
defineExpose({
  hasApiKey: computed(() => secretView.hasApiKey),
  hasPlatformToken: computed(() => secretView.hasPlatformToken),
  testing,
  testResults,
  saveDraft,
  test,
  afterSave,
  reset,
  reloadView,
  expand,
})
</script>

<template>
  <!-- 根元素即 .card：父级 v-if="cardOn('data', 'credentials')" 控显隐并挂 cardCls 高亮，
       data-search 供搜索滚动锚点定位（构建期据此抽卡片全文索引）。 -->
  <section class="card" data-search="credentials">
    <div class="fold">
      <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="credentialsFold.open" @click="toggleCard()">
        {{ credentialsFold.open ? '收起凭据设置' : 'DeepSeek 凭据（API Key / 平台 Token）' }}
      </button>
      <div v-if="credentialsFold.open" class="guide">
        <label class="field">
          <span class="label">API Key</span>
          <input v-model="secrets.apiKey" type="password" :placeholder="secretView.hasApiKey ? `已保存 ${secretView.apiKeyMask}，留空不修改` : 'sk-...'" autocomplete="off" />
        </label>
        <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="guides.apiKey" @click="guides.apiKey = !guides.apiKey">
          {{ guides.apiKey ? '收起教程' : '如何获取 API Key？' }}
        </button>
        <div v-if="guides.apiKey" class="guide2">
          <p class="guide-use"><strong>用途：</strong>读取账户余额，挂件显示余额必需（<strong>必填</strong>）。</p>
          <ol class="guide-steps">
            <li>登录 <a href="#" @click.prevent="emit('open-doc', 'https://platform.deepseek.com')">platform.deepseek.com</a>。</li>
            <li>左侧进「API keys」→「创建 API key」。</li>
            <li>复制 <code>sk-</code> 开头的密钥（仅完整显示一次）。</li>
            <li>粘贴到上方，点「保存凭据」。</li>
          </ol>
          <p class="guide-meta"><strong>保存与安全：</strong>存于本机 uTools 加密存储，仅本插件可读、不上传；只随请求发往 <code>api.deepseek.com</code>，不写日志。长期有效，泄露可在平台删旧 key 换新。</p>
          <p class="guide-note">注意：这是接口密钥，不是「平台 Token」；请勿泄露。</p>
        </div>
        <label class="field">
          <span class="label">平台 Token <em>（可选，「实时·令牌」模式需要）</em></span>
          <input v-model="secrets.platformToken" type="password" :placeholder="secretView.hasPlatformToken ? `已保存 ${secretView.platformTokenMask}，留空不修改` : 'platform.deepseek.com 令牌'" autocomplete="off" />
        </label>
        <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="guides.token" @click="guides.token = !guides.token">
          {{ guides.token ? '收起教程' : '如何获取平台 Token？' }}
        </button>
        <div v-if="guides.token" class="guide2">
          <p class="guide-use"><strong>用途：</strong>可选。用于「实时·令牌」用量模式；不填则本地记账。</p>
          <ol class="guide-steps">
            <li>登录 <a href="#" @click.prevent="emit('open-doc', 'https://platform.deepseek.com')">platform.deepseek.com</a>，按 <code>F12</code> 打开 Network。</li>
            <li>刷新「用量」页，找到 <code>usage/by_api_key/amount</code> 请求。</li>
            <li>复制其 Request Headers 里 <code>Authorization</code> 的值（<code>Bearer eyJ...</code>）。</li>
            <li>粘贴到上方，点「保存凭据」。</li>
          </ol>
          <p class="guide-meta"><strong>保存与安全：</strong>同 API Key，本机加密存储、不上传；只发往 <code>platform.deepseek.com</code>。属网页会话令牌，重登后可能失效，届时自动回落本地记账，重新复制即可。</p>
        </div>
        <div class="btn-row">
          <button class="utils-btn utils-primary" @click="saveSecrets">保存凭据（加密存储）</button>
          <button class="secondary utils-btn utils-secondary" :disabled="!canTest" @click="test()">
            {{ testing ? '测试中…' : '测试连接' }}
          </button>
        </div>
        <p v-if="secretsFlash.msg" class="msg" :class="msgCls(secretsFlash)">{{ secretsFlash.msg }}</p>
        <div v-if="testResults.length" class="test-list">
          <div v-for="(r, i) in testResults" :key="i" class="test-item" :class="r.ok ? 'ok' : 'err'">
            <span class="test-icon">{{ r.ok ? '✓' : '✕' }}</span>
            <div class="test-body">
              <div class="test-label">{{ r.label }}</div>
              <div class="test-msg">{{ r.msg }}</div>
            </div>
          </div>
          <div v-if="lastTestText" class="test-time">上次测试 {{ lastTestText }}</div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* 设计令牌（--fg / --ok / --err 等）来自 main.css 的 :root；
   .card / .field / .label / .msg / .hint / .guide / .guide2 / .fold-toggle / .btn-row
   与「测试连接结果」的 .test-* 系列已由全局样式统一提供（main.css 与 app.css），本组件不留副本。 */
</style>
