/*
 * 按压气泡（bubble 模型 v3）的模块取值（IIFE，挂 window.WhaleBubbleMods）。
 *
 * 为什么单独成文件：floating-page.js 卡在体积棘轮上。这段是「按 mod 现算文本 / 取图 /
 * 取配色」的纯取值集合 —— 渲染器只认回调，页面只负责把实时数据喂进来，
 * 本身不拥有任何页面状态。
 *
 * 分界线：**唯一的状态是 randModLast（模块对象 → 上次抽中下标）**，它只服务
 * 「连着两次不抽同一条」，没有任何页面侧读者，因此可以整体收进闭包；
 * 其余全部经 deps 现取（余额 / 峰谷 / 时间 / 图片池都在页面里）。
 *
 * 契约：create({ deps }) → { text, imageSrc, style, pick }
 *   text(mod)       模块主文本（含 tpl 套用与占位符替换）
 *   imageSrc(mod)   image / randimg 模块的取图
 *   style(mod)      peak 模块按峰谷二选一的动态配色
 *   pick(mod)       random 模块压中那条台词自带的字号 / 配色
 *
 * 为什么 text 与 pick 必须共用同一次抽签（bubbleRandomPick）：
 * 各自 Math.random() 一次会错位 —— 文本取自 A、样式取自 B。
 */
