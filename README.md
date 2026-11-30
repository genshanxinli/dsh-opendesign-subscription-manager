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
