/*
 * 共享角色图池（IIFE，挂 window.WhaleSharedPool）。
 *
 * 为什么单独成文件：floating-page.js 卡在体积棘轮上。这段是「已装官方共享角色的清单 + 已到手本体
 * + 字节预算淘汰 + 首帧后预取」的一整套缓存，页面侧只把它当「按 imgs 下标抽一张图」的取图器用。
 *
 * 分界线：**池子、本体、在途、死链、到手清单、预取定时器全是本闭包私有**，页面不读其中任何一项，
 * 只调三个入口（抽图 / 收清单 / 收单张本体）。抽签去重（pickOne 的 WeakMap）留在页面，
 * 这里按名注入 —— 它同时服务台词池，搬进来会把两边的状态搅在一起。
 *
 * 契约：create({ deps }) → { randImgSrc, applyPool, takeImg }
 *   randImgSrc(imgs)   randimg 段取图：只抽「已到手」的，同时把想抽的那张发出去要
 *   applyPool(list)    收到清单（首推 / 设置页下载或删除后重推）：清理已不在池中的本体并重新预取
 *   takeImg(id, url)   收到单张本体回包；url 为空串 = 那张已经不在，记死链
 *
 * deps：
 *   pickOne(arr)   页面侧的「不连续重复」抽签（WeakMap 记在数组引用上）
 *   toList(v)      宿主推来的一律按数组兜底
 *   isLite()       极简模式下宿主不推清单、气泡也关着，登记与预取都没意义
 *   canSend()      当前是否有真实的 requestRandimg 通道
 *   send(id)       发一次单张请求，返回是否送出（内部 try/catch）
 */
