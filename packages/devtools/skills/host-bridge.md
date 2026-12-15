# 宿主桥接能力（必读 · 最高优先级）

> ## 强制规则
>
> **接入 MCP 后，第一个必读的技能就是本文件。**
>
> 1. 任何涉及登录态、用户信息、服务端地址、原生对话框、扫码、签名、数据推送的需求，**必须先读完本文件再动手**。
> 2. 桥接能力**只能按本文档给出的 `event`、参数、返回结构开发**。
> 3. **不得编造**文档中不存在的 `event`、字段或返回结构。
> 4. **不得否定**文档中已声明的能力，也不得以"应该不支持"为由绕过它。
> 5. 文档与你的推测冲突时，**以文档为准**。
> 6. 确实需要文档未覆盖的能力时，先向用户确认，不要自行发明接口。
>
> 本文件是 Android 宿主（JYMPS 底座）`HostModule` 的权威说明，来源为宿主源码整理。

来源：Android 宿主（JYMPS 底座）提供的 `HostModule` 扩展桥。小程序侧统一通过 `wx.extBridge` 调用。

## 一、调用格式

```javascript
wx.extBridge({
  module: 'HostModule',
  event: 'getBaseUrl',
  data: {},
  success(res) { /* 同步返回结果 */ },
  fail(err) { /* err.errMsg */ }
})
```

约束：

- `module` 固定为 `HostModule`。
- `data` 无参数时传 `{}`。
- 未注册的 `event` 进入 `fail`，错误为 `unknown event: <event>`。
- `showDialog` 是异步的（等用户操作完才返回）。
- `subscribeDataUpdated` 的回调会被宿主保留，后续每次推送都触发。

## 二、基础信息

| event | 返回 | 说明 |
| --- | --- | --- |
| `getToken` | `{ accessToken }` | 未登录时为空字符串，**不进入 fail** |
| `getCurrentUser` | 用户对象 | 无用户时字符串字段为空、ID 为 0 |
| `getBaseUrl` | `{ baseUrl, apiEnv }` | 复用宿主环境，不要在小程序里另配地址 |
| `getSystemInfo` | `{ platform, brand, model, system, sdkVersion, hostApp }` | `platform` 固定 `android` |

`getCurrentUser` 字段：

```
userName / name        用户姓名（两者相同）
workCode / number      操作员编号（两者相同）
id                     用户 ID，无用户为 0
position               岗位
department.id          部门 ID，无部门为 0
department.number      部门编码
department.name        部门名称
```

**关键**：`success` 回调不代表数据一定有效。`getToken` 成功但 token 可能为空；`getCurrentUser` 成功但可能没有登录用户。必须检查字段。

## 三、原生提示

`showToast`：`data: { message }`，返回 `{ status: 'success' }`。

## 四、原生对话框 `showDialog`

### 请求与返回

```javascript
data: { type: 'Calendar', params: { title: '选择日期', date: '2026-12-14' } }
```

返回：

```json
{ "type": "Calendar", "result": "confirmed", "data": { "date": "2026-12-14" } }
```

`result` 三种取值：

| 值 | 含义 | 走哪个回调 |
| --- | --- | --- |
| `confirmed` | 用户确认 | `success` |
| `cancelled` | 用户取消/关闭 | `success`（**不是异常**） |
| `failed` | 原生业务失败（如扫码失败） | `success` |

只有请求受理问题才走 `fail`：宿主窗口未就绪、不支持的类型、已有对话框处理中、对话框宿主已关闭。

### 支持的 type

| 分类 | type | 参数 |
| --- | --- | --- |
| 选择类 | `Organization` / `Department` / `Employee` / `Shift` / `Section` / `Warehouse` | 无 |
| 物料 | `Material` / `Material_02` / `Material_03` | 无（三者共用原生选择器，差异在小程序侧） |
| 批号 | `BatchNo` | `searchKey?` |
| 生产工单 | `ProductionOrder` | `searchKey?` |
| 扫码 | `QR` | 无 |
| 签名 | `Signature` | `title` / `confirmText` / `cancelText` / `clearText` |
| 日期 | `Calendar` | `date`（`yyyy-MM-dd`）/ `title` / `confirmText` / `cancelText` |
| 时间 | `Time` | `title` |
| 文本输入 | `FormInput` | `title` / `message` / `hint` / `value` / `regex` / `regexError` |
| 选项选择 | `FormSelection` | `title` / `items` / `multiSelect` / `selectedItems` |
| 操作确认 | `ActionConfirm` | `title` / `message` / `confirmText` / `cancelText` / `style` |
| 删除确认 | `DeleteConfirm` | `title` / `message` / `itemName` / `warning` / `details` |
| 简单提示 | `Simple` | `message` |

### 各类型返回的 data

