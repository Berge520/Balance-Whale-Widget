/*
 * 气泡的「纯参数层」：配色预设、行类型→样式类、字号基准表、字号档表、可用区域与缩字下限。
 *
 * 从 bubble-render.js 拆出（体积棘轮）：这里全是常量，零依赖、不碰 DOM、不 import 任何东西，
 * 渲染器与设置页编辑器共用同一份 —— 拆开之后 node 侧单测可以直接 import 本文件核对数值，
 * 不必再去正则匹配渲染器源码。
 *
 * ⚠️ 与 CSS 的副本一致性仍由 scripts/check-shared.mjs 钉住，本文件改名或挪走必须同步
 * check-shared.mjs 里的三个取数函数（BUBBLE_FONT / THEMES / 「/ 1026」注释），否则闸门失效：
 *   BUBBLE_FONT 字号 ↔ .dshwv-label/amount/period/hint；
 *   THEMES.default 配色 ↔ .dshwv-bubble 的变量默认值；
 *   下方「/ 1026」注释 ↔ CSS 的 --dshw-u 除数。
 */

// 气泡配色预设：气泡颜色全部走 CSS 变量，换主题只重写变量、不重建 DOM。
// 「低余额」的红色是状态色，不随主题变（见 CSS 的 .dshwv-low）
export const THEMES = {
  default: { text: '#536ba9', hint: '#9fb0d9', fill: '#FFFFFF', stroke: '#203170' },
  dark:    { text: '#dbe4ff', hint: '#94a3c8', fill: '#1f2437', stroke: '#8fa3e0' },
  sakura:  { text: '#a3486f', hint: '#c98aa8', fill: '#FFF3F8', stroke: '#d9789f' },
  // 未至之境：深海军蓝底 + 品牌蓝描边（与「界面深浅色」的同名主题同源）
  fantasy: { text: '#E8F1FF', hint: '#8FA8CC', fill: '#0A1020', stroke: '#3A7BFF' },
};

// 台词行类型 → 样式类：A 标签行 / B 金额行 / P 时段行 / C 说明行
export const BUBBLE_STYLE_CLASS = { A: 'dshwv-label', B: 'dshwv-amount', P: 'dshwv-period', C: 'dshwv-hint' };

// 气泡自适应：三行字号固定（数值与 CSS 的 .dshwv-label/amount/period/hint 必须一致），
// 长文案换行后可能撑出气泡，这里按可用区域测量后等比缩小字号
// （只缩不放，正常内容保持原字号）；单位 u = 挂件基准 / 1026，与 CSS 的 --dshw-u 一致
export const BUBBLE_FONT = { 'dshwv-label': 72, 'dshwv-amount': 140, 'dshwv-period': 114, 'dshwv-hint': 72 };

// 泡泡模块的字号档表（fz 取 1~11，下标 0~10 对应档位 1~11），只归渲染器与编辑器使用
export const FONT_TIERS = [26, 32, 40, 48, 58, 66, 72, 90, 104, 114, 140];

// 气泡内文字可用区域（单位 u = 挂件基准/1026）。与 CSS 里 .dshwv-bubble 的放大倍数(1.18)保持一致：
// 圆圈放大多少，这里就放大多少，字号才会跟着变大而不是被压小。
// FIT_H 430 是按「说明行折成两行」定的：三行全展开约 404u（72×1.15 + 140×1.05 + 9 + 2×72×1.15），
// 留到 430u 才不会被折行后的高度反压回去；再大就顶到大椭圆下缘（内高约 547u，居中后下侧仅 251u）
export const FIT_W = 660;
export const FIT_H = 430;
// 缩字下限：单行缩到 FIT_HARD_MIN 仍放不下时不再缩，改走「换行 → 省略号」（见 fitRowOverflow）。
// 0.34 来自实测：档位 1（u≈0.119px）下最小模块 41u 缩到 0.34 约 1.7px —— 已到可读性底线，
// 再缩等于把字糊掉，不如换行或截断
export const FIT_HARD_MIN = 0.34;
