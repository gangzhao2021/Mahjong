# 部署服务端

服务端（含管理后台）打包成一个 Docker 镜像，配一个 PostgreSQL。任何能跑 Docker 的云服务器都可以：阿里云、腾讯云、AWS、GCP 等。**国内版必须部署在境内机房**，数据和大模型调用都不能出境（附录 D.6）。

## 1. 准备

- 一台 Linux 服务器：2 核 4 GB 内存够用（单进程只用 1 核，见下面的“容量”）
- 一个域名，解析到服务器；国内版需要先做 ICP 备案
- 安装 Docker 和 Docker Compose

## 2. 配置

```bash
git clone https://github.com/gangzhao2021/Mahjong.git
```

```bash
cd Mahjong && cp .env.example .env
```

编辑 `.env`，至少填：

| 变量 | 说明 |
|---|---|
| `POSTGRES_PASSWORD` | 数据库密码 |
| `SESSION_SECRET`、`ID_HASH_SECRET` | 各 32 位以上随机字符，用 `openssl rand -hex 32` 生成。**设好后不要改**：改了所有玩家都要重新登录，手机号和实名信息也对不上 |
| `REGION` | `global` 或 `china` |
| `ANTHROPIC_API_KEY`（国际版）或 `LLM_API_KEY`（国内版） | AI 对话；不填也能玩，AI 只用模板台词 |
| `ADMIN_*` | 管理后台账号，用 `pnpm admin:setup` 生成；建议同时设 `ADMIN_IP_ALLOWLIST` |

生产环境（镜像里 `NODE_ENV=production`）缺少或过短的密钥会直接拒绝启动，避免误用开发配置上线。

## 3. 启动

```bash
docker compose up -d --build
```

检查：

```bash
curl http://localhost:8787/health
```

返回 `{"ok":true}` 即正常。`/health` 只说明进程活着；`/health/ready` 还会查数据库（3 秒超时，失败返回 503），并报告在打的桌数和在线人数：

```bash
curl http://localhost:8787/health/ready
# {"ok":true,"dbMs":1,"uptimeS":3600,"tables":12,"players":15}
```

容器的 `HEALTHCHECK` 用的就是 `/health/ready`。查看日志：

```bash
docker compose logs -f server
```

## 4. HTTPS 和 WebSocket

服务端监听 8787 端口（HTTP 和 `/ws` WebSocket 同一个端口）。前面放一个反向代理加 HTTPS，例如 Caddy（自动申请证书）：

```
api.example.com {
    reverse_proxy localhost:8787
}
```

用 Nginx 时记得转发 WebSocket 升级头（`Upgrade`、`Connection`），并把超时调长（例如 `proxy_read_timeout 3600s`）。反向代理后面一定要在 `.env` 里设 `TRUST_PROXY=1`，否则日志和后台 IP 白名单拿到的都是代理的 IP。

客户端的 `EXPO_PUBLIC_SERVER_URL` 填 `https://api.example.com`（在 `apps/mobile/eas.json` 里按打包配置填）。管理后台在 `https://api.example.com/admin/`。

## 5. 更新版本

```bash
git pull && docker compose up -d --build
```

停止时服务端会先保存所有进行中的牌局（`stop_grace_period` 为 20 秒），新版本启动后自动恢复；数据库迁移在启动时自动执行。

## 6. 备份与恢复演练

