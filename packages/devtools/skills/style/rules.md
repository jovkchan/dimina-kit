# 小程序风格规范

本文件随开发工具发布，约束 AI 生成的小程序代码风格。项目根目录 `SKILLS/style/rules.md` 会覆盖它。

## 目录与命名

- 页面放在 `pages/<name>/`，由 `index.js` / `index.json` / `index.wxml` / `index.wxss` 组成。
- 组件放在 `components/<name>/`，并在使用方的 `index.json` 里通过 `usingComponents` 声明。
- 文件名使用小写短横线；页面路由与目录保持一致。

## WXML

- 只使用小程序支持的标签与指令：`wx:if` / `wx:elif` / `wx:else`、`wx:for`、`wx:key`。
- `wx:for` 必须提供稳定的 `wx:key`，不要用数组下标代替业务唯一键。
- 不在 WXML 里写复杂表达式；派生数据在 JS 里算好再 `setData`。
- 事件绑定使用 `bindtap` / `catchtap` 等小程序事件，不写 DOM 事件名。

## WXSS

- 尺寸优先使用 `rpx`，与设计稿 750 宽度对齐；边框、字号等需要像素稳定的场景可用 `px`。
- 不使用 `*` 选择器、标签选择器和属性选择器做全局重置。
- 避免深层嵌套选择器；组件样式默认隔离，需要穿透时显式开启 `styleIsolation`。
- 不写内联 `style` 承载主题或布局常量。

## JS / 数据

- 页面与组件使用 `Page({})` / `Component({})`，生命周期写在对应字段里。
- `setData` 只传变化的最小字段，避免整对象回写。
- 异步回调里访问页面实例前先确认页面仍存活；`onUnload` 后不再 `setData`。
- 不把 `wx.*` 同步 API 放进高频渲染路径。

## 兼容性

- 使用某个 API 前确认其基础库版本要求，并在需要时做能力检测。
- 不依赖未在官方文档中出现的字段或行为。
