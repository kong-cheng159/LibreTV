# GitHub 订阅同步

GitHub 同步用于保存用户自己的 `subscriptions.json`，避免浏览器或桌面端本地配置丢失。

## 配置位置

打开「系统设置 → GitHub 同步」，填写自己的 Raw 地址：

```text
https://raw.githubusercontent.com/<用户名>/<仓库>/main/subscriptions.json
```

Token 为可选项。未填写 Token 时只支持读取；填写具有目标仓库 `Contents: Read and write` 权限的 Fine-grained Token 后，订阅页面可以提交更新。Token 仅保存在当前设备本地，不经过 LibreTV 服务端。

其他人的订阅地址仍在「源管理 → 订阅与导入」单独添加，不会写入个人仓库。

## 文件格式

```json
{
  "name": "我的订阅",
  "sources": [{ "name": "示例源", "url": "https://example.com/api.php/provide/vod" }],
  "liveSources": []
}
```

`sources` 和 `liveSources` 至少一个数组需要包含有效地址。
