# Our Little World 代码审计与安全加固报告

> 审计日期：2026-12-11  
> 审计范围：`src/` 前端核心逻辑与视图、`netlify/functions/` 云同步与媒体服务、`netlify.toml` / `next.config.ts` / `.gitignore` 及生产依赖树。

---

## 一、审计总览

| 检查维度 | 审计结果 | 说明 |
| :--- | :--- | :--- |
| TypeScript 类型安全 (`tsc --noEmit`) | ✅ 通过 | 0 个类型错误 |
| 生产依赖漏洞扫描 (`npm audit --omit=dev`) | ✅ 通过 | 0 个已知安全漏洞 |
| 敏感信息与私人照片泄露排查 | ✅ 通过 | 仓库中无 `.env`、密钥、Token 或真实私人照片 |
| XSS / 动态代码执行风险排查 | ✅ 通过 | 无 `dangerouslySetInnerHTML`、`eval`、`innerHTML` 或 `document.write` |
| 服务端云同步 API 安全审计 | 🔧 已加固 | 修复魔数校验、JSON 体积限制、字段白名单、原型污染防护与响应安全头 |
| 客户端并发云同步一致性 | 🔧 已加固 | 修复轮询与本地写入并发覆盖竞态问题 |
| 业务逻辑与边界异常处理 | 🔧 已修复 | 修复无法清空纪念日、定时器未清理及纯渲染期 `Date.now()` 调用 |

---

## 二、已发现并修复的问题清单

### 1. [高危 - 已修复] 媒体上传接口缺乏真实二进制魔数校验与响应隔离头
- **文件**：`netlify/functions/media.mts`
- **风险**：此前仅依赖客户端请求头 `Content-Type` 放行上传文件，攻击者可伪造图片 MIME 类型上传非图片内容；且响应缺少防嗅探与沙盒隔离头。
- **修复**：
  - 新增 `detectImageMime()` 校验 JPEG / PNG / GIF / WebP 真实文件头魔数，拒绝所有非合法图片二进制流（返回 `415 Unsupported Media Type`）；
  - 为响应统一添加 `X-Content-Type-Options: nosniff`、`Content-Security-Policy: default-src 'none'; sandbox` 及 `Content-Disposition: inline`；
  - 增加顶层异常捕获，避免暴露内部错误栈。

### 2. [高危 - 已修复] 云端记录 API 缺乏体积上限、JSON 容错、字段白名单与原型污染防护
- **文件**：`netlify/functions/records.mts`
- **风险**：
  - `POST /api/records` 未限制单条记录体积，恶意大请求可能拖慢全站读取；
  - 直接解析 `req.json()` 缺乏异常捕获，畸形输入返回 500；
  - `config` 合并直接展开用户输入，缺少字段白名单与日期格式校验；
  - 未剔除 `__proto__` / `constructor` / `prototype` 危险键。
- **修复**：
  - 限制单条 JSON 载荷上限为 `128 KB`（超出返回 `413`）；
  - 捕获畸形 JSON 返回 `400 Bad Request`；
  - 对 `config` 实施严格白名单校验（仅允许合法 `YYYY-MM-DD` 或空串 `startDate`，以及截断至 24 字以内的 `coupleNames`）；
  - 新增 `sanitizePayload()` 递归剔除危险键，并统一附加 `X-Content-Type-Options: nosniff`。

### 3. [中危 - 已修复] 客户端双向云同步存在并发覆盖竞态（Race Condition）
- **文件**：`src/lib/cloudSync.ts`
- **风险**：当用户刚执行新增/编辑/删除并处于后台异步上传期间，若恰好触发 25 秒定时轮询或标签页切换 `visibilitychange`，`pullCloudSnapshot()` 会用旧的云端快照覆盖 `localStorage`，导致刚保存的内容短暂消失。
- **修复**：引入 `pendingMutations` 在途写请求计数与 `MUTATION_SETTLE_MS`（2.5 秒）冷静期；存在在途写请求或拉取期间发生新写入时，自动跳过旧快照覆盖。

### 4. [中危 - 已修复] 全站缺少基础 Web 安全响应头
- **文件**：`netlify.toml`
- **修复**：新增 `[[headers]]` 规则，统一配置 `X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: strict-origin-when-cross-origin` 与 `Permissions-Policy`。

### 5. [低危 / 体验 Bug - 已修复] 纪念日无法清空重置 & 定时器卸载清理
- **文件**：`src/components/common/AuthModal.tsx`、`src/components/views/TimeCapsuleView.tsx`、`src/lib/storage.ts`、`postcss.config.mjs`
- **修复**：
  - 支持在「专属空间」弹窗中将纪念日清空保存并同步上云，对昵称执行 `.trim()` 与长度截断，并在组件卸载时清理 `setTimeout`；
  - 消除 `TimeCapsuleView.tsx` 渲染期直接调用非纯函数 `Date.now()`；
  - 清理未使用的导入与匿名导出 ESLint 警告。

---

## 三、架构级安全提醒（后续升级建议）

- **当前访问模式**：为满足“取消访客登录、双人打开即用”的需求，当前 Netlify 部署允许知晓网址的访问者直接读写云端记录与媒体接口。
- **隐私升级路线**：若未来需要存放高度私密内容或防止第三方知晓网址后访问，建议通过 Netlify Identity 或站级密码保护（Password Protection）为 `/api/records` 与 `/api/media` 增加服务端会话鉴权。
