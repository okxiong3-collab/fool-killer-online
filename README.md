# 《笨蛋杀手》多端联机版（WebSocket）部署说明

这套源码包可以直接在桌游店局域网或公网服务器上部署，支持**店主平板（主持人端）+ 顾客手机（玩家端）+ 电视投影（公屏大屏）**实时同步。

## 目录结构

```
fool_killer_online/
├── package.json       # 依赖配置（express + ws）
├── server.js          # WebSocket 房间同步后端（按角色隔离私密信息）
├── public/
│   └── index.html     # 自适应前端（主持人/玩家/公屏三入口）
└── README.md          # 部署说明
```

## 一、本地 / 桌游店局域网运行（最快）

需要电脑上安装 **Node.js 18+**。

```bash
cd fool_killer_online
npm install
npm start
```

启动后终端会打印类似：
```
本机访问: http://localhost:3000
局域网手机访问: http://192.168.1.100:3000
```

- **主持人**：电脑或平板打开后点「我是主持人 → 创建房间」，把生成的进房链接发群或转二维码给玩家。
- **玩家**：手机连同一个 Wi-Fi 打开链接（或打开地址输入 4 位房间号 + 昵称）。
- **公屏大屏**：电视/投影浏览器打开地址，点「公屏大屏」输入房号即可。

## 二、公网部署（Render / Railway / 自己的云服务器）

1. **Render / Railway（零运维）**：
   - 将整个文件夹上传到 GitHub 仓库。
   - 创建 Web Service，Build Command 填 `npm install`，Start Command 填 `npm start`。
   - 平台会自动提供 `https://` 与 `wss://` 域名，顾客无需连店内 Wi-Fi 也能直接访问。

2. **自有 Linux 云服务器（Nginx + PM2）**：
   - 运行 `npm install && npm i -g pm2 && pm2 start server.js --name fool-killer`
   - 在 Nginx 反向代理中为 WebSocket 添加：
     ```nginx
     location / {
       proxy_pass http://127.0.0.1:3000;
       proxy_http_version 1.1;
       proxy_set_header Upgrade $http_upgrade;
       proxy_set_header Connection "upgrade";
       proxy_set_header Host $host;
     }
     ```

## 三、核心安全与防偷看设计

- 服务端**按连接角色裁剪状态**：玩家端收不到其他人的身份；公屏端全程收不到身份、暗号与击杀目标。
- 玩家掉线或刷新浏览器可自动重连回原座位。
- 玩家切屏或切后台时自动遮蔽身份牌。
- 已出局玩家在服务端直接锁定投票/击杀权限，自动变为只读旁观模式。
