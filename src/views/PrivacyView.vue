<script lang="ts" setup>
import { computed, reactive, ref } from 'vue'
import { msgCls, useFlash, type Flash } from '../composables/useFlash'
import { useFold } from '../composables/useFold'
import type { WhaleServices } from '../types/services'

// 「数据与隐私」按项清除整卡：勾选项与二次确认都内聚在本组件，从设置页 App.vue 抽出。
// 唯一的对外出口是「清除成功」——清除后的页面回显刷新（凭据置空 / 设置回填 / 账本重读）
// 要读父级的全局状态（secrets / cfg / usageHistory），子组件读不到，故用 emit('cleared') 交回。
// 父级用 v-if="cardOn('data', 'privacy')" 控制显隐；本卡不读写 cfg，故不接 cfg。
const props = defineProps<{
  // 主窗 preload 注入的宿主 API：按依赖注入传入，避免子组件去读全局
  services: Partial<WhaleServices>
}>()
const emit = defineEmits<{
  (e: 'cleared', picked: { secrets: boolean; config: boolean; ledger: boolean; window: boolean; sounds: boolean; skins: boolean; bubbles: boolean; media: boolean; bubble: boolean; todo: boolean }): void
}>()

// 统一的消息态（Flash）：msg=文案、err=是否错误态；模板用 msgCls(f) 生成 class。
// 定义收口在 composables/useFlash.ts。

const clearConfirm = ref(false)
// 勾选的项才会被清除（凭据 / 设置 / 账本 / 窗口位置与更新缓存 / 按压气泡 / 导入的素材 / 待办与专注记录）
// 「导入的素材」等同「资源」页的「清除全部素材」；一个勾选拆成 sounds/skins/bubbles 三项下发。
// 「按压气泡」单列一项：它的数据天然分散在两处（文案/队列/开关在「挂件设置」里，
// 配图在 whale:bubbles），用户想「把按压气泡整个恢复默认」时不该被迫连挂件其他设置一起清，
// 故给一个组合勾选，一次把文案 + 配图都清掉（host 侧 bubble=true 即做这两件事）。
// 「待办与专注记录」同理合成一项：whale:todo 与 whale:focus 一起清（host 侧 todo=true 即两处都清）。
const clearItems = reactive({ secrets: true, config: true, ledger: true, window: true, bubble: true, assets: true, todo: true })
const anyClearItem = computed(() => clearItems.secrets || clearItems.config || clearItems.ledger || clearItems.window || clearItems.bubble || clearItems.assets || clearItems.todo)
// 二次确认时把「将清除哪些项」写清楚，避免误删
const clearItemNames = computed(() => {
  const names: string[] = []
  // 凭据不止 API Key / 平台 Token：whale:secrets 里还存着各模型密钥与邮件 SMTP 凭据，
  // 二次确认必须写全，否则用户只当清掉两把钥匙，实际把发信配置和模型密钥一起清了
  if (clearItems.secrets) names.push('凭据（含各模型密钥 / 邮件 SMTP）')
  if (clearItems.config) names.push('挂件设置')
  if (clearItems.ledger) names.push('账本用量记录')
  if (clearItems.window) names.push('窗口位置与更新缓存')
  if (clearItems.bubble) names.push('按压气泡（文案 + 配图）')
  if (clearItems.assets) names.push('导入的素材（形象 / 气泡图 / 音效 / 背景与片头媒体）')
  if (clearItems.todo) names.push('待办与专注记录')
  return names.join('、')
})
const dataFlash: Flash = useFlash()

// 卡级折叠：本卡正文长（两段隐私说明 + 七个勾选项 + 清除按钮），与提醒 / 备份 / 关于三卡统一为
// 「默认收起、可展开」，收起后只留标题与摘要，让「数据」组的其它卡上浮。
// 摘要播报当前勾选了几项，收起态也能看出「会不会清东西」
const cardFold = useFold('privacy', false)
const cardSummary = computed(() => {
  const n = [clearItems.secrets, clearItems.config, clearItems.ledger, clearItems.window, clearItems.bubble, clearItems.assets, clearItems.todo].filter(Boolean).length
  return `已勾选 ${n}/7 项`
})

