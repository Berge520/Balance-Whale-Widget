import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// 素材包目录（public/whale-pack/）里只有**大件**不该进插件包：
//   - skins-pack.whaleassets 是发 Release 的远程附件本身（v1.8.0 起 1 张约 73KB），随包等于白减体积；
//   - manifest.json 是做核对用的中间产物，运行时用不到。
// 但 thumbs/（v1.8.0 起 1 张缩略图，约 4KB）必须进包：设置页「内置资源」折叠区用相对路径
// './whale-pack/thumbs/<id>.webp' 显示缩略图，让用户下载前就能看见长什么样。
// 下面四张清单同时被 scripts/check-public-tracked.mjs 复用（判断「哪些文件进不了 dist、不必入库」），
// 所以导出 —— 单一来源，避免闸门里再抄一份而漂移。
export const SKIP_PUBLIC_FILES = new Set(['whale-pack/skins-pack.whaleassets', 'whale-pack/manifest.json'])

// public/shared/ 是「共享素材」的单张下载源（scripts/export-shared-assets.mjs 导出，
// 角色 36 张约 40.6MB + 音效 45 段约 2.7MB），**整个目录都不进插件包**：
// 它入库的唯一目的是让用户从 raw / jsDelivr 按 URL 单张取；
// 若随插件包分发，插件体积白涨 43MB，等于把「按需下载」这件事作废。
// 目录项按**相对 public/ 的完整路径前缀**匹配（与 check-public-tracked.mjs 同构），
// 加嵌套路径如 'whale-pack/shared' 时两边自动一致；别再写回「只看顶层名字」的特例。
export const SKIP_PUBLIC_DIRS = new Set(['shared'])

// resources/ 是仓库里的素材源目录，**大部分不该进插件包**：
//   - manifest.json 是打包核对用的中间产物；
//   - thumbs/（36 张缩略图，约 404KB）**必须进包** —— 设置页「共享角色」网格用相对路径
//     './resources/thumbs/<id>.webp' 显示缩略图，让用户下载前就能看见长什么样。
//   - skins-src/ 是发布者本机保留的素材源（build-skin-pack.py 的输入，.gitignore 有意排除），
//     只用来生成内置形象包，运行时用不到。曾因这里没排除而被原样拷进 dist/ 打进发行包
//     （与上游 lib/index.js.bak-devpaths 同一个翻车路径）。
export const SKIP_RESOURCES_FILES = new Set(['manifest.json'])
export const SKIP_RESOURCES_DIRS = new Set(['skins-src'])

// 把仓库根的 resources/ 拷进 dist/resources/，按上面清单排除大件
function copyResourcesExceptSkip(outDir) {
  return {
    name: 'whale-copy-resources-except-pack',
    apply: 'build',
    async writeBundle() {
      const fs = await import('node:fs')
      const path = await import('node:path')
      const src = path.resolve(process.cwd(), 'resources')
      if (!fs.existsSync(src)) return
      const walk = (dir, rel) => {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          const childRel = rel ? rel + '/' + ent.name : ent.name
          if (SKIP_RESOURCES_FILES.has(childRel)) continue
          if (SKIP_RESOURCES_DIRS.has(childRel)) continue
          const from = path.join(dir, ent.name)
          const to = path.join(outDir, 'resources', childRel)
          if (ent.isDirectory()) {
            fs.mkdirSync(to, { recursive: true })
            walk(from, childRel)
          } else {
            fs.mkdirSync(path.dirname(to), { recursive: true })
            fs.copyFileSync(from, to)
          }
        }
      }
      walk(src, '')
    },
  }
}

