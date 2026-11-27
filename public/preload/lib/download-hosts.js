// public/preload/lib/download-hosts.js
/*
 * 「下载会访问哪些域名」的唯一来源（CommonJS，纯函数叶子）。
 *
 * 为什么要有：素材下载会请求若干第三方域名（CDN / 加速代理 / GitHub）。设置页必须**事前**
 * 告诉用户具体是哪几个域名 —— 有用户可能不接受某个域名，或想确认没走奇怪的地址。
 * 这些域名来自 constants 里的候选链常量，若在设置页文案里手写一份，改链时必然漂移；
 * 所以由宿主从常量现推、经 window.services.downloadHosts() 下发，设置页只负责展示。
 *
 * 口径：按候选链**尝试顺序**去重列出；用户自填的加速源是运行时配置，不在本清单里
 * （设置页在开关旁另行说明「开启后你填的地址排最前」）。只解析 origin 的 host，
 * 不含路径 —— 用户关心的是「连了谁」，不是具体文件。
 */
const {
  SKIN_PACK_ORIGIN, SKIN_PACK_DEFAULT_PREFIX, SKIN_PACK_RAW_MAIN, SKIN_PACK_RAW_ITEM_BASE,
  SHARED_CDN_BASE, SHARED_PACK_DEFAULT_PREFIX, SHARED_RAW_BASE,
  BG_VIDEO_URLS,
} = require('./constants')

// 从 URL 取域名；非法 / 空串一律回空（由 uniq 过滤掉）
function hostOf(u) {
  try {
    return new URL(String(u || '')).host
  } catch (err) {
    return ''
  }
}

function uniq(list) {
  const out = []
  for (const h of list) {
    if (h && out.indexOf(h) < 0) out.push(h)
  }
  return out
}

// 三条下载链各自会访问的域名（顺序 = 候选链顺序）。
// 与 skin-packs.js#sourceChain / assets-packs.js#sourceChain / bg-video.js#fetchWithChain 对应，
// 改动那三处时这里会自动跟着变（同一个常量），不需要另改文案。
function downloadHosts() {
  return {
    // 共享角色 / 共享音效：jsDelivr → ghfast → raw 真源
    shared: uniq([
      hostOf(SHARED_CDN_BASE),
      hostOf(SHARED_PACK_DEFAULT_PREFIX),
      hostOf(SHARED_RAW_BASE),
    ]),
    // 随包内置形象：ghfast → github.com Release → raw 兜底 / 单张 raw 直链
    skinPack: uniq([
      hostOf(SKIN_PACK_DEFAULT_PREFIX),
      hostOf(SKIN_PACK_ORIGIN),
      hostOf(SKIN_PACK_RAW_MAIN),
      hostOf(SKIN_PACK_RAW_ITEM_BASE),
    ]),
    // 背景视频：jsDelivr → ghfast → raw
    bgVideo: uniq(BG_VIDEO_URLS.map(hostOf)),
  }
}

module.exports = { downloadHosts, hostOf }
