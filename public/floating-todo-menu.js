/*
 * 待办清单的「折叠标题 + 清单重画」（IIFE，挂 window.WhaleTodoMenu）。
 *
 * 为什么单独成文件：floating-page.js 卡在体积棘轮上。这一段 1200–1332 行
 * 全是「按 todoState 渲染菜单里的待办组」，本身不发明状态，只是把页面已有的
 * 清单 / 专注 / 编辑态 / 计时运行态读出来画成 DOM。
 *
 * 分界线：**状态仍归页面**（todoState / todoOn / todoJustDone / todoEdit / timerRunning
 * 都是页面变量，页面直接读写），这里只持有两样纯展示态 —— 折叠开合与组头 DOM。
 * 之所以不把状态也搬进来：todoJustDone / todoEdit 有 8 处页面侧改写（勾掉、编辑、
 * 开始新计时时清空），搬进来就得为一堆小动作开回调，反而把页面改得更碎。
 *
 * 行 / 编辑器的渲染实体在 floating-todo-edit.js（WhaleTodoEdit），这里只负责
 * 「插哪一行、插不插编辑器、空态放哪句说明」。
 */
(function () {
  function create(opts) {
    var o = opts || {}
    var deps = o.deps || {}
    var foldOpen = false
    var foldHead = document.createElement('button')
    foldHead.type = 'button'
    foldHead.className = 'dshwv-group-head dshwv-todo-fold-head'
    var foldArrow = document.createElement('span')
    foldArrow.className = 'dshwv-group-arrow'
    foldArrow.textContent = '▸'
    var foldName = document.createElement('span')
    var foldSum = document.createElement('span')
    foldSum.className = 'dshwv-group-sum'
    foldHead.appendChild(foldArrow)
    foldHead.appendChild(foldName)
    foldHead.appendChild(foldSum)
    var foldBody = document.createElement('div')
    foldBody.className = 'dshwv-group-body'
    var foldInner = document.createElement('div')
    foldInner.className = 'dshwv-group-inner'
    foldBody.appendChild(foldInner)

    // 组头与组体挂进待办块；调用方之后再把添加框 / 清单 / 脚注塞进来（保持原有折叠结构）
    o.block.appendChild(foldHead)
    o.block.appendChild(foldBody)

    function applyFold() {
      foldOpen = foldOpen && deps.on()
      o.block.classList.toggle('dshwv-group-open', foldOpen)
      foldArrow.textContent = foldOpen ? '▾' : '▸'
      foldHead.setAttribute('aria-expanded', foldOpen ? 'true' : 'false')
      var all = (deps.state() && deps.state().items) || []
      var left = 0
      for (var i = 0; i < all.length; i++) if (!all[i].done) left++
      var f = deps.focusItem()
      var name = f ? '待办 · ' + String(f.text || '') : '待办'
      if (foldName.textContent !== name) foldName.textContent = name
      var sum = left > 0 ? left + ' 条未做' : (all.length ? '都已做完' : '暂无')
      if (foldSum.textContent !== sum) foldSum.textContent = sum
      foldHead.title = (f ? '当前专注：' + String(f.text || '') + '；' : '')
        + '点开查看（共 ' + all.length + ' 条，' + left + ' 条未做）'
    }
    foldHead.addEventListener('click', function (e) {
      e.stopPropagation()
      foldOpen = !foldOpen
      applyFold()
    })

    // 拖拽排序容器 / 行内编辑插入位都由页面提供：清单容器常驻，行是每次重画出来的
    var listEl = o.list
    var footEl = o.foot
    var clearBtn = o.clearBtn

    function render() {
      o.block.style.display = deps.on() ? '' : 'none'
      // 折叠标题上的「N 条未做 / 当前任务」要跟着清单与专注任务实时变，不能只在开菜单时算一次
      applyFold()
      deps.summaries()
      deps.status()
      if (!deps.on()) return
      // 容器级监听只挂一次（清单容器常驻，行是每次重画出来的）
      if (window.WhaleTodoEdit.bindDrag) window.WhaleTodoEdit.bindDrag()
      listEl.textContent = ''
      var all = (deps.state() && deps.state().items) || []
      var doneN = 0
      for (var di = 0; di < all.length; di++) if (all[di].done) doneN++
      if (clearBtn) {
        clearBtn.textContent = doneN > 0 ? '清除已完成（' + doneN + '）' : '清除已完成'
        clearBtn.style.display = doneN > 0 ? '' : 'none'
      }
      footEl.style.display = doneN > 0 ? '' : 'none'
      // 只画未完成项 + 本次菜单里刚勾掉的（置灰留在原位，顺序不变）
      var items = []
      for (var i = 0; i < all.length; i++) {
        if (!all[i].done || deps.justDone(all[i].id)) items.push(all[i])
      }
      if (!items.length) {
        // 空态直接铺说明行（和计时 / 专注组同一对 class），不再套一层自带缩进的容器：
        // 容器再 pad 一次，行上的文字就和上面的清单错开一截
        if (all.length) {
          listEl.appendChild(deps.hint('待办都完成了，去设置页加新的'))
        } else {
          listEl.appendChild(deps.hint('还没有待办'))
          listEl.appendChild(deps.hintAct('点击下方输入框快速添加'))
          // 补一句「这里看不到什么」：勾掉的待办不留在挂件里，用户看不到时容易以为丢了
          listEl.appendChild(deps.hint('勾选即完成；已完成的到设置页查看'))
        }
        return
      }
      // 编辑态跟着条目走：只在对应行之后插一整个全宽编辑器 ——
      // 塞进 todo-row（flex 单行）会被挤成窄条，所以由这里负责插入
      items.forEach(function (it) {
        listEl.appendChild(deps.row(it))
        if (deps.editId() === it.id) listEl.appendChild(deps.editor(it))
      })
    }

    function expand() {
      foldOpen = true
      applyFold()
    }
    function isOpen() { return foldOpen }

    return { render: render, expand: expand, isOpen: isOpen, inner: foldInner }
  }

  window.WhaleTodoMenu = { create: create }
})()