// 清除本地数据：按勾选项清除，需二次确认，避免误触
function clearSelectedData() {
  if (!anyClearItem.value) return
  if (!clearConfirm.value) {
    clearConfirm.value = true
    dataFlash.msg = ''
    dataFlash.err = false
    return
  }
  clearConfirm.value = false
  const picked = { secrets: clearItems.secrets, config: clearItems.config, ledger: clearItems.ledger, window: clearItems.window, bubble: clearItems.bubble, sounds: clearItems.assets, skins: clearItems.assets, bubbles: clearItems.assets, media: clearItems.assets, todo: clearItems.todo }
  try {
    const r = props.services.clearAllData?.(picked) || { ok: false }
    dataFlash.err = !(r && r.ok)
    if (r && r.ok) {
      // 用量趋势的显示区间是纯前端偏好（localStorage，不进宿主存储），随账本一起清掉才叫「清干净」：
      // 不清的话重开插件仍停在上次选的区间，看着像账本没清（实际数据没了，只是区间还被记着）
      if (picked.ledger) { try { localStorage.removeItem('whale:usageRange') } catch (err) {} }
      const names: string[] = []
      if (picked.secrets) names.push('凭据（含各模型密钥 / 邮件 SMTP）')
      if (picked.config) names.push('挂件设置')
      if (picked.ledger) names.push('账本用量记录')
      if (picked.window) names.push('窗口位置与更新缓存')
      if (picked.bubble) names.push('按压气泡')
      if (clearItems.assets) names.push('导入的素材')
      if (picked.todo) names.push('待办与专注记录')
      // 宿主只在挂件原本可见时才销毁重建（隐藏状态保持隐藏），别写成「一定重建」骗用户去找挂件
      // 部分项没清干净时宿主返回 ok:false + error：不能照报「已清除」，否则用户以为全清了
      dataFlash.msg = `已清除：${names.join('、')}。`
        + (picked.config || picked.window ? '挂件已按默认值重置（原本隐藏则仍隐藏）。' : '')
      // 页面回显刷新（凭据置空 / 设置回填 / 账本重读）读父级全局状态，交回父级做
      emit('cleared', picked)
    } else {
      dataFlash.msg = '清除未全部完成：' + ((r && r.error) || '未知错误')
    }
  } catch (err: any) {
    dataFlash.err = true
    dataFlash.msg = '清除失败：' + String(err?.message || err)
  }
}
</script>

