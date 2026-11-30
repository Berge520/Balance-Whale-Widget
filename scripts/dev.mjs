import fs from 'node:fs'
import path from 'node:path'
import { fork } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build, createServer } from 'vite'
import viteConfig, {
  SKIP_PUBLIC_DIRS,
  SKIP_PUBLIC_FILES,
  SKIP_RESOURCES_DIRS,
  SKIP_RESOURCES_FILES,
  buildSharedIifeFiles,
  syncPublicAssets,
  syncResourceAssets,
  syncResourceThumbs,
} from '../vite.config.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST_DIR = path.join(ROOT, 'dist')
const PUBLIC_ROOT = path.join(ROOT, 'public')
const PLUGIN_SOURCE = path.join(PUBLIC_ROOT, 'plugin.json')
const RESOURCES_ROOT = path.join(ROOT, 'resources')
const BUBBLE_SOURCE = path.join(ROOT, 'src', 'bubble', 'bubble-render.js')
const BUBBLE_DIR = path.dirname(BUBBLE_SOURCE)
const BUBBLE_PARENT = path.dirname(BUBBLE_DIR)
const OFFWORK_SOURCE = path.join(PUBLIC_ROOT, 'preload', 'lib', 'offwork.js')
const OFFWORK_DIR = path.dirname(OFFWORK_SOURCE)
const DEV_REPLACED_PLUGINS = new Set([
  'whale-copy-public-except-pack',
  'whale-copy-resources-except-pack',
  'whale-build-shared-iife',
])
// 构建监听进程的启动参数：同一份文件既当编排器（父进程）又当构建 worker（子进程）。
const WORKER_ARG = '--build-worker'

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function normalizeRelativePath(relativePath) {
  return String(relativePath || '').replace(/\\/g, '/')
}

function isWithin(file, directory) {
  const relative = path.relative(directory, file)
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative)
}

function isSkipped(relativePath, skipFiles, skipDirs) {
  if (skipFiles.has(relativePath)) return true
  for (const dir of skipDirs) {
    if (relativePath === dir || relativePath.startsWith(dir + '/')) return true
  }
  return false
}

function removeDistPath(relativePath) {
  const destination = path.resolve(DIST_DIR, relativePath)
  const relative = path.relative(DIST_DIR, destination)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return
  fs.rmSync(destination, { recursive: true, force: true })
}

function removePublicResourcePath(relativePath) {
  const normalized = normalizeRelativePath(relativePath)
  if (normalized !== 'thumbs' && !normalized.startsWith('thumbs/')) return
  const destination = path.resolve(PUBLIC_ROOT, 'resources', normalized)
  const relative = path.relative(PUBLIC_ROOT, destination)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return
  fs.rmSync(destination, { recursive: true, force: true })
}

