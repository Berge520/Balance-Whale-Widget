/*
 * 宿主侧 IPC 源码（ipc.js + 三个域模块）拼成一份，给「静态读源码做断言」的测试用。
 *
 * 为什么需要：ipc.js 撞了单文件 700 行棘轮后按域拆成 ipc-window / ipc-timer / ipc-todo，
 * 而一批测试是**读源码文本**断言通道处理逻辑（不 require 业务模块，也就不需要 utools 桩）。
 * 只读 ipc.js 会让这些断言在拆分后凭空失败 —— 它们盯的事实还在，只是换了文件位置。
 *
 * 新增 IPC 域模块时把名字加进 FILES；测试侧不必再各写一遍拼接。
 */
import fs from 'node:fs'

const FILES = ['ipc', 'ipc-window', 'ipc-timer', 'ipc-todo']

/** 返回宿主 IPC 路由的合并源码（四个文件按顺序用换行拼接） */
export function hostIpcSource() {
  return FILES
    .map((n) => fs.readFileSync(new URL(`../../public/preload/lib/${n}.js`, import.meta.url), 'utf8'))
    .join('\n')
}
