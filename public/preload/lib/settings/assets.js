/*
 * settings 域模块：素材与形象（设置页「外观与形象」/「资源」两张卡的宿主一半）。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4 · P1 宿主切面），方法体一字未改。
 * 依赖只向上（素材叶子 + widget 推送），**不得 require settings** —— 否则成环。
 *
 * 为什么这九个族合成一个域，而不是按「音效 / 形象 / 气泡」再拆：
 *   它们是同一条「导入 → 落 userData → 推给挂件」的链路，共用 `dataDirs()` 这份目录视图、
 *   共用同一次 `whale:skin` + `whale:shared-skins` 双推（形象数据与随机图池必须同时刷新），
 *   连素材包 `assetsApply` 也是一次写三类。按叶子模块拆会把「推哪几条通道」这件事拆散到
 *   若干文件，改一条推送就得跨三个文件核对，反而更容易漏推。
 *
 * 推送纪律（改这里时必须守住）：
 *   · 形象变动 → `whale:skin`（形象本体）；删官方图 / 装新图 → 再加 `whale:shared-skins`
 *     （随机图池），两条缺一，挂件就会出现「删了还能抽到」或「装了抽不到」。
 *   · 音效变动 → `whale:sounds`（挂件那份播放列表是按 roles 现拼的，不推就还是老列表）。
 *   · 气泡图变动 → `whale:bubbles`。
 *   · 背景视频 / 媒体库只服务设置页自身渲染（返回 data URL），**不推给挂件**。
 */
const assets = require('../assets')
const sounds = require('../sounds')
const skins = require('../skins')
const skinPacks = require('../skin-packs')
const assetsPacks = require('../assets-packs')
const bgVideo = require('../bg-video')
const media = require('../media')
const dlp = require('../download-progress')
const { downloadHosts } = require('../download-hosts')
const bubbles = require('../bubbles')
const { sendToWidget, pushConfig } = require('../widget')
const { readConfig, patchConfig } = require('../store')
const { logErr } = require('../log')

// 片头「本进程已播过」的进程内标记：消费式语义，只活在这一个进程里（重启插件即复位）。
// 与素材一样是「设置页一次性渲染状态」，放在本域内以免装配层再挂一个零碎变量
let bootIntroPlayed = false

