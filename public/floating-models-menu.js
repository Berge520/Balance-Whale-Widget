/*
 * 菜单里的「模型」组渲染（IIFE，挂 window.WhaleModelsMenu）。
 *
 * 为什么单独成文件：floating-page.js 卡在体积棘轮上，这段是菜单里唯一「只读数据 + 建 DOM +
 * 绑一个点击」的小单元，且与页面其它状态零交集 —— 页面只把「现在的模型列表 / 主显示 id」
 * 推进来，渲染产物全落进宿主给的容器。
 *
 * 契约：create({ host, deps }) → { set, render }
 *   host —— 挂列表的容器（模型组的 body，由页面建好）
 *   deps —— { valueText, codexWin, onPick, onAfterRender }
 *     valueText(m)       数值文案（额度型「已用 x%」/ 余额型原币种金额），单一来源仍在页面
 *     codexWin(w)        Codex 订阅窗口摘要，塞进悬浮提示
 *     onPick(id)         点了某个模型（页面转成 whaleApi.setMainModel）
 *     onAfterRender()    渲染后回调：页面要顺手刷新折叠摘要（摘要文案归页面）
 * 状态（列表与主显示 id）封闭在闭包里，页面不再持有第二份。
 */
(function () {
  function create(opts) {
    var o = opts || {}
    var host = o.host
    var deps = o.deps || {}
    var models = []
    var mainId = ''

    function render() {
      // 只有内置 DeepSeek 时整组收起，菜单保持原样；添加过模型才出现
      var hasExtra = models.length > 1
      host.style.display = hasExtra ? '' : 'none'
      if (deps.onAfterRender) deps.onAfterRender()
      host.textContent = ''
      if (!hasExtra) return
      for (var i = 0; i < models.length; i++) {
        (function (m) {
          var row = document.createElement('button')
          row.type = 'button'
          var on = m.id === mainId
          row.className = 'dshwv-model-row' + (on ? ' dshwv-model-on' : '')
          var mark = document.createElement('span')
          mark.className = 'dshwv-model-mark'
          mark.textContent = on ? '✓' : ''
          var name = document.createElement('span')
          name.className = 'dshwv-model-name'
          name.textContent = m.name + (m.builtin ? '（内置）' : '')
          var val = document.createElement('span')
          val.className = 'dshwv-model-val' + (m.error ? ' dshwv-model-err' : '')
          val.textContent = deps.valueText(m)
          // Codex 的订阅窗口塞进悬浮提示：菜单行只有一行，放不下窗口信息，鼠标停一下就能看到
          var winTip = m.kind === 'codex' ? deps.codexWin(m.codexWindows) : ''
          row.title = (m.error ? m.error : (on ? '当前挂件主显示' : '点击设为挂件主显示')) + (winTip ? ' · ' + winTip : '')
          row.appendChild(mark); row.appendChild(name); row.appendChild(val)
          row.addEventListener('click', function (e) {
            e.stopPropagation()
            if (on) return
            deps.onPick(m.id)
          })
          host.appendChild(row)
        })(models[i])
      }
    }

    // 页面推数据：列表引用 + 主显示 id，推完自己决定要不要重画（推送点只有一处）
    function set(list, id) { models = list || []; mainId = String(id || ''); render() }

    return { set: set, render: render }
  }
  window.WhaleModelsMenu = { create: create }
})()
