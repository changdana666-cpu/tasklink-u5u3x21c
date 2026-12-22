# TaskLink 双端互联服务

一个 Express 服务同时提供：

- 前端链接：`/client`
- 后端链接：`/admin`
- API：`/api/state`、`/api/requests`、`/api/admin/*`
- 数据文件：`data/db.json`

## 本地运行

```bash
cd tasklink-server
npm install
ADMIN_TOKEN=改成你的管理令牌 PORT=3000 npm start
```

打开：

- 前端：`http://服务器IP:3000/client`
- 后端：`http://服务器IP:3000/admin`

首次打开后端时输入 `ADMIN_TOKEN`。

## 部署到服务器

使用 Node.js 18 或更高版本。建议通过 PM2 常驻：

```bash
npm install -g pm2
ADMIN_TOKEN=强随机令牌 PORT=3000 pm2 start server.js --name tasklink
pm2 save
```

再用 Nginx 反向代理到 `127.0.0.1:3000`，并配置 HTTPS。例如：

```nginx
server {
  listen 443 ssl;
  server_name your-domain.com;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
  }
}
```

部署后两个独立链接：

```text
https://your-domain.com/client
https://your-domain.com/admin
```

## 功能

- 前端提交诉求，后端 3 秒内自动刷新并接收。
- 后端受理、更新进度、完成、拒绝或重新打开诉求。
- 后端填写的处理结果会同步到前端。
- 后端修改下载量、今日新增、访问量、独立访客、公告和说明，前端实时更新。
- 数据保存在服务器的 `data/db.json`。

## 注意

当前版本适合内网、演示或小规模使用。正式公网使用前建议：

1. 改成强随机 `ADMIN_TOKEN`。
2. 增加管理员账号、登录会话和权限角色。
3. 将 JSON 文件存储替换为 SQLite/PostgreSQL。
4. 接入 WebSocket 或 SSE，替代 3 秒轮询。
5. 配置 HTTPS、防火墙、备份和日志轮转。