function watchDevAssets({ isClosing, acquireWriter }) {
  let queue = Promise.resolve()
  const watchers = []
  let closed = false

  const enqueue = (task) => {
    if (isClosing() || closed) return
    queue = queue.then(async () => {
      const release = await acquireWriter()
      if (!release) return
      try {
        await task()
      } finally {
        release()
      }
    }).catch((err) => {
      console.error('[whale][dev] 静态资源同步失败', err)
    })
  }

  const handle = (event, file) => {
    if (!file || !['add', 'change', 'unlink', 'unlinkDir', 'rename'].includes(event)) return
    const absolute = path.resolve(file)
    const exists = () => fs.existsSync(absolute)

    if (absolute === PLUGIN_SOURCE) {
      enqueue(() => {
        if (exists()) syncPublicAssets(DIST_DIR, ROOT)
        else removeDistPath('plugin.json')
      })
      return
    }

    if (absolute === OFFWORK_SOURCE) {
      enqueue(async () => {
        if (!exists()) {
          removeDistPath('preload/lib/offwork.js')
          removeDistPath('offwork-core.js')
          fs.rmSync(path.join(PUBLIC_ROOT, 'offwork-core.js'), { force: true })
          return
        }
        syncPublicAssets(DIST_DIR, ROOT)
        await Promise.all([
          buildSharedIifeFiles(DIST_DIR, ROOT),
          buildSharedIifeFiles(PUBLIC_ROOT, ROOT),
        ])
      })
      return
    }

    if (absolute === BUBBLE_SOURCE || absolute === BUBBLE_DIR || isWithin(absolute, BUBBLE_DIR)) {
      enqueue(async () => {
        if (!fs.existsSync(BUBBLE_SOURCE)) {
          removeDistPath('bubble-render.js')
          fs.rmSync(path.join(PUBLIC_ROOT, 'bubble-render.js'), { force: true })
        } else {
          await Promise.all([
            buildSharedIifeFiles(DIST_DIR, ROOT),
            buildSharedIifeFiles(PUBLIC_ROOT, ROOT),
          ])
        }
      })
      return
    }

    if (isWithin(absolute, PUBLIC_ROOT)) {
      const relative = normalizeRelativePath(path.relative(PUBLIC_ROOT, absolute))
      if (!relative || isSkipped(relative, SKIP_PUBLIC_FILES, SKIP_PUBLIC_DIRS)) return
      enqueue(async () => {
        if (!exists()) removeDistPath(relative)
        else syncPublicAssets(DIST_DIR, ROOT)
        // 共享 IIFE 的源都在 preload/lib/ 下（offwork.js / chat-url.js），任一改动都要重建
        // 全部产物（buildSharedIifeFiles 一次生成 offwork-core / chat-url-core / bubble-render）。
        const touchesSharedIife = absolute === OFFWORK_DIR
          || isWithin(absolute, OFFWORK_DIR)
          || isWithin(OFFWORK_DIR, absolute)
        if (!fs.existsSync(OFFWORK_SOURCE)) {
          removeDistPath('offwork-core.js')
          fs.rmSync(path.join(PUBLIC_ROOT, 'offwork-core.js'), { force: true })
        } else if (touchesSharedIife && !['unlink', 'unlinkDir'].includes(event)) {
          await Promise.all([
            buildSharedIifeFiles(DIST_DIR, ROOT),
            buildSharedIifeFiles(PUBLIC_ROOT, ROOT),
          ])
        }
      })
      return
    }

    if (isWithin(absolute, RESOURCES_ROOT)) {
      const relative = normalizeRelativePath(path.relative(RESOURCES_ROOT, absolute))
      if (!relative || isSkipped(relative, SKIP_RESOURCES_FILES, SKIP_RESOURCES_DIRS)) return
      enqueue(() => {
        if (!exists()) {
          removeDistPath(path.join('resources', relative))
          removePublicResourcePath(relative)
        } else {
          syncResourceAssets(DIST_DIR, ROOT)
          syncResourceThumbs(PUBLIC_ROOT, ROOT)
        }
      })
    }
  }

  const watchDir = (dir, recursive) => {
    try {
      const watcher = fs.watch(dir, { recursive }, (event, filename) => {
        if (closed || filename == null) return
        handle(event, path.resolve(dir, String(filename)))
      })
      watcher.on('error', (err) => {
        if (!closed) console.error('[whale][dev] 文件监听失败', { dir, error: err && err.message })
      })
      watchers.push(watcher)
    } catch (err) {
      console.error('[whale][dev] 创建文件监听失败', { dir, error: err && err.message })
    }
  }

  watchDir(PUBLIC_ROOT, true)
  watchDir(RESOURCES_ROOT, true)
  watchDir(BUBBLE_PARENT, false)
  watchDir(BUBBLE_DIR, false)

  return {
    drain() {
      return queue
    },
    close() {
      if (closed) return
      closed = true
      for (const watcher of watchers) {
        try { watcher.close() } catch {}
      }
    },
  }
}

export function createWriterGate(isClosing) {
  let tail = Promise.resolve()
  return () => {
    const previous = tail
    let release
    tail = new Promise((resolve) => { release = resolve })
    return previous.then(() => {
      if (isClosing()) {
        release()
        return null
      }
      return release
    })
  }
}

