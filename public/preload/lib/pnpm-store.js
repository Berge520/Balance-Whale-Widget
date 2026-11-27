/*
 * pnpm store 语境读取（CommonJS，零 utools，只读不写）。
 *
 * 为什么单独成文件：ERR_PNPM_UNEXPECTED_STORE 的修法取决于「哪一层决定了 store」——
 *   · profile 的 pnpm-workspace.yaml 写没写、写的是驼峰 storeDir 还是 pnpm 不认的 kebab；
 *   · 环境变量 PNPM_CONFIG_STORE_DIR 有没有压过文件；
 *   · node_modules/.modules.yaml 里记录的到底是哪个 store。
 * 这些都要读盘 / 读环境变量，而 pnpm-compat 是「纯函数、不读盘、不联网」的叶子
 * （见其文件头），所以事实由本模块采好，调用方（settings/market-compat.js）再注入。
 *
 * 另外提供 hasWorkspace：补 `-w` 重试前必须先确认 profile 下真有 pnpm-workspace.yaml，
 * 否则会撞 ERR_PNPM_NOT_A_WORKSPACE。
 *
 * 只读：不改用户配置、不写任何文件、不记日志（文件不存在是常态，pnpm 的报错本身已给出线索）。
 * 依赖：只 require Node 内置 + util.readText，可在临时目录下无桩单测。
 */
const fs = require('fs')
const path = require('path')
const { readText } = require('./util')

// profile 下有没有 pnpm-workspace.yaml（两个扩展名都认）。
// 供调用方判断「补 -w 重试」是否安全：没有 workspace 时补 -w 会撞 ERR_PNPM_NOT_A_WORKSPACE。
function hasWorkspace(dir) {
  if (!dir) return false
  return fs.existsSync(path.join(dir, 'pnpm-workspace.yaml')) || fs.existsSync(path.join(dir, 'pnpm-workspace.yml'))
}

// 从 pnpm-workspace.yaml 的文本里取 store 的写法与路径。
// pnpm 11 只认驼峰 storeDir；kebab 写法 store-dir 只在 stderr 留一行 WARN 就当没写（11.28.5 实测）。
// honoured=false 表示「写了但 pnpm 不认」，调用方据此给出「改成驼峰」而不是「再加一行」的建议。
function readStorePin(text) {
  const src = String(text == null ? '' : text)
  const camel = /^storeDir:[ \t]*['"]?([^'"\r\n]+?)['"]?[ \t]*$/m.exec(src)
  if (camel) return { path: camel[1].trim(), honoured: true }
  const kebab = /^store-dir:[ \t]*['"]?([^'"\r\n]+?)['"]?[ \t]*$/m.exec(src)
  return kebab ? { path: kebab[1].trim(), honoured: false } : null
}

// 环境里显式指定的 store，优先级高于 profile 的 pnpm-workspace.yaml。
// ⚠️ 只认 PNPM_CONFIG_STORE_DIR（键名大小写不敏感）：npm_config_store_dir 实测不生效（11.28.5），
//    把它写进文案会把用户指去一个改了也没用的变量。
function storeFromEnvironment(env) {
  const src = env && typeof env === 'object' ? env : process.env
  for (const name of Object.keys(src)) {
    const value = src[name]
    if (value && /^pnpm_config_store_dir$/i.test(name)) return { name: name, value: String(value) }
  }
  return null
}

// node_modules/.modules.yaml 里记录的 store（pnpm 用它判断「这棵树是哪个 store 装的」）。
// pnpm 的措辞会变（输出里可能读不到路径），这份记录是稳定的兜底。
function recordedStore(dir) {
  if (!dir) return ''
  const text = readText(path.join(dir, 'node_modules', '.modules.yaml'), '')
  const m = /^storeDir:[ \t]*['"]?([^'"\r\n]+?)['"]?[ \t]*$/m.exec(text)
  return m ? m[1].trim() : ''
}

// 一次读齐：{ pin, env, linked }。
// profile 目录为空（拿不到 DSH_HOME / profile 名）时返回 null —— 调用方据此只给通用建议，
// 不假装知道用户的配置。
function contextOf(dir) {
  if (!dir) return null
  let yaml = readText(path.join(dir, 'pnpm-workspace.yaml'), '')
  if (!yaml) yaml = readText(path.join(dir, 'pnpm-workspace.yml'), '')
  return {
    pin: readStorePin(yaml),
    env: storeFromEnvironment(),
    linked: recordedStore(dir),
  }
}

module.exports = { hasWorkspace, readStorePin, storeFromEnvironment, recordedStore, contextOf }
