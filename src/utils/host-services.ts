/*
 * 宿主 API 取值与「preload 未加载」的兜底提示。App.vue 有行数棘轮，单独成文件。
 *
 * 为什么要兜底：主窗 preload（services.js）给 window.services 挂了 getter，正常时直接读即可；
 * 但 preload 没跑起来时 window.services 为 undefined，而 useDsh 构造期会解构 services.dsh，
 * setup 抛错 = 整页白屏且界面上没有任何提示。这里给个空对象，让页面先渲染出来。
 */
import type { WhaleServices } from '../types/services'

export type HostServices = Partial<WhaleServices> & Pick<WhaleServices, 'dsh'>

export function readHostServices(): HostServices {
  return (window.services || { dsh: {} }) as HostServices
}

// 宿主 API 是否可用（preload 是否真的跑起来了）
export function hostServicesReady(svc: HostServices): boolean {
  return typeof svc.getConfig === 'function'
}

// 不可用时写进「挂件窗口」卡共用消息槽的提示文案；可用时返回空串
export function hostMissingTip(svc: HostServices): string {
  return hostServicesReady(svc)
    ? ''
    : '未能连接插件宿主（preload 未加载），本页功能不可用。请在 uTools 里重新加载插件后再打开设置。'
}