<template>
  <!-- [数据] 数据与隐私：按项清除本地数据。根元素即 .card：父级 v-if 控显隐，
       data-search 供搜索滚动锚点定位（构建期据此抽卡片全文索引）。 -->
  <section class="card" data-search="privacy">
    <div class="card-head">
      <h2 class="card-toggle" @click="cardFold.open = !cardFold.open">
        <span class="caret">{{ cardFold.open ? '▾' : '▸' }}</span>清除数据
        <span v-if="!cardFold.open" class="card-sum">{{ cardSummary }}</span>
      </h2>
    </div>
    <template v-if="cardFold.open">
    <p class="hint">凭据（API Key / 平台 Token / 各模型密钥 / 邮件 SMTP）由 uTools 加密存储；账本、窗口位置与导入素材只存本机。</p>
    <p class="hint"><strong>会跟随 uTools 账号同步的数据：</strong>挂件设置、账本用量记录、待办与专注记录 —— 它们存放在 uTools 的账号同步存储里，换电脑登录同一账号会自动带过去。凭据是加密存储且按设备隔离；导入的素材文件本身也只存本机、不同步。模型的余额 / 额度与你手动更新过的<strong>节假日表</strong>只是运行时缓存，只存本机、不同步。</p>
    <p class="hint"><strong>会出网的数据（按功能，请求都不含与你无关的本机数据）：</strong></p>
    <p class="hint">· <strong>余额 / 用量</strong>：DeepSeek 官方（<code>api.deepseek.com</code> / <code>platform.deepseek.com</code>，含密钥）；你在「模型与余额」添加的模型会发往<strong>你填的该厂商接口</strong>（含密钥），不经过中转。</p>
    <p class="hint">· <strong>邮件</strong>：只发往你自己填的 SMTP 服务器。</p>
    <p class="hint">· <strong>素材 / 背景视频下载</strong>：jsDelivr、ghfast.top、GitHub（具体域名见「资源」页下载源旁），全部按官方 sha256 校验。</p>
    <p class="hint">· <strong>检查更新</strong>：先直连 GitHub 取一次版本号，直连不通时经 ghfast.top 代理；不上传本机数据。</p>
    <p class="hint">· <strong>GitHub 加速</strong>：社区源表（<code>raw.hellogithub.com</code> / <code>hosts.gitcdn.top</code>）、公共 DNS（<code>223.5.5.5</code> / <code>1.1.1.1</code> / <code>dns.google</code>）与 github.com 连通性自检。</p>
    <p class="hint">· <strong>dsh</strong>：安装 / 查版本走你选的 npm 源；插件市场目录（npmmirror / <code>awesome-dsh-plugin.com</code>）；版本说明（<code>api.github.com</code> / <code>gh-proxy.com</code> / <code>ungh.cc</code>）。</p>
    <p class="hint">· <strong>节假日表</strong>：只有你点「更新」才请求 jsDelivr 与 <code>gh-proxy.com</code>，不点一次都不发。</p>
    <p class="hint">卸载插件不会自动删除这些数据。要彻底清除请勾选下方内容（<strong>建议先导出备份</strong>，见「备份与恢复」）：</p>
    <label class="field row check">
      <span class="label">凭据 <em>（API Key / 平台 Token / 各模型密钥 / 邮件 SMTP 凭据）</em></span>
      <input type="checkbox" v-model="clearItems.secrets" @change="clearConfirm = false" />
    </label>
    <label class="field row check">
      <span class="label">挂件设置 <em>（大小 / 音效 / 开关等，清除后按默认值重置挂件；含节假日联网更新表）</em></span>
      <input type="checkbox" v-model="clearItems.config" @change="clearConfirm = false" />
    </label>
    <label class="field row check">
      <span class="label">账本用量记录 <em>（今日已用与用量趋势；含 Codex / dsh 本地用量统计缓存）</em></span>
      <input type="checkbox" v-model="clearItems.ledger" @change="clearConfirm = false" />
    </label>
    <label class="field row check">
      <span class="label">窗口位置与更新缓存 <em>（挂件回到默认位置；含 dsh 版本 / 诊断 / 转储 / 市场目录等缓存）</em></span>
      <input type="checkbox" v-model="clearItems.window" @change="clearConfirm = false" />
    </label>
    <label class="field row check">
      <span class="label">按压气泡 <em>（自定义泡泡的文案与配图，清除后回到内置文案与内置图）</em></span>
      <input type="checkbox" v-model="clearItems.bubble" @change="clearConfirm = false" />
    </label>
    <label class="field row check">
      <span class="label">导入的素材 <em>（形象 / 气泡图 / 音效 / 背景与片头媒体，删后回退为内置；等同「资源」页的「清除全部素材」）</em></span>
      <input type="checkbox" v-model="clearItems.assets" @change="clearConfirm = false" />
    </label>
    <label class="field row check">
      <span class="label">待办与专注记录 <em>（待办清单 + 历史专注数据，清后不可恢复）</em></span>
      <input type="checkbox" v-model="clearItems.todo" @change="clearConfirm = false" />
    </label>
    <div class="btn-row">
      <button class="danger utils-btn utils-danger" :disabled="!anyClearItem" @click="clearSelectedData()">
        {{ clearConfirm ? '确认清除选中数据？不可恢复' : '清除选中数据' }}
      </button>
      <button v-if="clearConfirm" class="secondary utils-btn utils-secondary" @click="clearConfirm = false">取消</button>
    </div>
    <p v-if="clearConfirm" class="hint">将清除：{{ clearItemNames || '（未选中任何项）' }}。此操作不可撤销。</p>
    <p v-if="dataFlash.msg" class="msg" :class="msgCls(dataFlash)">{{ dataFlash.msg }}</p>
    </template>
  </section>
</template>

<style scoped>
/* 设计令牌（--fg / --accent / --line / --ok / --err 等）来自 main.css 的 :root。
   通用控件样式（.card / .field / .label / .msg / .hint 等）已由 main.css 统一提供
   （全局唯一来源），本组件只留自身特有的控件样式。
   .btn-row 骨架与 utils 档位配色也已在 main.css，此处不再留副本。
   通用复选框尺寸与配色亦已上提 main.css（全局唯一来源）。 */
</style>