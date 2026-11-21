// test/_css.mjs
// 设置页样式在 2026-11-21 拆成 src/styles/main/*.css 与 src/styles/app/*.css（体积棘轮），
// 两个入口 src/main.css / src/app.css 只剩 @import 清单。
// 断言一律查「拆开后的全部片段」：只读入口清单会拿不到任何规则，变成永远通过的假绿。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

/** 读一个或多个 src/styles/<dir> 下的片段，按清单顺序拼接 */
export function readCssDir(dir) {
  const abs = path.join(here, '..', 'src', 'styles', dir)
  return fs
    .readdirSync(abs)
    .filter((f) => f.endsWith('.css'))
    .sort()
    .map((f) => fs.readFileSync(path.join(abs, f), 'utf8'))
    .join('\n')
}

/** src/styles/main/*.css 全量（原 src/main.css 的正文） */
export const mainCss = () => readCssDir('main')

/** src/styles/app/*.css 全量（原 src/app.css 的正文） */
export const appCss = () => readCssDir('app')
