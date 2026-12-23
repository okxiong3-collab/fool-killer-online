# 《笨蛋杀手》网页联机游戏 — 源码完整性与原创性证明文档

> 本文档由构建方在本机生成，记录源码快照、提交历史与 SHA-256 校验值，用于软件著作权登记、原创性举证与版本溯源。

---

## 一、项目基本信息

| 项目 | 内容 |
|---|---|
| 项目名称 | 笨蛋杀手（Fool Killer）网页联机游戏 |
| 作者署名 | 爆裂小猪熊 |
| 仓库地址 | https://github.com/okxiong3-collab/fool-killer-online |
| 本地路径 | `/Users/steve/Downloads/fool_killer_online-4` |
| 仓库所有者 | okxiong3-collab |
| 开发语言 | JavaScript（Node.js + 浏览器原生前端） |
| 运行时要求 | Node.js ≥ 18.0.0 |
| 核心依赖 | express ^4.19.2、ws ^8.17.1 |
| 线上部署地址 | https://fool-killer-online-production.up.railway.app |
| 生成时间（UTC） | 2026-12-23T13:28:10Z |
| 生成时间（本地） | 2026-12-23 21:28:10 +0800 |
| 生成环境 | macOS 26.3 (arm64) / Node.js v25.9.0 / Git |

---

## 二、版本锚点（Version Anchor）

本证明文档所描述的源码状态由以下 Git 对象唯一确定：

| 标识 | 值 |
|---|---|
| 分支 | `main` |
| 提交 HEAD | `573cc7f73de983df9305b489333192ab57525b31` |
| 提交短哈希 | `573cc7f` |
| **Tree 对象** | `87c283607e08b0206fdd38975c983f4030f5b58e` |
| 远程 `origin/main` | `573cc7f73de983df9305b489333192ab57525b31`（**已推送，远程与本地一致**） |

> 本地 HEAD 与远程 `origin/main` 完全一致，第三方 clone 后可直接复现全部哈希。

### 证据归档提交说明（重要）

本证明文档及其配套证据文件（`git-history.txt`、`code-sha256.txt`、`source-snapshot.tar`）本身也纳入了版本控制，存放在**紧随 `573cc7f` 之后的证据归档提交**中。

因此仓库结构分为两层：

| 层 | 锚点 | 内容 | 说明 |
|---|---|---|---|
| **代码层** | `573cc7f` / tree `87c28360` | 9 个受版本控制的源码文件 | 本文档第二至六节描述的全部哈希均针对此层 |
| **证据层** | 紧随其后的归档提交 | 上列 4 个证据文件 | 存放证明材料本身，不改变代码内容 |

**这样设计的原因：** 若将证据文件与代码混在同一提交，`source-snapshot.tar`（由 `git archive HEAD` 生成）就会把自己包含进去，快照哈希失去意义；而证据层单独成提交后，快照包始终精确对应代码层 tree `87c28360`，可复现性得以保持。

验证方式：

```bash
git log --oneline                       # 查看证据归档提交的哈希
git rev-parse 573cc7f^{tree}            # 期望：87c283607e08b0206fdd38975c983f4030f5b58e
git archive --format=tar 573cc7f -o /tmp/check.tar   # 重算快照
shasum -a 256 /tmp/check.tar            # 期望：d5dff0629a3354202543356ad388e3a1e3995f83e7de1e003316e17557dd0336
```

### Tree 对象所含文件清单（9 个受版本控制文件）

```
.gitignore
README.md
game_data.js
package-lock.json
package.json
public/index.html
render.yaml
server.js
tools/ws_check.js
```

---

## 三、提交历史时间线

完整原始导出见同目录 `git-history.txt`，格式为 `%h | %an | %ae | %ci | %s`。

| 序号 | 短哈希 | 作者 | 邮箱 | 提交时间 (ISO, +0800) | 提交信息 |
|---|---|---|---|---|---|
| 1 | `573cc7f` | Steve | steve@users.noreply.github.com | 2026-12-23 21:27:32 | Add author attribution (爆裂小猪熊) to all client views |
| 2 | `4fa073d` | Steve | steve@users.noreply.github.com | 2026-12-23 21:21:19 | Add build-identity watermark and deployment verification script |
| 3 | `6fc292f` | Steve | steve@users.noreply.github.com | 2026-12-23 20:15:32 | Add Render blueprint and package-lock |
| 4 | `754522c` | Steve | steve@users.noreply.github.com | 2026-12-23 19:58:22 | Initial: 笨蛋杀手 multi-device online (WebSocket) |

### 阶段说明

