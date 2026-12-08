# OpenCode / iPhone 人工验证清单

对应实施计划 Task 5。桌面与 iPhone 验证已于 2026-12-01 完成；不要记录密码或配对凭据。

- [x] 桌面浏览器打开 `https://macbook-pro.taild5adee.ts.net:8443/ikanban/`。
- [x] 连接页 Server address 填 `https://macbook-pro.taild5adee.ts.net:8443`，Password 填当前 OpenCode 密码。
- [x] 连接后确认页面显示项目列表/主页，无 CORS 错误、无混合内容警告。
- [x] 确认能看到会话侧边栏。
- [x] 确认能打开“添加项目”对话框。
- [x] 确认能新建会话。
- [x] 确认命令面板能打开 Shell。
- [x] 确认 Shell 能执行 `echo ikanban-terminal-ok` 并显示输出。
- [x] iPhone Safari 打开同一 URL，完成一次连接。
- [x] iPhone 使用“分享 → 添加到主屏幕”。
- [x] 关闭 PWA 后从主屏幕重新打开，确认不再反复输入用户名/密码。
- [x] 确认 Service Worker 已注册，manifest 指向 `/ikanban/site.webmanifest`。
