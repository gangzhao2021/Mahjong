# 上架检查清单（PRD 附录 C / D）

代码里能做的已经做了；下面是上架前必须由人完成或确认的事项。标「联调」的代码已写好，但要用真实账号验证。

## 离线发布检查

在仓库根目录运行 `pnpm release:check global` 或 `pnpm release:check china`。默认读取 `apps/server/.env`，使用 Docker Compose 时追加 `--compose` 以改读根目录的 `.env`。客户端取本地环境和对应的 EAS 生产配置。命令不拉取云端变量，检查远端环境时需在已注入对应配置的安全环境中运行。

检查会列出登录参数、公开变量中疑似误放的密钥、后台访问限制、数据库配置、iOS 提交 ID、法律草案占位符和国内供应商、备案与日历缺项。有问题时退出码为 1，参数错误为 2。模板对话可显式设置 `LLM_PROVIDER=none`。通过检查仍需人工核对法律文本与后台生效值，验证签名和真机回调。线上登录方式核对另用 `pnpm auth:check` 的 `--online` 选项。

## 建议的顺序

1. 按 [device-testing.md](device-testing.md) 核对 Expo 项目和登录配置，打开发版上手机。
2. 配好模型密钥，跑 `pnpm llm:smoke`。
3. 决定正式的 bundle ID 和域名，部署测试服务器，跑 `smoke:deploy`。
4. 换美术和声音，请法务审核，上架国际版（PRD：不要让国际版等版号）。
5. 大陆版的资质同时申请，下面「中国大陆版」一节。

## 两个版本都需要

- [ ] 按 [device-testing.md](device-testing.md) 在 iOS 和 Android 真机上跑完测试清单。
- [ ] 按 [deploy.md](deploy.md) 部署正式服务端，配好 HTTPS、每日数据库备份，运行 `smoke:deploy` 确认全部通过。
- [ ] 定正式的应用名和商标。现在的“麻将 / Mahjong”是临时的通用名，商店里不容易被搜到，也不容易注册商标；大陆版申请软著和版号前就要定下来。要改的地方：`app.json`、`apps/mobile/src/strings.ts`（`appTitle`、`brand`、`consent.title`、`inviteText`）、`apps/server/src/invite.ts`、`apps/server/src/legal.ts`。
- [ ] 在 iOS、Android 正式构建中检查五筒图标、圆形和单色遮罩、深浅色冷启动及进入首页时有无白闪。

- [ ] 依照[登录联调说明](device-testing.md#登录联调)在 EAS 设置两版各自的包名和 HTTPS 地址，在对应的服务端环境运行 `pnpm auth:check global --online` 或 `pnpm auth:check china --online`。核对真机的授权回调、绑定和撤销。
- [ ] 把 `eas.json` 的 `ascAppId` 换成正式值。
- [ ] 真机试听摸牌、出牌、碰、按钮和倒计时反馈（单独生成用 `node apps/mobile/scripts/generate-sounds.mjs --feedback-only`）。确认其余合成音效和背景音乐是否采用，替换时保留录制或授权凭证。
- [ ] 请法务审核 `/legal/privacy`、`/legal/terms`、`/legal/sdks`（`apps/server/src/legal.ts`），补全运营主体和联系方式，去掉“草案”标记。政策有实质变化时，修改 `packages/protocol/src/index.ts` 里的 `CONSENT_VERSION`，让玩家重新同意。
- [ ] 请法务确认完整出生日期、证件号哈希、监护人同意记录及去标识化流水的保留范围与期限。
- [ ] 在旧版本升级的真机上确认重新展示同意页，核对好友房真人同桌和聊天可见范围。
- [ ] 年龄分级问卷按“模拟赌博”如实填写（iOS 预计 12+/17+，Google Play Teen 及以上）。
- [ ] Apple 隐私标签和 Google 数据安全表单要声明：账号标识、游客随机设备标识、游戏数据、聊天内容（会发给大模型服务）、崩溃诊断。没有跨应用追踪，不需要 ATT 弹窗。
- [ ] 准备审核用的演示账号（游客登录即可），并在审核备注里说明：金币不能购买、兑换或转让。
- [ ] 确认管理后台已设好管理员（`pnpm admin:setup`），并开启 IP 白名单。
- [ ] 在后台“崩溃报告”页确认测试版没有未处理的崩溃。

## 国际版

- [ ] 在服务端配好 `ANTHROPIC_API_KEY`，运行 `pnpm llm:smoke` 全部通过，再跑一局确认 AI 对话正常（中文和英文界面各一局）。
- [ ] 英文文案（界面、教程、协议页、角色英文名）请母语者审校。
- [ ] 配好 Google 登录的 client ID（`EXPO_PUBLIC_GOOGLE_*`）。

## 中国大陆版（`eas build --profile production-china`）

- [ ] 版号、软著、ICP 备案、APP 备案、生成式 AI 相关备案（附录 D.1 / D.4）。
- [ ] 在 `eas.json` 的 `production-china` 里填入 `EXPO_PUBLIC_ICP`、`EXPO_PUBLIC_APP_FILING`，并按适龄评定结果填 `EXPO_PUBLIC_AGE_RATING`（现在默认 16+，必须和商店页一致）。
- [ ] 配好 `LLM_API_KEY` 后运行 `pnpm llm:smoke` 全部通过。
- [ ] 选定供应商。代码按阿里云（短信、文本审核）写好，换供应商要改 `apps/server/src/china/vendors.ts`。
- [ ] 联调：阿里云短信和文本审核（`ALIYUN_*`、`MODERATION_PROVIDER`）。
- [ ] 联调：国家防沉迷实名认证系统（`NPPA_*`）。**签名和加密细节要对照发行方后台的官方说明**，用后台的测试码验证。
- [ ] 配置微信开放平台账号、客户端 App ID 和 Universal Link（见 README），核对包名、签名和关联域名。使用国内版真机验证微信跳转、取消、超时、绑定和跨设备恢复，复核第三方 SDK 披露。
- [ ] 请法务确认：年龄门槛、不满 14 周岁的监护人同意流程、`config/personalities.china.json` 的提示词和各性格的中文台词。
- [ ] 确认未成年人时段和节假日是最新的（后台「防沉迷与节假日」）。每年 11 月起，服务端启动时会检查次年是否有配置。后台保存的日历优先于默认文件。
  - 按[国务院办公厅 2027 年放假安排通知](https://gaj.wuhan.gov.cn/jmzx/gwyxx/202611/t20261106_2875651.html)整理的核对日期为 1 月 1–3 日、2 月 5–13 日、4 月 3–5 日、5 月 1–5 日、6 月 9 日、9 月 15 日、10 月 1–7 日。调休上班日为 1 月 31 日、2 月 14 日、5 月 8 日、9 月 26 日、10 月 9 日。
  - 上述日期只用于核对。请发行方按适用的未成年人游戏时段通知确认实际开放日期，避免直接把调休日作为额外游戏时间。
- [ ] 服务器、数据库和大模型都在境内；登录日志和聊天记录保留至少 6 个月。
- [ ] 打出 APK 后确认没有 Google Play 服务依赖（Google 登录库已排除，间接依赖要看实际产物）。
