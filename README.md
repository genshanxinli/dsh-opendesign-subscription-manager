# dsh-opendesign-subscription-manager

DeepSeek Harness (`dsh`) 多订阅管理插件：将多个 OpenDesign 订阅（API Key）聚合成**单一统一的 `OpenDesign` 模型列表**，在插件内部实现**缓存亲和优先 + 剩余额度加权路由 + 故障自动切换**，并在 `dsh` Web 端提供原生的可视化管理页面与实时额度监控。

## 核心特性

1. **单一模型列表，内部无感切换**
   - 仅向 `dsh` 注册一个 `opendesign` Provider（显示为 `OpenDesign`），自动拉取并去重聚合成一份统一的模型列表。
   - 多订阅切换、限流熔断和故障转移全部在插件内部完成，不污染模型的选择界面。
2. **缓存机制最高优先级（Cache-First Affinity）**
   - 按 `(sessionId || prefixHash, model)` 绑定当前订阅，在缓存 TTL（默认 5 分钟，每次成功响应自动续期）内无条件复用同一订阅，最大化命中 KV/Prompt Cache（`cacheReadTokens`），显著降低 Token 消耗。
   - 当会话空闲超过缓存 TTL，或上下文发生大幅压缩/重置（前缀指纹变化），或当前订阅遇到 `429`/额度耗尽时，自动触发重新选路。
3. **按剩余额度匹配权重切换（Quota-Weighted Routing）**
   - 有效权重计算公式：`effectiveWeight = baseWeight * remainingQuotaRatio`。
   - 新会话或过期会话按有效权重进行加权路由；当某订阅额度归零或进入冷却期时权重降为 `0` 自动跳过。
4. **双凭证额度查询与优雅降级**
   - **推理 API Key**（必填）：通过 `dsh` 安全凭证库（`~/.dsh/.credentials.yaml`）保存，仅在配置中保留引用名（`apiKeyRef`），绝不落盘明文秘钥。
   - **一键导入远端额度**（可选）：在已登录的 `open-design.ai` 网页按 `F12 -> Network` 右键任意请求点击 **Copy as cURL**，回到插件点击 **「一键导入额度」 -> 「从剪贴板一键导入」**，自动提取 Session Token 并发现 `workspaceId`，拉取 `/api/v1/workspaces/{id}/wallet/balance` 与 `/billing/preflight` 额度及窗口占比。未配置远端额度凭证的订阅自动降级为「基础权重 + 响应限流头感知 + 429 自动冷却」。
5. **多协议支持**
   - 支持 `openai-completions`（`/chat/completions`）、`anthropic-messages`（`/messages`，含 Prompt Caching 断点标记）与 `openai-responses`（`/responses`），可在全局、订阅或单模型级别灵活指定。
6. **原生 Web 设置页**
   - 同时挂载到 **Plugins -> Installed -> OpenDesign** 与 **Settings -> OpenDesign**，支持增删订阅、录入密钥、设置基础权重与协议、查看实时额度进度条、缓存命中率、粘性会话数及一键测试/清除冷却。
7. **Provider 级失败重试策略**
   - 通过 `retryPolicy` 覆盖 `dsh` 对该 Provider 的重试行为：`mode: normal` 使用默认 5 次退避重试，`mode: always` 表示一直重试直到成功、取消或插件卸载（适合代理偶发 503/断流时无人值守长跑）。
   - 退避支持 `backoff.initialDelayMs`、`backoff.maxDelayMs` 与 `jitterRatio`（默认 500ms / 10000ms / 0.1），`retryableCodes` 可裁剪参与重试的错误码。
   - 配置在运行时热更新：插件检测到解析后的策略变化后会重新注册 Provider 路由，无需重启；非法配置不会导致 Provider 注册失败，而是记录一条 warn 并退回运行时默认。