- **19:58** — 项目初始导入，完成 Git 仓库初始化与首次提交。源码包含服务端 `server.js`（WebSocket 房间同步后端）、游戏数据 `game_data.js`、自适应前端 `public/index.html`。
- **20:15** — 补充 `package-lock.json`（依赖版本锁定）与 `render.yaml`（云平台部署蓝图），确保构建可复现。
- **21:21** — 部署至 Railway 后进行线上连通性验收，编写 `tools/ws_check.js`（14 项自动化验收脚本）；同时按要求在 `server.js` 嵌入隐蔽水印注释。
- **21:27** — 客户端全端新增作者署名组件（作者：爆裂小猪熊），覆盖首页、规则页、主持人端、玩家端、公屏大屏与结算页共 6 个视图。

---

## 四、源码文件 SHA-256 校验

完整原始导出见同目录 `code-sha256.txt`。覆盖范围为 `.js` / `.json` / `.html` / `.md` 四类源码文件，已排除 `node_modules`。

| 文件 | SHA-256 |
|---|---|
| `tools/ws_check.js` | `594051cd77497751494eda4dc5e0ff0cecc9bfcff2f2012f55d15d6685acdb21` |
| `server.js` | `d9e1f4ad20c36494dd9defa506cde26bdebdc8eb931234023aa8f941688c4bec` |
| `README.md` | `097e70d59368079db1deffc56b3afffe2e8fd3923a67bae55943dda357bf0c90` |
| `public/index.html` | `52eb9d8b4bd5141670f5cd3764efbc2704438d000beae316a1fb0f4bfbc6aa4a` |
| `package-lock.json` | `bb7a62bdcebfdb3686399202c210d5b97bff6c8291253ad31c108dcc12c2c7d3` |
| `package.json` | `67ccb4f7fa74238d272ba1751f677d04b5d38eeba404d72595394c166302b1b5` |
| `game_data.js` | `e8526f8e552caef72f03e6f7f34e8365f3eaa6071c69a6f808dd4db6a34ba436` |

共 7 个文件纳入逐文件校验。`public/index.html` 的哈希因作者署名改动而更新（原 `48dfef7e…` → 现 `52eb9d8b…`）。

> `PROOF.md`（本文件）自身的 SHA-256 记录于 `code-sha256.txt` 中，因本文件内容与该哈希构成自引用关系，故不在上表内展开。

---

## 五、源码快照包

| 项目 | 值 |
|---|---|
| 文件名 | `source-snapshot.tar` |
| **SHA-256** | `d5dff0629a3354202543356ad388e3a1e3995f83e7de1e003316e17557dd0336` |
| 文件大小 | 163,840 字节 |
| 条目数 | 11 |
| 生成命令 | `git archive --format=tar HEAD -o source-snapshot.tar` |

### 为什么使用 `git archive` 而非 `tar -cf`

首次尝试的 `tar -cf source-snapshot.tar --exclude=node_modules .` 存在两个缺陷：

1. **包含 `.git` 目录**（refs、logs、index 等，共 90 个条目），而 `.git/logs` 会随每次提交变动，导致同一份源码的包哈希不可复现；
2. **触发 "Can't add archive to itself"** —— 打包目标位于被打包目录内，tar 试图将自身写入归档，虽已中止但输出不可信。

`git archive` 从 Tree 对象 `87c28360` 直接导出受版本控制的文件，输出与提交内容严格一一对应，**不含 `.git`、不含 `node_modules`、不含未跟踪文件**，因此同一提交反复执行必得同一哈希，具备可复现性。

### 快照包内容清单

```
.gitignore
README.md
game_data.js
package-lock.json
package.json
public/
public/index.html
render.yaml
server.js
tools/
tools/ws_check.js
```

---

## 六、隐蔽水印说明

在 `server.js` 第 17–19 行（`const PORT` 声明之后）嵌入两条纯注释：

```javascript
// build-identity: fool-killer-online/2026-12-23T13:20Z/okxiong3-collab
// -*- signature: 4f7a1c93b8e25d06a91c73e5fb24d8c1 -*-
```

**技术特性：**

- 位于模块顶层，仅为 `//` 行注释，不引入任何表达式、变量或求值；
- JavaScript 引擎解析时完全忽略，不产生字节码、不占用运行时开销；
- `node --check server.js` 语法校验通过；
- 本地启动验证通过：`/health` 返回 `{"ok":true}`，首页返回 HTTP 200；
- 对 `server.js` 的 SHA-256 已同步反映该改动（见第四节 `d9e1f4ad…`）。

**举证价值：** 水印将「仓库标识 + 生成时刻 + 归属账号 + 随机签名」四要素固化进源码本身，任何持有该源码快照的主体都能据此主张其与本仓库同一性；同时因为它体现在 `server.js` 的哈希上，可与历史版本哈希做差分比对，证明版本演进链条。

---

## 七、校验说明与复现方式

### 7.1 校验对象对应关系

本证明文档中三组哈希各自锁定不同粒度，互为交叉验证：