export async function runBuildWorker() {
  let watcher = null
  let watcherPromise = null
  let assetWatcher = null
  let firstSettled = false
  let settleFirst = null
  let closing = false
  let closePromise = null
  let buildActive = false
  let buildIdle = Promise.resolve()
  let releaseBuild = null
  let releaseWriter = null
  let buildOwnsLock = false

  const firstBuild = new Promise((resolve) => { settleFirst = resolve })
  const settleFirstBuild = (error) => {
    if (firstSettled) return
    firstSettled = true
    settleFirst(error || null)
  }

  const acquireWriter = createWriterGate(() => closing)

  const beginBuild = async () => {
    const release = await acquireWriter()
    if (!release) return false
    buildActive = true
    buildOwnsLock = true
    releaseWriter = release
    buildIdle = new Promise((resolve) => { releaseBuild = resolve })
    return true
  }
  const endBuild = () => {
    if (!buildActive) return
    buildActive = false
    buildOwnsLock = false
    if (releaseWriter) releaseWriter()
    releaseWriter = null
    if (releaseBuild) releaseBuild()
    releaseBuild = null
  }

  const devPlugin = {
    name: 'whale-dev-build',
    apply: 'build',
    async buildStart() {
      if (!await beginBuild()) throw new Error('开发构建已取消')
    },
    buildEnd(error) {
      if (error) {
        endBuild()
        settleFirstBuild(error)
      }
    },
    async writeBundle() {
      let error = null
      try {
        if (buildOwnsLock) {
          syncPublicAssets(DIST_DIR, ROOT)
          syncResourceAssets(DIST_DIR, ROOT)
          syncResourceThumbs(PUBLIC_ROOT, ROOT)
          await Promise.all([
            buildSharedIifeFiles(DIST_DIR, ROOT),
            buildSharedIifeFiles(PUBLIC_ROOT, ROOT),
          ])
        }
      } catch (err) {
        error = err
      } finally {
        endBuild()
        settleFirstBuild(error)
      }
      if (error) throw error
    },
  }

  const close = () => {
    if (closePromise) return closePromise
    closing = true
    closePromise = (async () => {
      if (assetWatcher) assetWatcher.close()
      if (watcherPromise) {
        try { watcher = await watcherPromise } catch {}
      }
      try {
        if (assetWatcher) await assetWatcher.drain()
        await buildIdle
        if (watcher) await watcher.close()
      } finally {
        process.removeListener('SIGINT', onSignal)
        process.removeListener('SIGTERM', onSignal)
        process.removeListener('disconnect', onSignal)
      }
    })()
    return closePromise
  }

  const onSignal = () => {
    close().then(
      () => process.exit(0),
      () => process.exit(1),
    )
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)
  // 父进程被杀时 IPC 通道会断开，子进程不能留成孤儿。
  process.once('disconnect', onSignal)

  watcherPromise = build({
    ...viteConfig,
    root: ROOT,
    configFile: false,
    plugins: [
      ...viteConfig.plugins.filter((plugin) => !DEV_REPLACED_PLUGINS.has(plugin.name)),
      devPlugin,
    ],
    logLevel: 'warn',
    build: { ...viteConfig.build, watch: {}, emptyOutDir: false },
  })
  watcher = await watcherPromise
  watcher.on('event', (event) => {
    if (event.code === 'START') {
      console.log('[whale][dev] 开始构建')
    } else if (event.code === 'END') {
      endBuild()
      settleFirstBuild()
      console.log('[whale][dev] 构建完成')
    } else if (event.code === 'ERROR') {
      endBuild()
      settleFirstBuild(event.error)
      console.error('[whale][dev] 构建失败', event.error)
    }
  })
  const firstError = await firstBuild
  if (firstError) {
    await close()
    throw firstError
  }
  assetWatcher = watchDevAssets({ isClosing: () => closing, acquireWriter })
  if (typeof process.send === 'function') {
    try { process.send({ type: 'ready' }) } catch {}
  }
  return { close }
}

