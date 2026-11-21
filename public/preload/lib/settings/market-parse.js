/*
 * dsh 插件市场的纯字符串解析（CommonJS，零依赖叶子）。
 *
 * 为什么单独成文件：market-compat.js 顶到 700 行体积棘轮，而下面两个函数只吃 pnpm / dsh 的输出文本，
 * 不读盘、不起进程、不 require 宿主能力；拆出来既让 market-compat 回到可通读的量级，
 * 也让单测能直接喂报错原文。
 *
 * 依赖方向：本模块零 require，只被 market-compat.js 引用（后者原样再导出）。
 */

  // 把长输出**只留尾部**再回传给界面（与 dsh-market 的 message.slice(-1200) 同口径）。
  //
  // ⚠️ 为什么砍头不砍尾：pnpm 的关键诊断（错误码、`For example:` 段、到底是哪个包被判违规）
  //    一律在**末尾**，前面全是 `Progress: resolved … reused …` 这类进度噪声。整段回传会把
  //    真正有用的那几行淹掉，用户还得自己滚到底；而这里的用途正是「让用户一眼看到要照抄什么」。
  //    长度按**行**保留比按字符切更稳：按字符切可能把最后一行（往往就是错误码那行）切半。
  const OUT_TAIL_LINES = 40

  function tailLines(text, maxLines) {
    const s = String(text == null ? '' : text)
    if (!s) return ''
    const max = Number.isFinite(maxLines) && maxLines > 0 ? Math.floor(maxLines) : OUT_TAIL_LINES
    const lines = s.split(/\r?\n/)
    if (lines.length <= max) return s
    return '（省略前面 ' + (lines.length - max) + ' 行）\n' + lines.slice(-max).join('\n')
  }

  // 从 dsh / pnpm 的失败输出里把 allowBuilds 引导信息抠出来。
  //
  // ⚠️ 为什么需要这个解析：github / tarball 来源的插件靠 `prepare` 脚本在安装时构建，
  //    **pnpm 默认拦截构建脚本**，报 `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED`，并给出要写进
  //    pnpm-workspace.yaml 的 key。**那把 key 带 commit hash，安装前拿不到**，
  //    所以「需构建」的条目注定要先失败一次 —— 这不是 bug，而是 pnpm 的安全机制。
  //    既然注定要失败一次，就该把 pnpm 给的原文照搬给用户，省掉「去日志里自己找」这一步。
  //
  // ⚠️ 实测原文（2026-09-23，`dsh plugin --profile web add github:omdsh-dev/DSH-better-sidebar`）：
  //      Add the package to "allowBuilds" in your project's pnpm-workspace.yaml ... For example:
  //      allowBuilds:
  //        dsh-better-sidebar@git+https://github.com/omdsh-dev/DSH-better-sidebar.git#1fcf43cc...: true
  //    → key **不是**反引号包起来的，是缩进两格的裸 yaml 行；形态是 `名字@git+https://….git#<hash>`。
  //    （早先按「反引号 + codeload tar.gz」写的那版在真实输出上只会抠到空 key —— 这条注释就是防回退）
  //
  // 只在输出里出现 allowBuilds 字样时才启用，避免把普通的报错误读成构建拦截。
  function parseAllowBuilds(text) {
    const s = String(text == null ? '' : text)
    if (!/allowBuilds/i.test(s)) return null
    // key = `名字@<来源 URL>`，「: true」之前、缩进之后的那一串。
    // 来源可以是 `git+https://…`、`https://…/x.tgz` 或 codeload 归档地址，统一按「@ 后面跟协议」识别。
    const km = s.match(/^\s*([^\s:][^\s]*@(?:git\+)?https?:\/\/[^\s:]+?)\s*:\s*(?:true|false)?\s*$/m)
    const key = km ? km[1].trim() : ''
    // pnpm-workspace.yaml 的路径：dsh 的结尾提示里给的是绝对路径（Windows 盘符或 POSIX）。
    // ⚠️ 必须**先**匹配「带路径的」再退回裸文件名：报错正文里先出现的是裸名
    //    （`project's pnpm-workspace.yaml`），先匹配裸名就会把绝对路径漏掉。
    const pm = s.match(/([A-Za-z]:\\[^\s]*pnpm-workspace\.yaml|\/[^\s]*pnpm-workspace\.yaml|(?:[\w.\\/-]*pnpm-workspace\.yaml))/g)
    let file = 'pnpm-workspace.yaml'
    if (pm) {
      for (let i = pm.length - 1; i >= 0; i--) {
        const t = pm[i].trim()
        if (t !== 'pnpm-workspace.yaml') { file = t; break }
      }
    }
    return { key: key, file: file }
  }

module.exports = {
  tailLines,
  parseAllowBuilds,
}
