// 形象换图失败回退 + 命中轮廓读回（从 floating-page.js 抽出：那文件的体积棘轮只缩不涨）。
// 由 floating.html 在 floating-page.js 之前引入，构建时随其它公开文件原样复制到 dist/。
// page 侧接线：img 的 error 监听与命中探针的 onerror 都调 WhaleSkinFallback 拿该换的地址，
// 再自己写 img.src + 重建命中测试画布；轮廓读回调 WhaleHitMap。
// 这里只算「该不该换、换成什么」和「alpha 表能不能用」，不碰页面变量、不碰 DOM。
(function () {
  'use strict';
  if (window.WhaleSkinFallback) return;

  // cur：当前 img.src；def：默认形象的路径；isDefault：页面判「这张就是默认形象」的回调
  // （坏图也会触发 error，不排除就会换到同一张、再报错、再换，死循环刷日志）。
  // 返回 '' 表示不处理：本来就是默认形象，或路径看着不像图（那种情况再换一次也是白费）。
  // data URL 损坏 / 截断只在 <img> 解码时才报错，不接就永远停在破图上；
  // 内置形象是相对路径，文件缺失（包被裁过）同样报错，一并退回默认。
  window.WhaleSkinFallback = function (cur, def, isDefault) {
    if (!def || String(cur) === def || (typeof isDefault === 'function' && isDefault())) return '';
    var u = String(cur || '');
    if (!/^(data:image\/|blob:|\.?\/)/i.test(u)) return '';
    return def;
  };

  // 命中测试的轮廓读回（原先内联在 floating-page.js 的 setupHitTest 里，同样为让行）。
  // probe 已 onload；hitCanvas 是页面建好的 610×610 离屏画布。返回 { alpha } 或 { failed, msg }：
  // 画布读回在个别环境下会被抹成全透明（隐私保护 / 指纹防护），此时 alpha 全是 0，
  // 命中判定会处处判假 → 整只挂件点不动，所以 6×6 网格扫一遍，一个不透明像素都没有就判不可用。
  // 判定归这里，改 hitReady / hitFailed 仍由页面做。
  window.WhaleHitMap = function (probe, hitCanvas) {
    try {
      var ctx = hitCanvas.getContext('2d');
      ctx.drawImage(probe, 0, 0, 610, 610);
      // 一次性读回整张画布的 alpha（每像素第 4 个字节），之后命中判定不再碰 canvas
      var rgba = ctx.getImageData(0, 0, 610, 610).data;
      var alpha = new Uint8Array(610 * 610);
      for (var i = 0, n = alpha.length; i < n; i++) alpha[i] = rgba[i * 4 + 3];
      var opaque = 0;
      for (var gy = 0; gy < 6 && !opaque; gy++) {
        for (var gx = 0; gx < 6; gx++) {
          var px = Math.min(609, Math.floor(gx * 610 / 6 + 305 / 6));
          var py = Math.min(609, Math.floor(gy * 610 / 6 + 305 / 6));
          if (alpha[py * 610 + px] > 10) { opaque = 1; break; }
        }
      }
      if (!opaque) return { failed: true, msg: '命中测试画布读回全透明，降级为矩形判定' };
      return { alpha: alpha };
    } catch (err) {
      return { failed: true, msg: '命中测试画布绘制失败', err: err };
    }
  };
})();