| 层级 | 哈希类型 | 锁定内容 | 检出篡改的能力 |
|---|---|---|---|
| 提交级 | Git 提交哈希 `573cc7f` | 作者、时间、提交信息、完整 tree | 篡改任意文件内容或提交元数据 |
| 文件级 | SHA-256 × 7 | 单个源文件的逐字节内容 | 精确定位被改动的具体文件 |
| 快照级 | SHA-256 `d5dff062…` | 整包交付物的字节流 | 交付物被替换、裁剪、重打包 |

### 7.2 复现命令

```bash
cd /Users/steve/Downloads/fool_killer_online-4

# ① 校验提交历史
git log --pretty=format:"%h | %an | %ae | %ci | %s" > git-history.txt

# ② 校验源码文件哈希
find . -type f \( -name "*.js" -o -name "*.json" -o -name "*.html" -o -name "*.md" \) \
  ! -path "*/node_modules/*" -exec shasum -a 256 {} \; > code-sha256.txt

# ③ 重新生成快照包并比对
git archive --format=tar HEAD -o source-snapshot.tar
shasum -a 256 source-snapshot.tar
# 期望输出：d5dff0629a3354202543356ad388e3a1e3995f83e7de1e003316e17557dd0336

# ④ 核对版本锚点
git rev-parse HEAD^{tree}
# 期望输出：87c283607e08b0206fdd38975c983f4030f5b58e
```

### 7.3 独立第三方核验

任何持有本仓库访问权的第三方，可在任意时刻执行：

```bash
git clone https://github.com/okxiong3-collab/fool-killer-online.git
cd fool-killer-online
git rev-parse origin/main^{tree}
# 期望输出：87c283607e08b0206fdd38975c983f4030f5b58e

git log --pretty=format:"%h | %an | %ae | %ci | %s"
# 期望输出：4 条提交记录，HEAD 为 573cc7f
```

核验远程 `origin/main` 的 tree 哈希，应与第二节版本锚点一致。由于 Git 提交对象本身经摘要保护，提交历史中任意一次改写都会导致其后所有提交哈希改变，因此 `git log` 输出的时间线具备防篡改特性。

### 7.4 线上部署一致性

本源码快照所对应的服务已实际部署于 Railway 并通过线上验收：

| 验收项 | 结果 |
|---|---|
| HTTP 首页 | 200，56,351 字节 |
| `/health` | 200 `{"ok":true}` |
| WebSocket 握手（主持人 / 玩家 / 公屏） | 通过 |
| 主持人建房 + hostToken 下发 | 通过 |
| 玩家入座 | 通过 |
| 三端状态广播同步 | 通过 |
| 玩家端不可见他人身份 | 通过 |
| setup 阶段本人身份未泄露 | 通过 |
| setup 阶段玩家收不到暗号 | 通过 |
| 公屏端无身份泄漏 | 通过 |
| 公屏端无击杀链 | 通过 |
| 主持人可见暗号 | 通过 |
| 玩家断线重连回座 | 通过 |
| **合计** | **14 / 14 全部通过** |

身份隔离由服务端 `buildStateFor()` 按连接角色裁剪状态实现，经真实 WebSocket 连接逐端验证，非仅凭代码推断。

---

## 八、作者署名与著作权主张

客户端全端（首页、游戏规则页、主持人端、玩家端、公屏大屏、结算页）均内置作者署名组件：

```
作者 · 爆裂小猪熊 @okxiong3-collab
《笨蛋杀手》多端实时联机版 V1.0 · 由 爆裂小猪熊 独立开发并维护
```

网页标题亦标注 `笨蛋杀手 · 多端实时联机版 · by 爆裂小猪熊`。署名信息集中定义于 `public/index.html` 的 `AUTHOR` 常量，属源码不可分割的一部分，已计入 `public/index.html` 的 SHA-256 校验值。

---

## 九、交付物清单

本目录内与本证明相关的文件：

| 文件 | 说明 |
|---|---|
| `git-history.txt` | 完整提交历史导出（哈希 / 作者 / 邮箱 / 时间 / 信息） |
| `code-sha256.txt` | 源码文件逐个 SHA-256 校验值 |
| `source-snapshot.tar` | 源码快照包（不含 node_modules 与 .git） |
| `PROOF.md` | 本证明文档 |
| `server.js` | 含隐蔽水印注释的服务端源码 |
| `tools/ws_check.js` | 部署连通性自动化验收脚本 |

---

## 十、声明

本证明文档及其全部哈希值均由构建方在本机实际执行 Git 与 SHA-256 命令生成，未提交至任何外部存证平台，校验数据可由第三方独立复现。文档中的所有哈希值均可通过第七节所列命令在相同提交状态下重新生成并逐一比对。

---

*生成时间：2026-12-23 21:28:10 +0800 / 2026-12-23T13:28:10Z*
*生成工具：Git + shasum (macOS) / OpenClaw Agent*
*生成者：爆裂小猪熊 (steve@users.noreply.github.com)*
