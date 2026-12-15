<script lang="ts" setup>
// ============================================================================
// 「用量与账本」卡里的「自定义单价」块（仅平台令牌模式下出现）。
// 从 UsageView.vue 抽出：四列价格网格 + 按模型覆盖列表，模板近百行、样式近四十行，
// 与卡内其它区不共享状态（只读写 cfg.tokenPrice，落盘仍由父级 emit 出去）。
//
// 折叠态与「删除这一条」的二次确认都只服务本块，故一并收进本组件，
// 父级不再持有这两个纯展示态。
// ============================================================================
import { ref } from 'vue'

defineProps<{
  // 挂件配置：本块只读 tokenPrice（以及 usageMode 决定是否渲染）
  cfg: any
  // 「按模型覆盖」的条数上限（父级 PRICE_MODEL_MAX）
  priceModelMax: number
}>()

const emit = defineEmits<{
  // 全局单价字段：key 是 cfg.tokenPrice 下的字段名；按模型另接受 hitPeak / missPeak / outPeak。
  // 带 index 时改的是「按模型覆盖」里的某一条
  (e: 'token-price-change', p: { key: string; value: any; index?: number }): void
  (e: 'add-price-model'): void
  (e: 'remove-price-model', i: number): void
}>()

// 整块（4 列价格网格 + 按模型覆盖列表）平时用不到但很长，故可折。
// 默认展开 —— 本块只在「平台令牌」模式下渲染，进得来的基本就是要改价的。
const priceFold = ref(true)
// 单价模型行的删除确认：删错一条要手抄三组价格回来，代价高 —— 与模型卡的删除同款，
// 点「删」先把那一行切成确认条，点「确认删除」才真删、点「取消」退回（同一时刻只开一行）。
const priceDelConfirm = ref<number | null>(null)

// 峰价留空 ⇒ 由宿主按谷价 × 2 存储；0 是免费时段，不能被当作空输入。
function onPeakPriceChange(i: number, key: string, raw: string) {
  const n = raw === '' ? NaN : Number(raw)
  emit('token-price-change', { index: i, key, value: Number.isFinite(n) ? n : undefined })
}
</script>