8. **不依赖全局 `fetch` 的直连 HTTP 客户端**
   - 模型目录、额度查询、工作区发现与用量对账全部走插件自带的 `node:http`/`node:https` 实现（`src/http-client.ts`），只有流式对话仍交给宿主 `fetch`，以免破坏宿主侧的 prompt cache 与上下文压缩。
   - 支持重定向跟随（301/302/303/307/308，303 自动降级为 GET）、`gzip`/`deflate`/`br` 解压、逐跳剥离敏感请求头、`AbortSignal` 取消，以及按需惰性创建的 Web `ReadableStream` 响应体。
   - 若宿主环境注入了自定义 `fetch`（例如被代理层接管），通过 `fetchImpl` 依赖仍可整体替换。
9. **刷新失败不再静默**
   - `/api/opendesign.status` 新增 `diagnostics`（是否已加载远端目录、最后尝试时间、缓存模型数、逐订阅 discovery 错误）与 `warnings`（人类可读的失败原因清单）。
   - 点击「刷新额度与模型」后，设置页会在成功时提示模型/订阅数量，失败时把「`/models` 请求失败」「额度获取失败」「仅显示内置默认模型」等原因直接显示在提示条上。
10. **用量金额不再恒为 `$0.00`**
   - 上游 `/v1/models` 不返回任何价格字段，因此插件内置 `FALLBACK_MODEL_PRICING`（USD / 1M tokens），数值取自 OpenDesign 已对账账单的 `unitPrices`，与实际扣费一致。
   - 价格优先级：订阅/模型配置价格 → 内置默认模型价格 → 账单学习到的价格 → 远端目录价格 → 内置兜底价格表。账单学习到的价格写入 `~/.dsh/opendesign-usage/pricing.json`，重启后仍然生效。
   - 启动加载历史记录时，会把此前因缺价而记成 `unknown` 的成功记录按已知价格重算并落盘；已对账（`reconciled`）与失败记录一律保持原值。
   - 确实无价可用的调用，明细表金额列显示 `—` 并标注「未定价」，不再用 `$0.00` 冒充「免费」。
11. **额度查询不再假报健康**
   - 额度请求改为带 10s 单次超时 + 2 次重试，仅对 `ENOTFOUND`/`EAI_AGAIN`/`ECONNRESET`/`ETIMEDOUT` 等瞬时网络错误重试，`401` 这类永久错误立即失败。
   - 失败快照不再伪造 `remainingRatio = 1`：只有此前成功测量过的比例才会被保留，否则比例记为 `0`，界面显示「额度查询失败 / 凭证鉴权失败 / 未配置额度接口」而非 `100% error`。
   - 该比例只是展示值，路由侧只在 `status === 'ok'` 时使用剩余额度，因此改动不影响选路。

## 配置示例

在 `~/.dsh/profiles/<profile>/cordis.patch.yml` 的 `opendesign-subscriptions` 条目中：

```yaml
- id: opendesign-subscriptions
  name: dsh-opendesign-subscription-manager
  config:
    # 一直重试，直到成功或取消
    retryPolicy:
      mode: always
      backoff:
        initialDelayMs: 1000
        maxDelayMs: 30000

    # 或：常规模式，自定义重试次数
    # retryPolicy:
    #   mode: normal
    #   maxRetries: 10
```

省略 `retryPolicy` 时沿用 `dsh` 运行时默认策略（`normal`，5 次）。

## 安装到 dsh

```bash
# 从本地目录安装到 web profile（开发模式）
dsh plugin add --profile web /home/lishujun/projects/dsh-opendesign-subscription-manager

# 或从 GitHub 安装
dsh plugin add --profile web github:genshanxinli/dsh-opendesign-subscription-manager
```

> 安装前请确保已完成构建（`pnpm install && pnpm run build`），以生成 `lib/index.js` 与 `lib/client.js`。

## 开发与测试

```bash
pnpm install
pnpm run typecheck
pnpm run build
pnpm test
```

## 许可协议

MIT
