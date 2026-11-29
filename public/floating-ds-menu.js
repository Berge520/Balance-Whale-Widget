/*
 * 菜单里的「DeepSeek 对话页」行（IIFE，挂 window.WhaleDsMenu）。
 *
 * 为什么单独成文件：floating-page.js 卡在体积棘轮上。这一行只是「建一个按钮 +
 * 绑一个点击」，与页面状态零交集 —— 页面建好容器行（menuRow + 标签）后传进来，
 * 按钮点击关菜单后把网址交给宿主内置浏览器（whale:open-builtin）。
 *
 * 契约：create({ host, close, open }) → void
 *   host  —— 页面建好的按钮容器（menuRow；标签「DeepSeek」已由页面挂好）
 *   close —— 点击后要先关菜单的回调（页面闭包，独立文件拿不到）
 *   open  —— 打开网址的回调（页面转交 whaleApi.openBuiltin，无宿主时由页面兜底实现吞掉）
 * 另可调 setConfig({ url, prompt }) —— 页面 applyConfig 时同步（见下）。
 *
 * 按钮点击只做两件事：关菜单 + 让页面请求宿主开网页。成败由宿主落日志
 * （open-web.js 负责内置浏览器 + 系统浏览器回落），这里不持有 URL 校验逻辑。
 * ⚠️ 也**不要**在这一层加「已打开过就别再发」的去重：窗口复用与连点吞并都在宿主侧
 * （ubrowser-win.js 按 origin 找已开窗口，加载期间连点算一次），页面重载后状态也没了，
 * 双份去重只会互相打架。
 *
 * —— 地址与参数 ——
 * 默认就是 chat.deepseek.com 裸地址（行为与加这功能前完全一致）。用户可在设置页改地址、
 * 加参数、填预设问题：
 *   dsChatUrl    —— 完整地址，可带参数（search=1&thinking=1&autosend=1&m=expert 等）
 *   dsChatPrompt —— 预设问题，非空时拼成 q=<encodeURIComponent>（已有的 q 参数会被替换）
 * ⚠️ 这些参数来自社区逆向与实测总结，**不是官方公开 API**，网页版改版就可能失效 ——
 *   所以全部走「用户自己填」，不在代码里硬编码任何参数名或默认值；失效时用户改回空即可。
 * ⚠️ `q=%s` 里的 `%s` 是**浏览器地址栏**占位符（自定义搜索引擎那套），插件里没有「地址栏
 *   输入」这个环节，传进来只会被当成字面量 %s 发给服务器 —— 故拼装时若发现 q 里是 %s
 *   就整段丢掉，交给「预设问题」那一栏去填真实文本。
 */
(function () {
  // 内置默认地址：与加参数能力之前完全一致
  var DEFAULT_URL = 'https://chat.deepseek.com/'
  // 用户设置（由页面 applyConfig 同步进来）
  var cfgUrl = ''
  var cfgPrompt = ''

  /**
   * 把「用户设的地址 + 预设问题」拼成最终要打开的网址。纯函数，便于单测。
   *
   * 规则（按顺序）：
   *   1. 地址留空 → 用内置默认地址；填了但**不是 http(s)** → 视为无效，回落默认地址
   *      （宿主也会再校验一次 http(s)，这里先挡是为了不让「填错」变成「点了没反应」）
   *   2. 预设问题非空 → 覆盖 q 参数（不追加第二个 q：同名参数的服务端取哪个不可控）
   *   3. 其余参数原样保留、顺序不动 —— 用户怎么填就怎么发，插件不猜他的意图
   * @param {string} url 用户设的地址（可能为空 / 含参数）
   * @param {string} prompt 用户设的预设问题（可能为空）
   * @returns {string} 可交给宿主打开的 http(s) 地址
   */
  function buildChatUrl(url, prompt) {
    var base = String(url || '').trim()
    if (!/^https?:\/\//i.test(base)) base = DEFAULT_URL
    var q = String(prompt || '').trim()
    if (!q) return base
    // 用 URL 解析而不是字符串拼接：保留 fragment / 已有参数，且编码由浏览器负责
    var u
    try {
      u = new URL(base)
    } catch (err) {
      // 连 URL 都构造不出来（地址里混了非法字符）：退成最朴素的拼接，至少别把预设问题丢掉。
      // 分隔符按「已有 query 就补 &」判，避免出现两个 ?
      return base + (base.indexOf('?') >= 0 ? '&' : '?') + 'q=' + encodeURIComponent(q)
    }
    u.searchParams.set('q', q)
    return u.toString()
  }

  // 点击要打开的地址：每次都按当前设置现算（设置页改完立刻生效，无需关菜单重开）
  function currentUrl() {
    return buildChatUrl(cfgUrl, cfgPrompt)
  }

  function create(opts) {
    var o = opts || {}
    var host = o.host
    if (!host) return
    var close = typeof o.close === 'function' ? o.close : function () {}
    var open = typeof o.open === 'function' ? o.open : function () {}
    var btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'dshwv-menu-link'
    btn.textContent = '对话页'
    btn.title = '用 uTools 内置浏览器打开 DeepSeek 对话页（地址与参数可在设置页「dsh → 高级选项」里改）'
    btn.addEventListener('click', function (e) {
      e.stopPropagation()
      close()
      try { open(currentUrl()) } catch (err) {}
    })
    host.appendChild(btn)
  }

  // 页面 applyConfig 时同步用户设置（缺字段时按「用默认地址」处理，不会把上一轮的值留着）
  function setConfig(c) {
    var o = c || {}
    cfgUrl = typeof o.url === 'string' ? o.url : ''
    cfgPrompt = typeof o.prompt === 'string' ? o.prompt : ''
  }

  window.WhaleDsMenu = {
    create: create,
    setConfig: setConfig,
    buildChatUrl: buildChatUrl,
    DEFAULT_URL: DEFAULT_URL,
  }
})();