(function () {
  function create(opts) {
    var deps = (opts || {}).deps || {}

    // 模板占位符与旧台词同一套（deps.renderPlaceholders）；另加四个上游专属 token：
    //   {balance_ds} 余额（同 {balance}）·{expense_ds} 今日已用（同 {today}）·{status} 峰谷状态字·{countdown} 倒计时
    // 认不出的 token 原样留着（与 alertLines 同口径，便于用户发现写错）。模块自带 tpl 为空时用内置自动文本。
    function bubbleModTokenMap() {
      return {
        balance_ds: deps.placeholder('balance'),
        expense_ds: deps.placeholder('today'),
        status: deps.placeholder('peak'),
        countdown: deps.placeholder('countdown'),
        balance: deps.placeholder('balance'),
        today: deps.placeholder('today'),
        peak: deps.placeholder('peak'),
        next: deps.placeholder('next'),
        change: deps.placeholder('change'),
        model: deps.placeholder('model'),
        currency: deps.placeholder('currency'),
        date: deps.placeholder('date'),
        time: deps.placeholder('time'),
        weekday: deps.placeholder('weekday'),
        session: bubbleSessionText(),
      };
    }
    function bubbleApplyTpl(tpl, autoText) {
      var s = String(tpl == null ? '' : tpl);
      if (!s) return autoText;
      var map = bubbleModTokenMap();
      // 长键优先：否则 {balance_ds} 会先被 {balance} 咬掉半截
      var keys = Object.keys(map).sort(function (a, b) { return b.length - a.length; });
      for (var i = 0; i < keys.length; i++) {
        var v = map[keys[i]];
        if (v === null || v === undefined) continue;
        s = s.split('{' + keys[i] + '}').join(String(v));
      }
      return s;
    }
    // session 模块：本项目暂无「对话名」数据源，一律占位「—」（锁定决策：全做但占位）
    function bubbleSessionText() {
      return '—';
    }
    // 峰谷状态字（peak 模块按自身 peakStyle 取，不再依赖全局 peakMode；本项目暂只支持 text/mini 两式的语义合并）
    function bubblePeakStatusText(mod) {
      var st = mod && mod.peakStyle;
      var peak = !!deps.isPeak();
      if (st === 'mini') return peak ? '峰' : '谷';
      return deps.peakLabel(peak);
    }
    function bubblePeakModuleText(mod) {
      var st = mod && mod.peakStyle;
      if (st === 'count') return deps.peakCountdown() || '—';
      return bubblePeakStatusText(mod);
    }
    // 数值模块（balance/bonus/recharge/today）：balance/today 有数据源；bonus/recharge 本项目暂无，回「—」
    function bubbleAmountModuleText(type) {
      if (type === 'balance') return deps.mainAmount();
      if (type === 'today') return deps.placeholder('today');
      return '—';
    }
    // 模块文本回调：按 type 现算自动文本，再套模板（tpl），无数据源回占位「—」
    function bubbleModText(mod) {
      if (!mod || typeof mod !== 'object') return '';
      var type = mod.type;
      if (type === 'text') return deps.renderPlaceholders(String(mod.text || ''));
      if (type === 'random') {
        var lines = Array.isArray(mod.lines) ? mod.lines : [];
        if (!lines.length) return '';
        var pick = bubbleRandomPick(mod);
        return deps.renderPlaceholders(String((pick && pick.t) || ''));
      }
      if (type === 'link') return deps.renderPlaceholders(String(mod.text || mod.url || ''));
      // 报时模块（本插件自有扩展）：自动文本 = 按当前时段取「报时文案池」一句（同小鲸鱼报时口径），
      // 套模板后可写成 {time} / {weekday} 等自定义报时
      if (type === 'time') return bubbleApplyTpl(mod.tpl, deps.timeLabel());
      if (type === 'balance' || type === 'bonus' || type === 'recharge' || type === 'today') {
        return bubbleApplyTpl(mod.tpl, bubbleAmountModuleText(type));
      }
      if (type === 'peak') return bubbleApplyTpl(mod.tpl, bubblePeakModuleText(mod));
      if (type === 'session') return bubbleApplyTpl(mod.tpl, bubbleSessionText());
      if (type === 'quota' || type === 'plan') return bubbleApplyTpl(mod.tpl, bubbleQuotaModuleText(mod));
      return '';
    }
    // random 模块抽取：按台词自带权重 w 抽一条（缺省 1），并按模块对象避重（连着两次不抽同一条）。
    // 口径与段级随机句池（randSegText）一致 —— 用模块对象当 WeakMap 键，同一模块跨多次渲染记住上次下标。
    // 抽签结果只在这里定一次，bubbleModText 与 bubbleModPick 都来取它，
    // 保证「文本」与「字号/配色」来自同一条：各自 Math.random() 一次会错位（文本 A、样式 B）
    var randModLast = new WeakMap();
    function bubbleRandomPick(mod) {
      var lines = Array.isArray(mod && mod.lines) ? mod.lines : [];
      if (!lines.length) return null;
      if (lines.length === 1) return lines[0];
      var last = randModLast.get(mod);
      var idx = deps.weightedPick(lines, function (l) { return (l && !Array.isArray(l) && l.w) || 1; }, function () { return last; });
      if (idx < 0) idx = 0;
      randModLast.set(mod, idx);
      return lines[idx];
    }
    // 压中那条台词自带样式的回调（渲染器只认 { size, color, rgb, bold, italic, ul }）：
    // 上游 random 口径就是「字色 / 字号逐条带」，模块级 size 只是兜底；纯字符串台词无色无号 → 回 null
    function bubbleModPick(mod) {
      if (!mod || typeof mod !== 'object' || mod.type !== 'random') return null;
      var pick = bubbleRandomPick(mod);
      if (!pick || typeof pick !== 'object' || Array.isArray(pick)) return null;
      var o = {};
      if (pick.size != null) o.size = pick.size;
      if (pick.color) o.color = pick.color;
      if (pick.rgb) o.rgb = pick.rgb;
      if (pick.bold === true) o.bold = true;
      if (pick.italic === true) o.italic = true;
      if (pick.ul === true) o.ul = true;
      return o;
    }
    // quota/plan 模块：本项目暂无订阅额度 / 订阅窗口数据源，一律占位「—」（全做但占位；tpl 为空时给「—」）
    function bubbleQuotaModuleText() {
      return '—';
    }
    // 模块取图回调：image 用自定义气泡图（imgId 语义同 v1 台词的 img：空/0 = 随机抽一张，
    // 1..N = 指定第 N 张，见 bubbleImgSrc）；randimg 用共享角色池随机抽（与 randimg 段同源）
    function bubbleModImageSrc(mod) {
      if (!mod || typeof mod !== 'object') return null;
      if (mod.type === 'image') return deps.bubbleImgSrc(mod.imgId);
      if (mod.type === 'randimg') return deps.randImgSrc(mod.imgs);
      return null;
    }
    // 模块动态样式回调（渲染器 modStyle）：只有峰谷模块需要 —— 它自带两套配色，取哪套取决于
    // 当前是峰还是谷，而这个是运行时状态，渲染器无从得知。回 null 表示「不覆盖，用模块自带值」
    function bubbleModStyle(mod) {
      if (!mod || typeof mod !== 'object' || mod.type !== 'peak') return null;
      var peak = !!deps.isPeak();
      // 对象里只放有值的键：空串键会被渲染器当成「没回」而忽略，与不回等价，但白占内存
      var o = {};
      if (peak) {
        if (mod.peakColor) o.color = mod.peakColor;
        if (mod.peakRgb) o.rgb = mod.peakRgb;
        if (mod.peakBg) o.bg = mod.peakBg;
        // 峰态徽章底：默认模板把「峰」做成白字压 rouge 底；漏传它会让白字压在白卡上、整个字隐形（显示不清楚）
        if (mod.peakBgRgb) o.bgRgb = mod.peakBgRgb;
      } else {
        if (mod.offColor) o.color = mod.offColor;
        if (mod.offRgb) o.rgb = mod.offRgb;
        if (mod.offBg) o.bg = mod.offBg;
        if (mod.offBgRgb) o.bgRgb = mod.offBgRgb;
      }
      return o;
    }

    return { text: bubbleModText, imageSrc: bubbleModImageSrc, style: bubbleModStyle, pick: bubbleModPick };
  }
  window.WhaleBubbleMods = { create: create }
})()
