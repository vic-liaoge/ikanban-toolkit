# 回滚

仅回滚本仓库部署的 iKanban 代理与静态站点；不涉及机器上的其他服务。

```bash
launchctl bootout "gui/$(id -u)" "$HOME/Library/LaunchAgents/local.ikanban-cert-renew.plist"
rm "$HOME/Library/LaunchAgents/local.ikanban-cert-renew.plist"
launchctl bootout "gui/$(id -u)" "$HOME/Library/LaunchAgents/local.ikanban-web.plist"
rm "$HOME/Library/LaunchAgents/local.ikanban-web.plist"
rm -rf "$HOME/.local/share/ikanban"
rm -rf "$HOME/.local/state/ikanban"
rm -rf "$HOME/.cache/ikanban"
```

如仅需暂时停止前端代理而不删除文件：

```bash
launchctl bootout "gui/$(id -u)" "$HOME/Library/LaunchAgents/local.ikanban-web.plist"
```

如仅需暂停自动续期：

```bash
launchctl bootout "gui/$(id -u)" "$HOME/Library/LaunchAgents/local.ikanban-cert-renew.plist"
```

注意：回滚后 iPhone 主屏幕上的 iKanban 图标仍会指向失效地址，需要手动删除。
