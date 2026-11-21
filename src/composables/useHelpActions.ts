/*
 * 设置页「帮助 / 系统」类动作：复制指令名 / 跳转全局功能新增快捷键 / 用系统浏览器打开文档链接 /
 * 打开系统「减少动态效果」设置页。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 前三个只是「调一个宿主方法 + 写一条回执」，但被窗口卡、帮助卡、关于卡共用，
 * 回执统一写父级的 widgetFlash（与挂件显隐共用同一个消息槽）；第四个是「帮助」卡里
 * 「系统关了动画」那条提示的就近出口，同属「把用户送到系统设置」这一类。
 *
 * 外部触点全部注入：域内不反向引用 App.vue。
 */
import { CMD_TOGGLE } from '../constants/commands'
import type { Flash } from './useFlash'

export function useHelpActions(opts: {
  services: () => any
  widgetFlash: Flash
}) {
  // 复制指令名，便于粘贴到 uTools「全局功能」新增全局快捷键
  // label 默认取 constants/commands 的唯一副本（与 plugin.json 的 cmds 构建期校验一致）
  function copyHotkeyCmd(label: string = CMD_TOGGLE) {
    const ok = opts.services().copyText?.(label)
    opts.widgetFlash.err = !ok
    opts.widgetFlash.msg = ok
      ? `已复制「${label}」，粘贴到 uTools「全局功能」的指令框即可。`
      : `复制失败，请手动输入指令名：${label}`
  }
  // 跳转 uTools「全局功能」并直接新增一条待绑定项（快捷键被删除后可用它重新添加）
  // 注意：每次点击都会新增一条，uTools 无「只跳转不新增」的接口
  function addHotkey(label: string = CMD_TOGGLE) {
    const ok = opts.services().redirectHotKeySetting?.(label)
    opts.widgetFlash.err = !ok
    opts.widgetFlash.msg = ok
      ? `已跳转 uTools「全局功能」并新增一条待绑定项（指令：${label}），按下组合键即可完成绑定。`
      : '跳转失败，请手动打开 uTools 设置 → 全局功能 添加。'
  }
  // 教程里的链接用系统浏览器打开，避免在插件窗口内导航。
  // 协议白名单统一在宿主 openExternal 里做（那里是所有外链的唯一出口，覆盖面最大），
  // 前端这里只做「有没有地址」的判断
  function openDoc(url: string) {
    if (!url) return
    opts.services().openExternal?.(url)
  }
  // 打开系统「减少动态效果」设置页；老宿主没有专用服务时退回 ms-settings 快捷方式
  function openSystemAnimationSettings() {
    try {
      const r = opts.services().openSystemAnimationSettings?.()
      if (r && r.ok) return
    } catch (err) {}
    try { opts.services().openExternal?.('ms-settings:easeofaccess-display') } catch (err) {}
  }

  return { copyHotkeyCmd, addHotkey, openDoc, openSystemAnimationSettings }
}
