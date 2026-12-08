# 安全说明

ikanban-toolkit 是个人自托管增强工具，发布前请了解以下安全设计与其边界。

## 代理层（`proxy/`）不做鉴权

`proxy/server.mjs` 是纯反向代理：**不实现任何鉴权**。认证完全依赖后端
OpenCode 的 Basic Auth——代理把请求原样转发给 `IKANBAN_BACKEND`（默认
`http://127.0.0.1:4096`），由后端校验凭据。代理本身不存储、不记录密码。

部署含义：

- 代理端口**不要**直接暴露到公网；请保持 loopback 绑定，或置于可信网络/
  VPN（如 Tailscale）之后。
- 若需公网入口，请在代理之前自行加一层鉴权（nginx auth、VPN 等），
  不要把代理裸奔到互联网。

## 代理默认绑定 loopback；HTTPS 入口仅绑 tailnet IP

- HTTP 入口默认 `127.0.0.1:8082`（loopback）。
- HTTPS 入口的 `IKANBAN_HTTPS_HOST` 默认为 loopback；设为 `auto` 时仅绑定
  Tailnet 接口 IP（`tailscale ip -4`），不会绑定 `0.0.0.0`。
- 证书由 `tailscale cert` 或用户自备；代理不代管私钥文件之外的任何秘密。

## 增强脚本（`patch/public/`）的凭据处理

增强脚本从**同源 localStorage** 读取 OpenCode Web UI 自己保存的服务器配置
（`SERVER_KEY`），且只使用 `origin === location.origin` 的条目：

- 凭据仅用于构造发往 `/api/...` 请求的 `Authorization: Basic ...` 头；
- 不打印、不写入任何日志、不上传到任何第三方；
- 不修改 localStorage 中已保存的内容，只读。

## 已知限制

- 增强脚本以同源方式工作，依赖 OpenCode Web UI 的 localStorage 结构；
  上游升级后需重新验证（见 README「迁移与升级注意」）。
- 代理转发 PTY/WebSocket 时会修正 Origin 头，这是同源设计的已知折衷。

## 漏洞报告

请勿在公开 Issue 中披露漏洞。请通过 **GitHub Security Advisory**
私密上报：仓库页 → Security → Report a vulnerability。包含：复现步骤、
影响版本（`0.1.0` + 上游 iKanban 版本）、环境（macOS/Linux、Node 版本）。
