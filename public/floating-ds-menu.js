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
 * 按钮点击只做两件事：关菜单 + 让页面请求宿主开网页。成败由宿主落日志
 * （open-web.js 负责内置浏览器 + 系统浏览器回落），这里不持有 URL 校验逻辑。
 */
(function () {
  // DeepSeek 对话页（挂件菜单「对话页」入口的目标地址）
  var DS_CHAT_URL = 'https://chat.deepseek.com/'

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
    btn.title = '用 uTools 内置浏览器打开 DeepSeek 对话页（内置浏览器不可用时会自动改用系统浏览器）'
    btn.addEventListener('click', function (e) {
      e.stopPropagation()
      close()
      try { open(DS_CHAT_URL) } catch (err) {}
    })
    host.appendChild(btn)
  }

  window.WhaleDsMenu = { create: create }
})()