// 把 publicDir 的内容按原样拷进 dist，但跳过上面列出的大件
function copyPublicExceptSkip(outDir) {
  return {
    name: 'whale-copy-public-except-pack',
    apply: 'build',
    async writeBundle() {
      const fs = await import('node:fs')
      const path = await import('node:path')
      const src = path.resolve(process.cwd(), 'public')
      const walk = (dir, rel) => {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          const childRel = rel ? rel + '/' + ent.name : ent.name
          if (SKIP_PUBLIC_FILES.has(childRel)) continue
          if (SKIP_PUBLIC_DIRS.has(childRel)) continue
          const from = path.join(dir, ent.name)
          const to = path.join(outDir, childRel)
          if (ent.isDirectory()) {
            fs.mkdirSync(to, { recursive: true })
            walk(from, childRel)
          } else {
            fs.mkdirSync(path.dirname(to), { recursive: true })
            fs.copyFileSync(from, to)
          }
        }
      }
      walk(src, '')
    },
  }
}

// 两份悬浮窗共享的纯逻辑源码，构建期用 esbuild 打成 IIFE（悬浮窗页面是 file:// 下的普通
// script，不能用 ES module）：
//   · src/bubble/bubble-render.js → dist/bubble-render.js（全局 BubbleRender）
//   · public/preload/lib/offwork.js → dist/offwork-core.js（全局 OffworkCore）
//     —— 时间算法与宿主共用同一份源码（宿主 require 同一文件做配置归一）。
// floating.html 在两份正常页面脚本之前加载它们。
// esbuild 取 Vite 的传递依赖（node_modules 顶层提升副本），不单独进 package.json。
// 不压缩：与 dist 里其他原样文件一致，标识符不混淆便于排障（注释会被 esbuild 剥掉，源文件保留）。
// 放 closeBundle 而非 writeBundle：watch 模式下每次重建都会触发，产物始终跟源文件同步。
function buildSharedIife(outDir) {
  return {
    name: 'whale-build-shared-iife',
    apply: 'build',
    async closeBundle() {
      const esbuild = await import('esbuild')
      const path = await import('node:path')
      await Promise.all([
        esbuild.build({
          entryPoints: [path.resolve(process.cwd(), 'src/bubble/bubble-render.js')],
          outfile: path.resolve(process.cwd(), outDir, 'bubble-render.js'),
          bundle: true,
          format: 'iife',
          globalName: 'BubbleRender',
          minify: false,
          logLevel: 'silent',
        }),
        esbuild.build({
          entryPoints: [path.resolve(process.cwd(), 'public/preload/lib/offwork.js')],
          outfile: path.resolve(process.cwd(), outDir, 'offwork-core.js'),
          bundle: true,
          format: 'iife',
          globalName: 'OffworkCore',
          minify: false,
          logLevel: 'silent',
        }),
      ])
    },
  }
}

// https://vitejs.dev/config/
export default defineConfig({
  // publicDir 关掉：uTools 插件要的是 public/ 下的原样文件（preload/、floating.html…），
  // 交给上面那个插件拷贝，才能按需排除 whale-pack/。
  publicDir: false,
  plugins: [
    vue(),
    copyPublicExceptSkip('dist'),
    copyResourcesExceptSkip('dist'),
    buildSharedIife('dist'),
  ],
  base: './',
  build: {
    // 阈值上调的理由：这是 uTools 插件，产物从本地 file:// 直接加载，不存在「网络传输 500KB」
    // 这件事；主包已把 vue 运行时拆成独立 vendor（见下），剩下的是设置页自身的业务代码，
    // 且 Tab 级视图（AssetsView / AccelView / BubbleView …）早已 defineAsyncComponent 按需加载。
    // 保留这条告警的意义在于「再涨就要重新评估分包」，故只上调到 600KB 而不是关掉。
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        // vue 运行时单独成 chunk：主包只留业务代码（首屏少解析一块框架代码），
        // 且框架版本不变时该 chunk 内容稳定。用函数按 node_modules 判定，
        // 避免手写包名清单漏掉 @vue/* 这些传递依赖。
        manualChunks(id) {
          if (id.includes('node_modules')) return 'vendor'
        },
      },
    },
  },
})