module.exports = {
  // —— 自定义音效 ——
  // 自定义音效元信息（每槽位一个数组），供设置页展示已导入的段落；
  // shared 槽位的段名同时是按压气泡「气泡音效」下拉的选项来源
  getSounds() {
    return sounds.readMeta()
  },
  // 音效本体（base64 data URL），供设置页试听（元信息只有文件名，播不了）
  getSoundData() {
    return sounds.getSoundData()
  },
  // 导入（复制进 userData/whale-sounds）后推新音频数据给挂件
  importSound(role) {
    const r = sounds.importSound(role)
    if (r && r.ok) sendToWidget('whale:sounds', sounds.getSoundData())
    return r
  },
  // 选音频但先不落盘：设置页拿到 data URL 后弹波形裁剪，确认了才走 importSoundFromData
  pickSoundFile() {
    return sounds.pickSoundFile()
  },
  // 写入裁剪后的 WAV（前端已转成 16-bit PCM）并推给挂件
  importSoundFromData(role, name, dataUrl) {
    const r = sounds.importSoundFromData(role, name, dataUrl)
    if (r && r.ok) sendToWidget('whale:sounds', sounds.getSoundData())
    return r
  },
  // 删一段（给 file）或清空整个槽位（不给 file，设置页的批量清除走这条）。
  removeSound(role, file) {
    const r = sounds.removeSound(role, file)
    if (r && r.ok) {
      sendToWidget('whale:sounds', sounds.getSoundData())
    }
    return r
  },
  // —— 自定义挂件形象（画廊） ——
  // 画廊列表：每项的元信息 + 缩略图 data URL（current = 挂件当前用的那张的 id）
  listSkins() {
    return skins.listSkins()
  },
  // 补写某张形象的缩略图（设置页懒补）：共享角色在 v1.9.x 早先版本下载时没落缩略图，
  // 升级后 listSkins 只能回落读原图，很快耗尽回落预算 → 画廊一片「无预览」。
  // 设置页打开画廊时发现哪张缺，就把打包好的 resources/thumbs/<id>.webp 读成 data URL 送来补一次。
  setSkinThumb(id, thumb) {
    return skins.setThumb(id, thumb)
  },
  // 当前形象元信息（画廊为空时返回 null），供设置页展示当前文件名
  getSkin() {
    return skins.readMeta()
  },
  // 当前形象本体（base64 data URL，挂件 img.src 直接用）；空串表示无自定义形象
  getSkinData() {
    return skins.getSkinData()
  },
  // 导入/删除/切换后推新形象数据给挂件（空串表示无自定义形象，页面回退内置形象）
  importSkin() {
    const r = skins.importSkin()
    if (r && r.ok) sendToWidget('whale:skin', skins.getSkinData())
    return r
  },
  // 选图片但先不落盘：设置页拿到 data URL 后弹裁剪框，确认了才走 importSkinFromData
  pickImageFile() {
    return skins.pickImageFile()
  },
  // 已选好的文件直接复制（不裁剪）：动图走这条路径保留动画。thumb 是设置页 canvas 生成的缩略图
  importSkinFromPath(filePath, name, thumb) {
    const r = skins.importSkinFromPath(filePath, name, thumb)
    if (r && r.ok) sendToWidget('whale:skin', skins.getSkinData())
    return r
  },
  // 写入裁剪后的 PNG（保留透明通道）并推给挂件
  importSkinFromData(name, dataUrl, thumb) {
    const r = skins.importSkinFromData(name, dataUrl, thumb)
    if (r && r.ok) sendToWidget('whale:skin', skins.getSkinData())
    return r
  },
  // 换用画廊里的某一张
  setSkinCurrent(id) {
    const r = skins.setCurrent(id)
    if (r && r.ok) sendToWidget('whale:skin', skins.getSkinData())
    return r
  },
  // 移动画廊里某张的位置：to = 'top'（置顶）/ 'up' / 'down'（上下挪一格）/ 'to' + index（拖拽落到指定位置）
  moveSkin(id, to, index) {
    return skins.moveSkin(id, to, index)
  },
  // 批量搬动：把 ids 整体搬到 index 落点（设置页选中一批后「置顶」/ 拖拽），一趟写盘
  moveSkins(ids, index) {
    return skins.moveSkins(ids, index)
  },
  // 批量改「参与随机」：map = { id: boolean }，宿主只读改写盘一次
  setSkinRandomBatch(map) {
    return skins.setRandomBatch(map)
  },
  removeSkin(id) {
    const r = skins.removeSkin(id)
    if (r && r.ok) {
      sendToWidget('whale:skin', skins.getSkinData())
      // 删掉的若是官方图（共享角色/内置），随机图池要同步缩水
      sendToWidget('whale:shared-skins', skins.getSharedManifest())
    }
    return r
  },
  // 批量删除：设置页选中一批后点「删除」，一趟读改写盘删完
  removeSkins(ids) {
    const r = skins.removeSkins(ids)
    if (r && r.ok && r.removed) {
      sendToWidget('whale:skin', skins.getSkinData())
      sendToWidget('whale:shared-skins', skins.getSharedManifest())
    }
    return r
  },
  // —— 可选下载的内置形象（v1.7.x 起随包只留默认那张，其余挂 Release 按需下）——
  // 可下载清单 + 已装状态：设置页形象区据此渲染灰底 / 角标 / 已装
  listSkinPacks() {
    return skinPacks.listSkinPacks()
  },
  // 下载并安装整包：成功后把新形象（若是当前使用的那张）推给挂件。
  // 传入用户自填的加速前缀（空 = 只用内置候选链），宿主不在这里读配置 —— 设置页已持有 cfg
  async downloadSkinPacks(prefix) {
    const r = await skinPacks.downloadSkinPacks({ prefix: prefix })
    if (r && r.ok) {
      sendToWidget('whale:skin', skins.getSkinData())
      // 内置包里的形象带 builtin 标记，会进 randimg 的「共享角色图池」；重推一次图池，
      // 下载完立刻能抽到，不必等挂件下次启动（与 downloadSharedSkin 同口径）
      sendToWidget('whale:shared-skins', skins.getSharedManifest())
    }
    return r
  },
  // 下载并安装单张随包内置形象（设置页点「随包内置」里那张缩略图）。与 downloadSharedSkin 同语义：
  // 只下这一张、走单张 raw 直链，装完把形象数据与随机图池推给挂件。
  // thumb 由设置页从打包资源 whale-pack/thumbs/<id>.webp 读成 data URL 传来（宿主定位不到插件目录）。
  async downloadSkinPackItem(id, prefix, thumb) {
    const r = await skinPacks.downloadSkinPackItem(id, { prefix: prefix, thumb: thumb })
    if (r && r.ok && !r.skipped) {
      sendToWidget('whale:skin', skins.getSkinData())
      sendToWidget('whale:shared-skins', skins.getSharedManifest())
    }
    return r
  },
  // —— 共享素材（角色图 36 张 + 音效库 45 个，上游 QQ 群素材，v1.9.0 起改为按需单张下载）——
  // 可下载清单 + 已装状态。缩略图是设置页内嵌静态资源（resources/thumbs），宿主不搬运
  listSharedSkins() {
    return assetsPacks.listSharedSkins()
  },
  listSharedSounds() {
    return assetsPacks.listSharedSounds()
  },
  // 下载并安装单张共享角色（与内置形象同链路落盘，装完把形象数据推给挂件）。
  // thumb 由设置页从打包资源 resources/thumbs/<id>.webp 读成 data URL 传来 ——
  // 宿主定位不到插件目录（只有渲染进程知道相对路径），故缩略图必须由调用方给。
  async downloadSharedSkin(id, prefix, thumb) {
    const r = await assetsPacks.downloadSharedSkin(id, { prefix: prefix, thumb: thumb })
    if (r && r.ok && !r.skipped) {
      sendToWidget('whale:skin', skins.getSkinData())
      // 新装的共享角色进「随机图池」：randimg 段要立刻能抽到它，重推一次图池
      sendToWidget('whale:shared-skins', skins.getSharedManifest())
    }
    return r
  },
  // 下载并安装单个共享音效到 shared 槽位。下载只是入库，默认不参加任何槽位的播放，
  // 无需推给挂件（用户勾选了它参加哪些槽位时才走 setSharedRoles 推）
  async downloadSharedSound(id, prefix) {
    return assetsPacks.downloadSharedSound(id, { prefix: prefix })
  },
  // —— 素材包下载进度（三张资源卡片共用一条只读快照）——
  // ⚠️ 与 dshProgress 同款：必须零副作用、纯读内存。设置页下载期间 1Hz 轮询，
  //    任何「顺手查一下磁盘 / 探一下端口」的实现都会被放大成每秒一次白工。
  //    返回 null = 从未下载过。下载结束后快照仍保留（含终态），由设置页按时间窗口忽略，
  //    这样「下完了」的最终结果（命中源、落地体积）还能被看到一瞬。
  downloadProgress() {
    return dlp.snapshot()
  },
  // 取消当前进行中的下载（三条链路共用一份进度 / 一把 running 锁，所以不需要带 pack 参数）。
  // abort 打断网络请求；各下载模块还会在候选链换源前、逐张写盘前查 isCancelled 立即收手。
  // 没有进行中的下载时返回 ok:false —— 设置页据此不显示按钮，也避免误报「已取消」。
  cancelDownload() {
    return dlp.cancel()
  },
  // 下载会访问的第三方域名（设置页「使用自定义下载源」旁展示，见 lib/download-hosts.js）。
  // 从 constants 的候选链现推，不手写副本 —— 改链时文案自动跟着变。
  downloadHosts() {
    return downloadHosts()
  },
  // 设置共享库某段「参加哪些槽位的播放」（取代旧的「选用到某槽位」）。
  // 改完必须重推音效：挂件那份播放列表是按 roles 现拼的，不推就还是老列表
  setSharedRoles(file, roles) {
    const r = sounds.setSharedRoles(file, roles)
    if (r && r.ok) sendToWidget('whale:sounds', sounds.getSoundData())
    return r
  },
  // 试听共享库里的一段（shared 槽位不在 getSoundData 里，得按落盘文件名单独取一段 data URL）
  readSharedSoundData(file) {
    return assetsPacks.readSharedSoundData(file)
  },
  // 从共享库里删一段（池里那段本身就是播放载体，删掉即各槽位自动少一段，无副本要清）。
  // 删成功必须重推音效 —— 挂件内存里还留着被删掉的 data URL，不推会继续播一段用户
  // 已删除的音频（曾踩：删了还在响，要等下次改配置才纠正）
  removeSharedSound(file) {
    const r = assetsPacks.removeSharedSound(file)
    if (r && r.ok) sendToWidget('whale:sounds', sounds.getSoundData())
    return r
  },
  // —— 数据目录：设置页「资源」页展示落盘位置并提供「打开」按钮 ——
  // 形象 / 音效 / 气泡各一个目录（导入的素材都复制进这里，不引用源文件）。
  // 返回的是绝对路径，设置页只展示 + 交给 openDir 打开，不自己拼路径 —— 宿主才知道 userData 在哪
  dataDirs() {
    return {
      skins: skins.dir(),
      sounds: sounds.dir(),
      bubbles: bubbles.dir(),
      media: media.dir(),
    }
  },
  // —— 「未至之境」视频壁纸（CC BY-NC-SA 4.0，用户主动下载，不随包） ——
  // 状态：是否已下载、体积与署名信息；只读磁盘 stat，参数极小，供外观页直接调用
  bgVideoStatus() {
    return bgVideo.status()
  },
  // 按需下载：走 jsDelivr / ghfast / raw 候选链，sha256 + 体积校验后落 userData/whale-bg。
  // 进度写入共享下载快照（pack='bg-video'），设置页轮询 downloadProgress 即可
  async bgVideoDownload() {
    return bgVideo.download()
  },
  // 设置页背景层用：返回 data URL（渲染进程再转 blob），不推给挂件
  bgVideoData() {
    return bgVideo.readData()
  },
  bgVideoRemove() {
    const r = bgVideo.remove()
    // 删的正是在用的内置视频壁纸时，配置要退回安全默认值：否则 bgMode 仍停在 'video'，
    // 设置页再读盘会直接报「读取失败」，界面与文案（背景回退深海底色）也对不上
    if (r && r.ok) {
      try {
        if (readConfig().bgMode === 'video') {
          patchConfig({ bgMode: 'off' })
          pushConfig()
        }
      } catch (err) { logErr('[whale][bg-video] 回退背景模式失败', err && err.message) }
    }
    return r
  },
  // —— 设置页启动片头：每次插件进程启动后只自动播一次 ——
  // 消费式：第一次调用返回 true 并置位，之后都返回 false。设置页「预览片头」不走这里，
  // 所以被消费掉也不影响用户主动重看。只服务设置页，挂件 preload 不引用。
  bootIntroConsume() {
    if (bootIntroPlayed) return false
    bootIntroPlayed = true
    return true
  },
  // 本次插件进程是否已经自动播过片头（设置页用来提示「想重看请预览」）
  bootIntroHasPlayed() {
    return bootIntroPlayed
  },
  // —— 背景 / 片头媒体库（用户导入的图片 / 视频，落 userData/whale-media） ——
  mediaList() {
    return media.list()
  },
  // 弹选择框：图片带 dataUrl 供设置页生成缩略图；视频只回票号，不搬字节
  mediaPick(kind) {
    return media.pick(kind)
  },
  mediaImport(opts) {
    return media.importFile(opts)
  },
  mediaRemove(id) {
    const r = media.remove(id)
    // 删除的是当前背景/片头时，media.js 已把配置退回安全默认值，这里统一广播
    if (r && r.ok && r.configChanged) pushConfig()
    return r
  },
  mediaData(id) {
    return media.data(id)
  },
  mediaClearAll() {
    const r = media.clearAll()
    if (r && r.ok && r.configChanged) pushConfig()
    return r
  },
  // —— 自定义气泡图片（点鲸鱼时随机显示一张，无「当前用哪张」概念） ——
  // 列表：元信息 + 缩略图 data URL，供设置页网格展示
  listBubbles() {
    return bubbles.listBubbles()
  },
  // 选图片但先不落盘：设置页拿到 data URL 后生成缩略图，确认了才走 importBubbleFromData
  pickBubbleFile() {
    return bubbles.pickBubbleFile()
  },
  // 原图原样落盘（不裁剪不重编码，保住动图帧）并推给挂件
  importBubbleFromData(name, dataUrl, thumb) {
    const r = bubbles.importBubbleFromData(name, dataUrl, thumb)
    if (r && r.ok) sendToWidget('whale:bubbles', bubbles.getBubbleData())
    return r
  },
  removeBubble(id) {
    const r = bubbles.removeBubble(id)
    if (r && r.ok) sendToWidget('whale:bubbles', bubbles.getBubbleData())
    return r
  },
  // —— 素材包（形象 + 音效 + 气泡图打包带走） ——
  // 导出成一个 .whaleassets 单文件
  assetsExport() {
    return assets.exportAssets()
  },
  // 选择素材包并解析出预览（不写任何数据）
  assetsPick() {
    return assets.pickAssets()
  },
  // 按勾选项写入（形象/气泡图补充、音效同槽位覆盖），写完把新素材推给挂件
  assetsApply(opts) {
    const r = assets.applyAssets(opts)
    if (r && r.ok) {
      if (r.skins && r.skins.added > 0) {
        sendToWidget('whale:skin', skins.getSkinData())
        sendToWidget('whale:shared-skins', skins.getSharedManifest())
      }
      if (r.sounds && r.sounds.applied > 0) sendToWidget('whale:sounds', sounds.getSoundData())
      if (r.bubbles && r.bubbles.added > 0) sendToWidget('whale:bubbles', bubbles.getBubbleData())
    }
    return r
  },
  // 放弃本次选择
  assetsCancel() {
    return assets.clearPending()
  },
}