(function () {
  function create(opts) {
    var deps = (opts || {}).deps || {}

    // 宿主推送的「已装官方可下载形象」**清单**（whale:shared-skins：[{ id, ext, size }]，不含本体）：
    // 台词 v2 randimg 段的共享角色图池。与 customBubbles 分开 —— randimg 抽的是共享角色的
    // 形象图（上游 gif 模块能力），不是用户自定义气泡图；清单为空时 randimg 段整段丢。
    // 为什么推清单而不是整池：整池实测 39MB 原图 / 52MB base64，读盘 + 编码 + 跨进程克隆
    // 全压在「打开挂件」那一下，而且本页要常驻一份、宿主再存一份。现在抽到哪张按 id 单张
    // 来要（whale:randimg → whale:randimg-data），到手存在 sharedImgs（有字节预算，超了淘汰最旧）。
    // 下标语义：randimg 段的 imgs 是「池里第几张」（1 起算），指向 sharedPool 的顺序。
    var sharedPool = [];
    var sharedImgs = {};        // id → data URL（已到手的本体）
    var sharedImgsBytes = 0;    // 已到手本体的原图字节合计（按清单里的 size 记账）
    var sharedPending = {};     // 已发出、还没回包的 id（去重，避免同一张反复要）
    var sharedDead = {};        // 回包为空串的 id：文件已经不在，别再抽它、也别再要它
    var sharedReady = [];       // 已到手的清单项。只在清单/缓存变化时换数组身份 ——
    //                           pickOne 的「不与上次重复」记在数组引用上，每次都新建数组就记不住
    // 本体的字节预算：按清单里的**原图字节**记账，页面里实际是 base64（约 1.37 倍），12MB 原图 ≈ 16MB 字符串。
    // 整池是 39MB 原图 / 52MB base64，且宿主那一份现在完全不留 —— 这里是唯一的一份常驻。
    var SHARED_CACHE_BYTES = 12 * 1024 * 1024;
    var SHARED_PREFETCH = 4;    // 预取的**下限**张数（预算没满就一直预取到满，见 prefetchSharedImgs）
    var SHARED_PREFETCH_FIRST_MS = 800; // 等首帧画完再开始搬图，别跟首帧抢主线程
    var SHARED_PREFETCH_GAP_MS = 200;   // 每张之间隔一下，避免连着几张 1.5MB 克隆挤在同一 tick

    // randimg 段的取图回调（渲染器 randImgSrc / floating-bubble-mods.js 的 modImageSrc）：每次显示从「已装共享角色图」
    // 池里随机抽一张**已经到手**的（不连续重复，复用 pickOne 的 WeakMap 机制）。
    // imgs 是「本段可抽的共享角色下标集」（1 起算，模块编辑器填的就是它）：非空时只在该子集里抽，
    // 空数组 = 不设限、整池随机。没有这个过滤，「随机图池」就成了空设置（曾踩：填了只抽这几张也不生效）。
    // 池子为空、或想要的那几张一张都还没到手时回 null —— 渲染器据此整段丢；
    // 与此同时已经把想要的那张发出去要了，下一次按压（或预取到位）就有图。
    function randImgSrc(imgs) {
      if (!sharedPool.length) return null;
      var cand = filterSharedPool(imgs);
      var want = deps.pickOne(cand);
      // 顺手把「这次想抽的那张」要回来（一次按压至多要一张，免得一口气搬回一堆本体）。
      // 已到手 / 在途 / 已知要不到的 id 由 requestSharedImg 自己跳过
      if (want) requestSharedImg(want.id);
      var ready = readySharedPool(imgs);
      if (!ready.length) return null;
      var one = deps.pickOne(ready);
      return (one && sharedImgs[one.id]) || null;
    }
    // 把 imgs 下标集翻译成 sharedPool 的子集：下标 1 起算（0 / 空 = 随机，落到整池），越界项忽略；
    // 过滤后一张不剩（全是脏值 / 越界）时回退整池，宁可多抽几张也不让整段凭空消失。
    // 整池这一支必须返回 sharedPool 本身：pickOne 的「不与上次重复」记在数组引用上，
    // 每次新建数组等于没有避重（同一张连着抽出来给用户看）。
    function filterSharedPool(imgs) {
      if (!Array.isArray(imgs) || !imgs.length) return sharedPool;
      var out = [];
      for (var i = 0; i < imgs.length; i++) {
        var idx = Math.round(Number(imgs[i]) || 0);
        var e = (idx >= 1 && idx <= sharedPool.length) ? sharedPool[idx - 1] : null;
        if (e && !sharedDead[e.id]) out.push(e);
      }
      return out.length ? out : sharedPool;
    }
    // 「已到手」的那几张（同样按 imgs 限 —— 注意 imgs 的下标指池子位置，不是到手列表的位置）。
    // 不限子集时直接交回 sharedReady，理由同上（数组身份稳定才有避重）。
    function readySharedPool(imgs) {
      if (!Array.isArray(imgs) || !imgs.length) return sharedReady;
      var cand = filterSharedPool(imgs);
      if (cand === sharedPool) return sharedReady;
      var out = [];
      for (var i = 0; i < cand.length; i++) { if (sharedImgs[cand[i].id]) out.push(cand[i]); }
      return out;
    }
    // 重建「已到手」列表：清单换了、新到手一张、淘汰一张、得知一张要不到，都要走这里
    function rebuildSharedReady() {
      var out = [];
      for (var i = 0; i < sharedPool.length; i++) {
        var e = sharedPool[i];
        if (e && sharedImgs[e.id]) out.push(e);
      }
      sharedReady = out;
    }
    // 清单里某张的原图字节数（预算记账用）；清单里没有就按 0，不让预算算飞
    function sharedSizeOf(id) {
      for (var i = 0; i < sharedPool.length; i++) {
        if (sharedPool[i].id === id) return Number(sharedPool[i].size) || 0;
      }
      return 0;
    }
    // 某张在预算里算多少字节。清单一定带 size（宿主按真实文件大小给），这里是异常兜底：
    // 已到手 → 按 base64 长度反推（每 4 字符 ≈3 字节）；还没到手 → 按最坏的一张估。
    // 记账与淘汰必须用同一个口径，否则「加的时候算 90万、减的时候算 0」会把预算一路加爆、
    // 接着把整池淘汰光。
    function sharedCostOf(id) {
      var size = sharedSizeOf(id);
      if (size) return size;
      var url = sharedImgs[id];
      return url ? Math.round(url.length * 0.75) : 900 * 1024;
    }
    // 向宿主单张要一张本体：已到手 / 在途 / 已知要不到的都跳过。
    // 没有真实桥接（单独打开页面调试）时直接不做事，randimg 段维持「没图就不显示」。
    function requestSharedImg(id) {
      if (!id || !deps.canSend()) return;
      if (sharedImgs[id] || sharedPending[id] || sharedDead[id]) return;
      sharedPending[id] = true;
      if (!deps.send(id)) delete sharedPending[id];
    }
    // 回包落地。空串 = 那张文件已经不在（用户在文件管理器里清了 userData/whale-skins）：
    // 记成死链，本次会话不再抽它，免得每次按压都白要一次。
    function takeSharedImg(id, url) {
      delete sharedPending[id];
      if (typeof url !== 'string' || !url) { sharedDead[id] = true; rebuildSharedReady(); return; }
      // 重复回包（重推清单时恰好有在途的那次）：本体已经在手里，不必再占一遍预算
      if (sharedImgs[id]) { rebuildSharedReady(); return; }
      sharedImgs[id] = url;
      sharedImgsBytes += sharedCostOf(id);
      // 超预算就淘汰最旧：id 都以字母开头（画廊自生成 k…、官方 DSniang…/s…），
      // 对象键按插入顺序遍历，所以第一个 key 就是最旧那张
      while (sharedImgsBytes > SHARED_CACHE_BYTES) {
        var oldest = null;
        for (var k in sharedImgs) { oldest = k; break; }
        if (oldest === null) break;
        sharedImgsBytes -= sharedCostOf(oldest);
        delete sharedImgs[oldest];
      }
      rebuildSharedReady();
    }
    // 首帧后空闲预取：在字节预算内把本地尽量填满（预算装不下下一张才停，SHARED_PREFETCH 是下限）。
    // 没这一步的话「打开挂件后第一次按压」大概率没图（要一张、回一张十几毫秒，那一泡早就收起来了）。
    // 预取的是**随机**几张而不是「清单前几张」：前几张永远是先下载的那几张，用户会以为随机池坏了。
    // 按预算而不是固定 4 张：整池可能有 36 张，只留 4 张会让随机永远在那几个角色里打转 ——「抽到不同的共享角色」正是这模块的看点，预算封顶约 10 张。
    var sharedPrefetchTimer = null;
    function prefetchSharedImgs() {
      if (sharedPrefetchTimer) { clearTimeout(sharedPrefetchTimer); sharedPrefetchTimer = null; }
      if (!sharedPool.length || !deps.canSend()) return;
      if (sharedReady.length >= SHARED_PREFETCH && sharedImgsBytes + sharedCostOf(sharedPool[0].id) > SHARED_CACHE_BYTES) return;
      var want = [];
      for (var i = 0; i < sharedPool.length; i++) {
        var id = sharedPool[i].id;
        if (!sharedImgs[id] && !sharedDead[id]) want.push(id);
      }
      // 洗牌后逐张排空（每张之间隔一下，别把几张 1.5MB 的克隆挤进同一个 tick）
      for (var j = want.length - 1; j > 0; j--) {
        var s = Math.floor(Math.random() * (j + 1)), t = want[j];
        want[j] = want[s]; want[s] = t;
      }
      var n = 0;
      var step = function () {
        sharedPrefetchTimer = null;
        if (n >= want.length) return;
        var id = want[n];
        var cost = sharedCostOf(id);
        if (sharedReady.length >= SHARED_PREFETCH && sharedImgsBytes + cost > SHARED_CACHE_BYTES) return;
        requestSharedImg(id);
        n++;
        if (n < want.length) sharedPrefetchTimer = setTimeout(step, SHARED_PREFETCH_GAP_MS);
      };
      sharedPrefetchTimer = setTimeout(step, SHARED_PREFETCH_FIRST_MS);
    }
    // 收到清单（首推 / 设置页下载或删除后重推）：本体缓存里已经不在池中的那几张当场丢掉，
    // 删一张共享角色不该在挂件里留 1.5MB 尸体。死链标记一并清掉 —— 重新下载过的图要能再试。
    function applySharedPool(data) {
      if (deps.isLite()) return; // 极简：宿主不推清单、气泡也关着，整池登记 / 预取都没有意义
      var list = deps.toList(data), next = [];
      for (var i = 0; i < list.length; i++) {
        var e = list[i];
        if (e && typeof e === 'object' && typeof e.id === 'string' && e.id) next.push(e);
      }
      sharedPool = next;
      var keep = {}, bytes = 0;
      for (var j = 0; j < sharedPool.length; j++) {
        var id = sharedPool[j].id;
        keep[id] = true;
        if (sharedImgs[id]) bytes += sharedCostOf(id);
      }
      for (var k in sharedImgs) { if (!keep[k]) delete sharedImgs[k]; }
      sharedImgsBytes = bytes;
      sharedDead = {};
      sharedPending = {};
      rebuildSharedReady();
      // 双重判定照搬页面原实现：函数开头已按极简提前返回，这里再判一次不改变行为
      if (!deps.isLite()) prefetchSharedImgs();
    }

    return { randImgSrc: randImgSrc, applyPool: applySharedPool, takeImg: takeSharedImg };
  }
  window.WhaleSharedPool = { create: create }
})()