export async function startDev() {
  const configFile = path.join(ROOT, 'vite.config.js')
  const server = await createServer({
    root: ROOT,
    configFile,
    publicDir: PUBLIC_ROOT,
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      cors: true,
    },
  })
  let child = null
  let listenPromise = null
  let closing = false
  let stopRequested = false
  let closePromise = null
  let readySettled = false
  let settleReady = null

  const ready = new Promise((resolve, reject) => {
    settleReady = (error) => {
      if (readySettled) return
      readySettled = true
      if (error) reject(error)
      else resolve()
    }
  })

  const close = () => {
    if (closePromise) return closePromise
    closing = true
    closePromise = (async () => {
      if (listenPromise) {
        try { await listenPromise } catch {}
      }
      if (child && child.exitCode === null && child.signalCode === null) {
        const exited = new Promise((resolve) => child.once('exit', resolve))
        try { child.kill('SIGTERM') } catch {}
        await Promise.race([exited, delay(3000)])
        if (child.exitCode === null && child.signalCode === null) {
          try { child.kill('SIGKILL') } catch {}
          await exited
        }
      }
      try {
        await server.close()
      } finally {
        process.removeListener('SIGINT', onSigint)
        process.removeListener('SIGTERM', onSigterm)
      }
    })()
    return closePromise
  }

  const stop = (code) => {
    stopRequested = true
    close().then(
      () => process.exit(code),
      (err) => {
        console.error('[whale][dev] 退出失败', err)
        process.exit(1)
      },
    )
  }
  const onSigint = () => stop(0)
  const onSigterm = () => stop(0)
  process.once('SIGINT', onSigint)
  process.once('SIGTERM', onSigterm)

  try {
    listenPromise = server.listen()
    await listenPromise
    if (closing) throw new Error('启动已取消')
    fs.rmSync(DIST_DIR, { recursive: true, force: true })
    fs.rmSync(path.join(PUBLIC_ROOT, 'resources', 'thumbs'), { recursive: true, force: true })

    // 构建必须跑在独立进程里：@vitejs/plugin-vue 的 descriptor / resolved-script 缓存是
    // **模块级**的，同一 Node 进程里的 serve 实例与 build 实例会共用它们；而两者对
    // <script setup lang="ts"> 的编译路径不同（canInlineMain 只在带 devServer 时为真），
    // 后编译的一方会拿到另一方缓存的、互不兼容的产物 —— 随机报
    // 「Multiple exports with the same name "default"」或「"default" is not exported by
    // xxx.vue?vue&type=script」。换插件实例无效（缓存挂在模块上），只能靠进程隔离。
    child = fork(fileURLToPath(import.meta.url), [WORKER_ARG], {
      cwd: ROOT,
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    })
    child.on('message', (message) => {
      if (!message || typeof message !== 'object') return
      if (message.type === 'ready') settleReady()
      else if (message.type === 'error') settleReady(new Error(message.message || '开发构建失败'))
    })
    child.on('exit', (code, signal) => {
      const detail = `code=${code} signal=${signal}`
      if (!readySettled) {
        settleReady(new Error(`开发构建进程退出（${detail}）`))
        return
      }
      if (closing) return
      console.error(`[whale][dev] 开发构建进程意外退出（${detail}），停止开发服务`)
      stop(1)
    })

    await ready
    if (closing) throw new Error('启动已取消')
    // 打标准 Vite 地址块（➜ Local: ...）：编程 API 不像 CLI 那样自动打，需手动调。
    server.printUrls()
    // CLI 的 h / q / r / u / c 快捷键由 Vite CLI 自己绑定，编程 API 不会自动接。
    // 这里接回来；q 必须走本项目自己的 stop(0)，否则只关 dev server、留下构建子进程。
    server.bindCLIShortcuts({
      print: true,
      customShortcuts: [
        { key: 'q', description: '退出开发服务', action: () => stop(0) },
      ],
    })
    // README「方式二：本地开发」让用户等这一行：此时首次构建已完成、dev server 已监听。
    console.log('[whale][dev] ready')
    console.log(`[whale][dev] uTools 选择清单: ${PLUGIN_SOURCE}（安装后点击“打开”，切换入口需重启插件）`)
    // 官方「运行与调试」文档的两条开发建议：前者解决 preload 改动不生效（再进仍是旧实例），
    // 后者是主界面开 DevTools 的官方入口（主界面没有 reload / DevTools API）。
    console.log('[whale][dev] 调试提示: 应用开发界面右上角设置里开启「退出到后台立即结束运行」，preload 改动重进即生效')
    console.log('[whale][dev] 调试提示: 插件内点右上角 Logo → 开发者工具，或按 Ctrl+Shift+I')
  } catch (err) {
    await close()
    if (!stopRequested) throw err
  }

  return { server, close }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes(WORKER_ARG)) {
    runBuildWorker().catch((err) => {
      console.error('[whale][dev] 开发构建失败', err)
      const message = err && err.message ? err.message : String(err)
      if (typeof process.send === 'function') {
        try {
          process.send({ type: 'error', message }, () => process.exit(1))
          return
        } catch {}
      }
      process.exit(1)
    })
  } else {
    startDev().catch((err) => {
      console.error('[whale][dev] 启动失败', err)
      process.exitCode = 1
    })
  }
}