在部署目录运行以下命令。需要 Docker Compose、pnpm 和 shasum。备份使用 [pg_dump 自定义格式](https://www.postgresql.org/docs/17/app-pgdump.html)，包括账号、流水、战绩、对局检查点和后台配置。只有导出和目录检查成功后，才会发布带时间戳和校验值的目录。

```bash
snapshot=$(pnpm --silent db:backup) && pnpm db:verify "$snapshot"
```

`db:verify` 只读取可信备份。它先比对校验值，再用 [pg_restore](https://www.postgresql.org/docs/17/app-pgrestore.html) 恢复到无网络、无宿主目录挂载的临时容器，检查账号身份、钱包和流水总和，退出时销毁临时库。默认使用 `postgres:17`，其他版本用 `POSTGRES_IMAGE` 指定与源库匹配的官方镜像。校验值只能发现意外损坏，无法验证来源。

每天凌晨运行备份和恢复演练的 cron 示例（替换目录并配置任务的 PATH）。

```
30 4 * * * cd /srv/mahjong && export BACKUP_DIR=/srv/private/mahjong-backups && snapshot=$(pnpm --silent db:backup) && pnpm db:verify "$snapshot"
```

备份含敏感数据。将验证成功的目录加密保存到异地，独立保管 `ID_HASH_SECRET`、`SESSION_SECRET` 和其他部署密钥。将 `serverdata` 卷中的文件日志另行备份。设置失败告警和保留策略，确认异地副本可恢复后再清理旧备份。脚本不会自动删除历史备份或覆盖运行中的库。

实际恢复时先停服，保留事故现场和当前库。验证可信快照后，用相同版本的镜像将 `game.dump` 恢复到新建空库。使用匹配的密钥和服务器版本，验收登录、账单、回放及对局恢复后再切换连接。保留原库作为回退点。

## 6.1 监控告警

最少配这三项（任何外部拨测服务都可以，如 UptimeRobot、阿里云云监控）：

| 监控 | 规则 | 说明 |
|---|---|---|
| 可用性 | 每分钟请求 `https://api.example.com/health/ready`，连续 2 次非 200 告警 | 进程挂了或数据库连不上 |
| 延迟 | `/health` 响应超过 500 ms 持续 5 分钟告警 | 单核跑满，见第 8 节容量 |
| 磁盘 | 数据卷剩余小于 20% 告警 | 数据库和回放日志都在卷上 |

另外在 `docker compose logs server` 里盯 `Failed to save hand log`、`Recording rank failed` 这类错误；客户端崩溃在管理后台的崩溃报告页查看。

## 7. 日志保留

服务端每 6 小时自动清理过期数据：聊天记录和登录记录默认保留 90 天（国内版至少 180 天，配置更短也不生效），崩溃报告 90 天，牌局回放 180 天。可以用 `RETENTION_*` 变量调整（见 `.env.example`）。国内版玩家注销账号后，聊天和登录记录仍保留到期限结束再删，国际版注销时立即删除。

## 8. 容量

只在隔离环境运行压测。每桌会创建一个游客账号，测试服 `AUTH_RATE_LIMIT` 需大于同一 IP 在十分钟内的登录总次数。以下示例为健康检查与操作响应设置 500 毫秒的 p99 预算，可按机器调整或省略预算。缺少响应样本、建桌不足、非预期掉线、接口报错或超预算时，脚本会以非零状态退出。

```bash
pnpm --filter @mahjong/server loadtest --tables 50 --seconds 60 --max-p99-ms 500
```

在 32 核开发机的 Docker 里压测（`pnpm --filter @mahjong/server loadtest`，机器人按真人节奏打牌）：

| 同时在打的桌数 | /health 延迟 p50 / p99 | 内存 | 结论 |
|---|---|---|---|
| 1,000 | 2 ms / 41 ms | 约 500 MB | 平稳，没有错误 |
| 2,000 | 6 ms / 135 ms | 约 900 MB | 单核跑满，登录变慢，出现少量错误 |

服务端是单进程，主要受 1 个 CPU 核限制。**建议每个进程最多承载约 1,000 桌同时在打**。更多玩家需要多个实例，并且同一个玩家要固定路由到同一个实例（牌局和断线重连都在实例内存里，检查点按玩家存在数据库里）；这个多实例路由还没做。

没人看着的牌局（玩家离开、断线、服务端重启后恢复的）共享每秒 400 步的预算，不会挤占正在打的桌子；可以用 `ServerConfig.unattendedActionsPerSecond` 调整。

## 部署后检查

部署完（或升级后）跑一遍，它会真实打一局带金币的两手牌，核对账本、牌局历史和 AI 记忆，最后删除测试账号：

```bash
pnpm --filter @mahjong/server smoke:deploy --url https://api.example.com
```

在服务器上还可以加上重启检查，确认重启后牌局能接着打（线上有玩家时不要用）：

```bash
pnpm --filter @mahjong/server smoke:deploy --restart "docker compose restart server"
```

CI 每次都用这个脚本检查 Docker 镜像和 PostgreSQL。

## 历史战绩和奖励对账

停服并备份数据库。先在离线副本上用对应版本的源码和配置检查。以下命令任选其一，在仓库根目录运行。PostgreSQL 从环境变量 `DATABASE_URL` 读取连接地址，PGlite 需要指向已有的离线数据库目录。

```sh
pnpm --dir apps/server exec node --import tsx scripts/reconcile.ts --postgres
pnpm --dir apps/server exec node --import tsx scripts/reconcile.ts --pglite /absolute/path/to/offline/copy
```

默认只读对账，不执行迁移。每行包含一个账号的结果，含玩家标识，请限制日志访问。核对 `issues`、跳过局数 `skipped`、待补发成就 `due` 和仅需修复领取标记的成就 `repair`。留存期外的战绩可能造成统计差异，旧局缺少倍率时无法断定是否漏结算。登录记录不能证明当日奖励资格或当时的金额。

确认目标库、备份和报告后，在停服期间给相同命令追加 `--apply`。按账号独立提交，跳过 `blocked` 账号。只为有解锁记录或可验证回放、且无领取标记和流水的成就按当前成就表补发。已有流水只修复标记。不追扣，不修改历史统计、对局结算或登录奖励。报告中 `balance` 为操作前余额，`paid` 为本次新增金币。完成或中断后再次只读对账，确认已处理账号的待补发列表为空，再恢复服务。