<template>
  <div v-if="cfg.usageMode === 'token'" class="price-box">
    <button class="link-btn utils-btn utils-secondary fold-toggle" type="button" :aria-expanded="priceFold" @click="priceFold = !priceFold">
      {{ priceFold ? '收起自定义单价' : '自定义单价（调价未更新 / 自定价目）' }}
    </button>
    <div v-if="priceFold">
      <label class="field row check">
        <span class="label">自定义单价</span>
        <input type="checkbox" :checked="cfg.tokenPrice.on"
               @change="emit('token-price-change', { key: 'on', value: ($event.target as HTMLInputElement).checked })" />
        <span class="hint">整表覆盖（关闭则全用内置价目表）</span>
      </label>
      <div v-if="cfg.tokenPrice.on" class="price-row">
        <label class="price-cell">
          <span class="price-name">缓存命中</span>
          <input class="num" type="number" min="0" step="0.01" :value="cfg.tokenPrice.hit"
                 @change="emit('token-price-change', { key: 'hit', value: Number(($event.target as HTMLInputElement).value) })" />
        </label>
        <label class="price-cell">
          <span class="price-name">缓存未命中</span>
          <input class="num" type="number" min="0" step="0.01" :value="cfg.tokenPrice.miss"
                 @change="emit('token-price-change', { key: 'miss', value: Number(($event.target as HTMLInputElement).value) })" />
        </label>
        <label class="price-cell">
          <span class="price-name">输出</span>
          <input class="num" type="number" min="0" step="0.01" :value="cfg.tokenPrice.out"
                 @change="emit('token-price-change', { key: 'out', value: Number(($event.target as HTMLInputElement).value) })" />
        </label>
      </div>
      <label class="field row">
        <span class="label">币种</span>
        <select :value="cfg.tokenPrice.cur"
                @change="emit('token-price-change', { key: 'cur', value: ($event.target as HTMLSelectElement).value })">
          <option value="CNY">人民币 CNY</option>
          <option value="USD">美元 USD</option>
        </select>
        <template v-if="cfg.tokenPrice.cur === 'USD'">
          <span class="label">汇率</span>
          <input class="num" type="number" min="0" step="0.01" :value="cfg.tokenPrice.rate"
                 @change="emit('token-price-change', { key: 'rate', value: Number(($event.target as HTMLInputElement).value) })" />
          <span class="num-text">元/USD</span>
        </template>
      </label>
      <p class="hint">
        单价单位：{{ cfg.tokenPrice.cur === 'USD' ? '美元' : '元' }} / 百万 token。全局填谷价（峰价自动翻倍）；按模型可单独填峰价。
        <template v-if="cfg.tokenPrice.cur === 'USD'">按上方汇率折成人民币记账。</template>
        改动在下次刷新余额时生效。
      </p>

      <div class="price-models-head">
        <p class="group-title">
          按模型覆盖 <em>（只改列出的模型，其余用内置价目表；名称按子串匹配）</em>
        </p>
        <!-- 添加按钮放在段头而不是列表末尾：列表满 20 条时要滚到底才点得到，
             空列表时又会孤零零卡在图表上方（还被纵轴满格刻度压住） -->
        <button class="export-btn utils-btn utils-outline price-add" type="button"
                :disabled="cfg.tokenPrice.models.length >= priceModelMax"
                :title="cfg.tokenPrice.models.length >= priceModelMax ? '已达上限（' + priceModelMax + ' 条）' : '加一条按模型覆盖的单价'"
                @click="emit('add-price-model')">＋ 添加模型</button>
      </div>
      <div v-for="(it, i) in cfg.tokenPrice.models" :key="i" class="price-row price-model">
        <label class="price-cell price-cell-model">
          <span class="price-name">模型名</span>
          <input class="num" type="text" spellcheck="false" placeholder="deepseek-v4-pro"
                 :value="it.name"
                 @change="emit('token-price-change', { index: i, key: 'name', value: ($event.target as HTMLInputElement).value })" />
        </label>
        <label class="price-cell">
          <span class="price-name">缓存命中</span>
          <input class="num" type="number" min="0" step="0.01" :value="it.hit"
                 @change="emit('token-price-change', { index: i, key: 'hit', value: Number(($event.target as HTMLInputElement).value) })" />
        </label>
        <label class="price-cell">
          <span class="price-name">缓存未命中</span>
          <input class="num" type="number" min="0" step="0.01" :value="it.miss"
                 @change="emit('token-price-change', { index: i, key: 'miss', value: Number(($event.target as HTMLInputElement).value) })" />
        </label>
        <label class="price-cell">
          <span class="price-name">输出</span>
          <input class="num" type="number" min="0" step="0.01" :value="it.out"
                 @change="emit('token-price-change', { index: i, key: 'out', value: Number(($event.target as HTMLInputElement).value) })" />
        </label>
        <button class="export-btn price-del utils-btn utils-outline" type="button"
                :title="priceDelConfirm === i ? '取消删除' : '删除这一条'"
                @click="priceDelConfirm = priceDelConfirm === i ? null : i">{{ priceDelConfirm === i ? '取消' : '删' }}</button>
        <div class="price-peaks">
          <label v-for="item in [{ key: 'hit', label: '缓存命中' }, { key: 'miss', label: '缓存未命中' }, { key: 'out', label: '输出' }]"
                 :key="item.key" class="price-cell">
            <span class="price-name">峰值 · {{ item.label }}</span>
            <input class="num" type="number" min="0" :placeholder="String((Number(it[item.key]) || 0) * 2)" :value="String(it[item.key + 'Peak'] ?? '')"
                   @change="onPeakPriceChange(i, item.key + 'Peak', ($event.target as HTMLInputElement).value)" />
          </label>
          <span class="hint price-peak-hint">单位：{{ cfg.tokenPrice.cur === 'USD' ? '美元' : '元' }} / 百万 token；峰值留空按谷价 × 2 计算。</span>
        </div>
      </div>
      <div v-if="priceDelConfirm !== null && cfg.tokenPrice.models[priceDelConfirm]" class="price-row price-confirm">
        <span>删除「{{ cfg.tokenPrice.models[priceDelConfirm].name || '未命名模型' }}」这条单价覆盖？价格需重新填写。</span>
        <button class="export-btn utils-btn utils-outline"
                @click="emit('remove-price-model', priceDelConfirm as number); priceDelConfirm = null">确认删除</button>
        <button class="link-btn utils-btn utils-secondary" @click="priceDelConfirm = null">取消</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 自定义单价（令牌模式）：与额度块同样用虚线分隔，三格单价并排一行 */
.price-box {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed var(--line);
}
/* 「按模型覆盖」段头：标题与「＋ 添加模型」同一行（按钮靠右）。
   分隔线原本挂在 .group-title 上，改由整行承担 —— 只挂标题时线只画到标题宽度，
   按钮会像漂在线外；标题自身的 margin / padding / border 一并抹掉。 */
.price-models-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 18px 0 6px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}
.price-models-head .group-title {
  flex: 1;
  min-width: 0;
  margin: 0;
  padding-top: 0;
  border-top: 0;
}
.price-add {
  flex: none;
}
.price-row {
  display: flex;
  gap: 10px;
  margin: 6px 0;
}
.price-model { flex-wrap: wrap; align-items: flex-end; }
.price-peaks { flex: 0 0 100%; display: flex; flex-wrap: wrap; gap: 8px 10px; }
.price-peak-hint { flex: 1 0 100%; }
.price-cell {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
}
.price-name {
  font-size: 12px;
  color: var(--fg-dim);
}
.price-cell .num {
  width: 100%;
}
/* 「按模型覆盖」的模型名要填得下完整模型名（如 deepseek-v4-flash-vision-exp），比三格单价宽些 */
.price-cell-model {
  flex: 1.6;
}
/* 删除按钮与输入框底边对齐（price-cell 是列布局，标签在上、输入在下） */
.price-del {
  align-self: flex-end;
}
/* 确认条：复用 .price-row 的间距，但横向排文字与按钮（与模型卡的 .mm-confirm 同款） */
.price-confirm {
  flex-wrap: wrap;
  align-items: center;
  font-size: 12px;
  color: var(--fg-dim);
}
</style>
