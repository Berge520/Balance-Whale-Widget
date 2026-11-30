/*
 * cmd /s /c 命令行的参数引号规则（纯函数叶子模块，零 require）
 *
 * 为什么独立：这条线上用 POSIX 式引号会在 2026-09-24 把命令名吃掉（npm.cmd 被当成 not found）。
 * 从 dsh.js 拆出给「崩溃重启胶水」腾行数（dsh.js 有只缩不涨的棘轮）。
 */

// ⚠️ cmd.exe 的引号规则与 POSIX 完全不同，**不能**沿用 POSIX 式引号：
//    （2026-09-24 实测）`cmd /s /c` 会先把整条命令串**再包一层引号**，再按 /s 语义剥掉最外层那对。
//    若我们自己已经在内层用 `"` 包了每个参数，外层补的那对会和它们错配 —— 实测命令名被吃成
//    `dejs\npm.cmd\"`，报「不是内部或外部命令」（日志里那行 `'\"D:\nodejs\npm.cmd\"'` 就是这个）。
//    另一种写法（内层改用 cmd 的 `""` 转义）实测同样失败，因为 /s 的剥离发生在转义解析之前。
//    结论：这条线上**只对真正含空格的参数**加引号，且参数内的引号用 cmd 的 `""` 转义。
//    纯裸参数（install / --prefix / dshmarket…）一律不加，让 cmd 原样吞下。
function quoteCmdArg(s) {
  const v = String(s)
  // 不含空格与特殊字符就不包引号：包了反而会被 /s 的外层引号错配掉
  if (!/[\s"&|<>^()]/.test(v)) return v
  return '"' + v.replace(/"/g, '""') + '"'
}

module.exports = { quoteCmdArg }