- `Signature` → `{ base64 }`：PNG Base64，**无** `data:image/png;base64,` 前缀，无换行。
- `Calendar` → `{ date }`：`yyyy-MM-dd`。
- `Time` → `{ time }`：如 `13:30`。
- `FormInput` → `{ value }`。
- `FormSelection` → `{ selectedIds }`。
- `QR` → `{ content }`；失败时 `result: 'failed'` 且 `content` 是失败信息。
- `BatchNo` → `{ batchNo, inventory? }`；`inventory` 仅在有库存时返回，`qty`/`avbQty` 是**字符串**（避免精度丢失）。
- `ProductionOrder` → 工单对象，`rows[].qty` 也是字符串。
- `ActionConfirm` / `DeleteConfirm` / `Simple` → 只有 `type` 和 `result`，无 `data`。

### 互斥与生命周期

- **同一时间只受理一个对话框**。已有请求未完成时新请求 `fail`，错误 `已有对话框处理中`。
- 不要并发弹多个对话框。
- 用户按返回键取消 → `result: 'cancelled'`。

## 五、数据变更订阅

### 订阅

```javascript
wx.extBridge({
  module: 'HostModule',
  event: 'subscribeDataUpdated',
  data: {},
  success(message) { /* 后续每次推送都走这里 */ },
  fail(err) { /* ... */ }
})
```

**单订阅位**：后一次订阅会覆盖前一次。多个页面同时订阅会相互覆盖——应在小程序侧集中订阅后再分发。

订阅调用本身**不会**立即返回一次确认。

### 推送结构

```json
{
  "type": "DATA_UPDATED",
  "batchNo": "B20261214001",
  "dataDate": "2026-12-14",
  "departmentId": 20001,
  "displayName": "数据对象显示名",
  "objectName": "数据对象名",
  "status": "状态",
  "updatedAt": "更新时间"
}
```

只有 `type` 和 `batchNo` 必有，其余字段可能缺失，**必须兼容缺失**。

### 取消订阅

`unsubscribeDataUpdated` → `{ status: 'success' }`。只清空回调，不关闭宿主 WebSocket。

## 六、错误处理（三类结果都要处理）

```javascript
async function callHost(event, data = {}) {
  return new Promise((resolve, reject) => {
    if (typeof wx === 'undefined' || typeof wx.extBridge !== 'function') {
      reject(new Error('宿主桥不可用：当前环境未提供 wx.extBridge'))
      return
    }
    wx.extBridge({
      module: 'HostModule',
      event,
      data,
      success: resolve,
      fail: err => reject(new Error((err && err.errMsg) || `HostModule ${event} 调用失败`))
    })
  })
}
```

1. **桥调用失败** → `fail` / Promise reject，读 `errMsg`。
2. **原生业务失败** → `success` 但 `result === 'failed'`。
3. **用户取消** → `success` 但 `result === 'cancelled'`，**不是异常**。

## 七、缓存与降级

- Token 为空时不缓存，后续可重新拉取。
- 登录用户切换、Token 刷新、环境切换后必须清缓存。
- 无宿主环境（如微信开发者工具）时 `wx.extBridge` 不存在，需要降级到调试配置。
- 降级结果**不写入缓存**，宿主恢复后重新获取真实值。
- 调试 Token 不得提交生产凭据。

## 八、实现约束

- `HostModule` 在宿主首帧后初始化，调用必须发生在初始化完成之后。
- `showDialog` 依赖当前前台 Activity，宿主窗口未就绪会 `fail`。
- 订阅回调抛异常会导致宿主移除该订阅，回调内部必须 try/catch。
- 页面退出时按需取消订阅，避免销毁后仍收到推送。
- 推送可用性受宿主登录态、网络和 WebSocket 重连影响。
- 签名 Base64 可能很大，避免反复复制或持久化。
- Token 是敏感信息，不得写入日志或硬编码。

## 九、写代码前的检查清单

1. **是否已读完本文件？** 未读完不得开始写桥接相关代码。
2. 这个能力是否已有 `HostModule` 的 event？有就直接用，不要自己造。
3. 是否严格按文档的 `event`、参数、返回结构实现？有没有编造字段？
4. 是否处理了 `cancelled` 和 `failed`？它们走 `success`。
5. 是否检查了返回字段的有效性（token 非空、用户存在）？
6. 是否在页面卸载时取消了订阅？
7. 是否在环境/用户切换后清了缓存？
8. 是否避免了并发弹多个对话框？

## 十、禁止事项

- 禁止编造文档中不存在的 `event`、参数或返回字段。
- 禁止否定文档已声明的能力，或以"应该不支持"为由绕过。
- 禁止用 `wx.request` 直连宿主接口来替代桥接能力。
- 禁止在小程序里另配服务端地址，必须用 `getBaseUrl`。
- 禁止把 Token 写入日志、硬编码或提交到仓库。
- 文档未覆盖的能力，先向用户确认，不要自行发明。
