/*
 * settings 域模块：多厂商模型（余额 / 额度）的新增、编辑、删除、主显示与刷新。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4 · P1 宿主切面），方法体一字未改。
 * 依赖只向上（constants / store / api），域内顶层 require，无需注入；推送用的 `whale:models`
 * 通道由装配层当工厂参数注入（回调包箭头函数，工厂求值期只存引用、不碰 widget 层）。
 *
 * 八个方法：getModels / getModelTemplates / getModelsConfig / saveModel / removeModel /
 * setMainModel / testModel / refreshModels。
 *
 * 三条硬约定，搬文件时别丢：
 *   ① `writeSecrets` 是「整体重建」，改模型密钥时必须带上原有 apiKey / platformToken，
 *      否则只改一个模型密钥会把 DeepSeek 的密钥一起清掉；
 *   ② `removeModel` 的状态清不掉必须报失败 —— 否则模型会在「刷新余额」后带着旧数据复活；
 *   ③ `refreshModels` 单条失败不让整批 reject，但要汇总失败清单回给设置页。
 */
const { MODEL_TEMPLATES, MODEL_MAX, DEFAULT_MAIN_MODEL } = require('../constants')
const {
  readConfig, patchConfig, readSecrets, writeSecrets,
  normModelId, normModel, sanitizeKey, dropModelState,
} = require('../store')
const { fetchModelBalance, refreshModels: refreshModelsApi, getModelsPayload } = require('../api')

module.exports = function createModelsDomain({ pushModels }) {
  return {
    // —— 多厂商模型（余额 / 额度）——
    // 列表（含内置 DeepSeek 那条）+ 当前主显示模型，供设置页与挂件菜单渲染
    getModels() {
      return getModelsPayload()
    },
    // 厂商模板表：设置页「添加模型」时按模板预填字段路径与接口地址
    getModelTemplates() {
      return { templates: MODEL_TEMPLATES, max: MODEL_MAX, mainModelId: DEFAULT_MAIN_MODEL }
    },
    // 完整模型配置（含接口地址与字段路径）：设置页行内编辑要原样回填。
    // getModels() 的载荷是给挂件显示用的，只有余额/额度几个字段，回填会丢配置。
    getModelsConfig() {
      return readConfig().models
    },
    // 新增 / 编辑一个模型。key 传 undefined 表示「不动密钥」（编辑时用户可能不改）；
    // 传空串表示清空该模型的密钥。
    saveModel(model, key) {
      const m = normModel(model)
      if (!m) return { ok: false, error: '模型 ID 无效' }
      const cfg = readConfig()
      const list = cfg.models.slice()
      const i = list.map((x) => x.id).indexOf(m.id)
      if (i < 0 && list.length >= MODEL_MAX) {
        return { ok: false, error: '最多添加 ' + MODEL_MAX + ' 个模型' }
      }
      if (i < 0) list.push(m)
      else list[i] = m
      patchConfig({ models: list })
      if (key !== undefined) {
        // writeSecrets 是「整体重建」，这里必须带上原有 apiKey/platformToken，
        // 否则只改一个模型密钥会把 DeepSeek 的密钥一起清掉
        const cur = readSecrets()
        const models = Object.assign({}, cur.models)
        const k = sanitizeKey(key)
        if (k) models[m.id] = k
        else delete models[m.id]
        writeSecrets({ apiKey: cur.apiKey, platformToken: cur.platformToken, models: models })
      }
      pushModels()
      return { ok: true, id: m.id, hasKey: !!readSecrets().models[m.id] }
    },
    // 删除模型：同时清掉运行时状态与密钥槽位；被删的是主显示时回退 DeepSeek
    removeModel(id) {
      const mid = normModelId(id)
      if (!mid) return { ok: false, error: '模型 ID 无效' }
      const cfg = readConfig()
      // models 先于 mainModelId 处理：列表里已没有这个 id，主显示会自动回退
      patchConfig({ models: cfg.models.filter((m) => m.id !== mid), mainModelId: cfg.mainModelId })
      // 状态清不掉时模型会在「刷新余额」后带着旧数据复活，必须报失败；配置与密钥两处失败会抛异常，不必判
      const stateCleared = dropModelState(mid)
      const cur = readSecrets()
      const models = Object.assign({}, cur.models)
      delete models[mid]
      writeSecrets({ apiKey: cur.apiKey, platformToken: cur.platformToken, models: models })
      pushModels()
      return stateCleared ? { ok: true } : { ok: false, error: '模型已删除，但本地状态清不掉，重启后可能重新出现，请重试' }
    },
    // 切换挂件主显示的模型（'deepseek' 为内置）
    setMainModel(id) {
      const cfg = readConfig()
      const mid = normModelId(id) || DEFAULT_MAIN_MODEL
      if (mid !== DEFAULT_MAIN_MODEL && !cfg.models.some((m) => m.id === mid)) {
        return { ok: false, error: '模型不存在' }
      }
      patchConfig({ mainModelId: mid })
      pushModels()
      return { ok: true, mainModelId: readConfig().mainModelId }
    },
    // 用给定条目直接验证（不落库）：key 省略时取该模型已保存的密钥
    testModel(model, key) {
      const m = normModel(model)
      if (!m) return Promise.resolve({ ok: false, error: '模型 ID 无效' })
      const k = sanitizeKey(key) || readSecrets().models[m.id] || ''
      return fetchModelBalance(m, k)
    },
    // 刷新模型余额/额度（ids 省略 = 全部），结果落运行时状态并推给挂件。
    // 单条查询失败不会让整批 reject（api 里把错误写进各模型自己的 error），所以这里要
    // 汇总一份失败清单回给设置页 —— 否则页面只能报「已刷新」，用户看不出哪几个其实没查到。
    refreshModels(ids, force) {
      return refreshModelsApi(ids, force).then((st) => {
        pushModels()
        const want = Array.isArray(ids) && ids.length ? ids : null
        const errors = []
        for (const m of readConfig().models) {
          if (want && want.indexOf(m.id) < 0) continue
          const e = st && st[m.id] && st[m.id].error
          if (e) errors.push({ id: m.id, name: m.name || m.id, error: String(e) })
        }
        return { ok: true, errors: errors }
      })
    },
  }
}
