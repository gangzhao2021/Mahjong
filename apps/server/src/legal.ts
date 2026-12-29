/**
 * Draft legal pages (PRD Appendix C / D.7): privacy policy, terms of service
 * and the third-party SDK list, served as plain HTML so the app and the store
 * listings can link to them. These are engineering drafts — they MUST be
 * reviewed by legal counsel and completed with the operator's details before release.
 */
import { CONSENT_VERSION } from '@mahjong/protocol';
import type { Region } from './dialogueConfig';

export type LegalPage = 'privacy' | 'terms' | 'sdks';

const DRAFT_BANNER = '<p class="draft">【草案】本文件由开发团队起草，正式上线前须经法务审核并补全运营主体、联系方式等信息。</p>';

const DRAFT_BANNER_EN = "<p class='draft'>[DRAFT] Written by the development team. Must be reviewed by legal counsel and completed with the operator's details before release.</p>";

const TITLES = {
  zh: { privacy: '隐私政策', terms: '用户协议', sdks: '第三方 SDK 与服务清单' },
  en: { privacy: 'Privacy Policy', terms: 'Terms of Service', sdks: 'Third-party SDKs and Services' },
};

function page(name: LegalPage, body: string, en = false): string {
  const titles = en ? TITLES.en : TITLES.zh;
  const title = titles[name];
  const nav = (['terms', 'privacy', 'sdks'] as const).map((key) => {
    const label = key === 'sdks' ? 'SDKs' : titles[key];
    return `<a href="/legal/${key}?lang=${en ? 'en' : 'zh'}"${key === name ? ' aria-current="page"' : ''}>${label}</a>`;
  }).join('');
  // The section titles are static, reviewed alongside the document body.
  const links: string[] = [];
  const article = body.replace(/<h2>([^<]+)<\/h2>/g, (_, heading: string) => {
    const id = `section-${links.length + 1}`;
    links.push(`<a href="#${id}">${heading}</a>`);
    return `<h2 id="${id}">${heading}</h2>`;
  });
  const contents = links.length ? `<details><summary>${en ? 'Contents' : '目录'}</summary>${links.join('')}</details>` : '';
  return `<!doctype html><html lang="${en ? 'en' : 'zh-CN'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>
:root{color-scheme:light dark;--bg:#fdfaf2;--ink:#20382e;--muted:#52645c;--link:#14563d;--draft:#fff0cb;--soft:#e8eee5;--line:#cedbd1}
@media(prefers-color-scheme:dark){:root{--bg:#11231e;--ink:#f3f4e9;--muted:#c0d2c8;--link:#a7e8c3;--draft:#43371e;--soft:#1e392f;--line:#3b5a4f}}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.75 system-ui,-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;overflow-wrap:anywhere}
main,nav{max-width:720px;margin:auto;padding:0 18px}
header{background:#123e32}
nav{display:flex;align-items:center;gap:5px;flex-wrap:wrap;padding:10px 12px}
nav a{display:grid;align-items:center;min-height:42px;color:#fffaf0;text-decoration:none;padding:0 12px;border-radius:10px;font-size:14px;font-weight:650}
nav a[aria-current]{background:#ffdf80;color:#163b30}
h1{font-size:clamp(24px,5vw,32px);line-height:1.3;margin:24px 0 4px}
h2{color:var(--link);font-size:19px;margin:28px 0 8px;border-top:1px solid var(--line);padding-top:18px;scroll-margin-top:10px}
p,ul{margin:10px 0}ul{padding-left:22px}li{margin-bottom:8px}
a{color:var(--link);text-underline-offset:3px}
a:focus-visible,summary:focus-visible{outline:3px solid #5cb491;outline-offset:2px}
.muted{color:var(--muted);font-size:14px;margin-top:0}
.draft{background:var(--draft);padding:12px 14px;border-radius:10px;border-left:4px solid #c98c20;font-size:14px;line-height:1.6}
details{background:var(--soft);border-radius:10px;margin:16px 0;padding:0 14px}
summary,details a{padding:9px 0;font-weight:650;cursor:pointer}
details a{display:block;border-top:1px solid var(--line)}
footer{padding:28px 0 48px}
table{border-collapse:collapse;width:100%;margin-top:18px}
th,td{border-bottom:1px solid var(--line);padding:10px;text-align:left;vertical-align:top}
th{background:var(--soft)}td:first-child{font-weight:700}
@media(max-width:540px){
  nav{padding:8px;gap:2px}nav a{padding:0 8px;font-size:13px}
  table,tbody,tr,td{display:block}
  thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  tr{border:1px solid var(--line);border-radius:12px;overflow:hidden;margin:12px 0}
  td{display:grid;grid-template-columns:30% 1fr;gap:10px;font-size:14px}
  td:first-child{display:block;background:var(--soft);font-size:16px}
  td:last-child{border-bottom:none}
  td:not(:first-child)::before{content:attr(data-label);font-weight:650;color:var(--muted)}
}
</style></head><body><header id="top"><nav aria-label="${en ? 'Documents' : '协议与政策'}">${nav}</nav></header>
<main><h1>${title}</h1><p class="muted">${en ? 'Last updated: ' : '更新日期：'}${CONSENT_VERSION}</p>
${en ? DRAFT_BANNER_EN : DRAFT_BANNER}${contents}${article}
<footer><a href="#top">${en ? 'Back to top' : '回到顶部'} ↑</a></footer></main></body></html>`;
}

const SDKS: Record<Region, { name: string; purpose: string; data: string }[]> = {
  global: [
    { name: 'Expo / React Native', purpose: '应用运行框架', data: '不单独收集个人信息' },
    { name: 'Sign in with Apple', purpose: 'Apple 账号登录（可选）', data: 'Apple 用户标识、授权凭证' },
    { name: 'Google Sign-In', purpose: 'Google 账号登录（可选）', data: 'Google 用户标识、邮箱' },
    { name: 'Anthropic Claude API（服务端调用）', purpose: '生成 AI 角色的对话', data: '牌局事件、昵称、聊天文字、对局记忆摘要' },
  ],
  china: [
    { name: 'Expo / React Native', purpose: '应用运行框架', data: '不单独收集个人信息' },
    { name: 'Sign in with Apple', purpose: 'Apple 账号登录（可选）', data: 'Apple 用户标识、授权凭证' },
    { name: '微信开放平台 SDK', purpose: '微信登录（可选）', data: '微信 OpenID / UnionID' },
    { name: '短信服务（服务端调用）', purpose: '发送登录验证码', data: '手机号' },
    { name: '国家网络游戏防沉迷实名认证系统（服务端调用）', purpose: '实名认证', data: '姓名、身份证号（仅用于认证，不保存原文）' },
    { name: '国内大模型服务（服务端调用）', purpose: '生成 AI 角色的对话', data: '牌局事件、昵称、聊天文字、对局记忆摘要' },
    { name: '内容安全服务（服务端调用）', purpose: '聊天和昵称内容审核', data: '聊天文字、昵称' },
  ],
};

function privacy(region: Region): string {
  const china = region === 'china';
  return page(
    'privacy',
    `<p>本政策说明《麻将》（以下简称"本游戏"）如何收集、使用、存储和保护你的个人信息。本游戏不包含任何真实货币交易，金币仅用于游戏内娱乐，不能购买、兑换或转让。</p>
<h2>1. 我们收集的信息</h2>
<ul>
<li><b>账号信息：</b>${china ? '用于收取验证码的手机号、微信 OpenID 和可能提供的 UnionID，或 Apple 账号标识' : 'Apple 或 Google 账号标识、邮箱（如由对方提供）'}。游客登录使用设备上随机生成的标识。我们记录登录时间和 IP 地址，使用 Apple 登录时可能保存用于撤销授权的令牌。</li>
${china ? '<li><b>实名认证信息：</b>我们将姓名和身份证号提交给实名认证系统核验。为判断年龄和实施未成年人保护措施，我们会保存核验结果、完整出生日期（年、月、日）和身份证号的带密钥哈希值。我们不保存姓名和身份证号原文。</li>' : ''}
<li><b>游戏数据：</b>牌局记录、金币变动、游戏时长、偏好设置。</li>
<li><b>聊天内容：</b>同桌玩家可以看到你发出的消息。聊天内容也用于 AI 对话、内容审核和举报处理，请勿发送个人隐私信息。</li>
<li><b>AI 记忆：</b>AI 角色会记住与你的对局经历（例如一次精彩的胡牌），用于后续对局中的对话。你可以注销账号删除全部记忆。</li>
<li><b>崩溃与诊断信息：</b>应用出错时的错误信息、系统平台和应用版本，用于修复问题。</li>
</ul>
<h2>2. AI 对话</h2>
<p>AI 角色可以使用预设台词。启用大模型服务时，我们可能将牌局事件、昵称、聊天文字和对局记忆摘要发给模型生成回复。AI 生成的内容会标注为 AI。</p>
<h2>3. 信息的使用和共享</h2>
<p>我们仅为提供游戏服务、保障账号安全、内容审核、遵守法律法规而使用上述信息。我们不出售你的个人信息，不进行跨应用追踪，不投放个性化广告。第三方 SDK 和服务见<a href="/legal/sdks">第三方 SDK 清单</a>。</p>
<h2>4. 存储和保留</h2>
<p>${china ? '你的个人信息存储在中华人民共和国境内的服务器上。按照网络安全法律要求，登录日志和聊天记录至少保留 6 个月后删除。' : '登录和聊天日志在必要期限后删除。'}</p>
<h2>5. 你的权利</h2>
<p>你可以在"账号"页面修改昵称、调整设置，并可随时<b>注销账号</b>。注销后，我们会删除账号资料、钱包和 AI 记忆。为核对账目，金币流水会去除原玩家标识和附加信息后保留。需要依法保留的记录在规定期限后删除。</p>
${china ? '<h2>6. 未成年人保护</h2><p>未成年人只能在法规允许的时段游戏。不满 14 周岁的用户须由监护人完成实名认证并同意后才能使用；我们会保存监护人同意时间和监护人身份证号的带密钥哈希值。</p>' : '<h2>6. 儿童</h2><p>本游戏不面向 13 岁以下儿童。</p>'}
<h2>7. 联系我们</h2>
<p>运营主体：【待补充】　联系邮箱：【待补充】</p>`,
  );
}

function terms(region: Region): string {
  const china = region === 'china';
  return page(
    'terms',
    `<h2>1. 服务内容</h2><p>本游戏提供麻将对局，目前支持四川血战到底玩法。你可以与 AI 角色对局，也可以在好友房与真人玩家同桌。其他玩家可以看到你的昵称、头像和发出的聊天消息。</p>
<h2>2. 虚拟金币</h2><p>金币是游戏内的娱乐积分，免费获得，<b>不能用真实货币购买，不能兑换现金或任何物品，不能在玩家之间转让</b>。我们可能调整金币规则，注销账号后金币一并清除。</p>
<h2>3. 行为规范</h2><p>你不得在聊天中发布违法、色情、暴力、侮辱、骚扰或侵犯他人权益的内容。违反规范的，我们可能拦截消息、限制聊天或封禁账号。</p>
<h2>4. AI 生成内容</h2><p>AI 角色的发言由人工智能生成，仅供娱乐，不代表我们的观点。如遇不当内容，可长按对话气泡举报。</p>
${china ? '<h2>5. 防沉迷</h2><p>你需要完成实名认证后才能正常游戏；游客仅可短时试玩。未成年人的游戏时段按国家规定限制。</p>' : ''}
<h2>${china ? 6 : 5}. 协议变更</h2><p>协议更新时会在应用内提示，继续使用即视为同意更新后的协议。</p>
<p>运营主体：【待补充】</p>`,
  );
}

function sdks(region: Region, en = false): string {
  const labels = en ? ['Name', 'Purpose', 'Data involved'] : ['名称', '用途', '涉及的信息'];
  const headings = labels.map((label) => `<th scope="col">${label}</th>`).join('');
  const rows = (en ? SDKS_EN : SDKS[region]).map((r) =>
    `<tr><td>${r.name}</td><td data-label="${labels[1]}">${r.purpose}</td><td data-label="${labels[2]}">${r.data}</td></tr>`,
  ).join('');
  return page('sdks', `<table><thead><tr>${headings}</tr></thead><tbody>${rows}</tbody></table>`, en);
}

const SDKS_EN = [
  { name: 'Expo / React Native', purpose: 'App framework', data: 'No personal data collected on its own' },
  { name: 'Sign in with Apple', purpose: 'Apple sign-in (optional)', data: 'Apple user ID and authorization credentials' },
  { name: 'Google Sign-In', purpose: 'Google sign-in (optional)', data: 'Google user ID, email' },
  { name: 'Anthropic Claude API (called by our server)', purpose: 'Generates what the AI players say', data: 'Game events, nicknames, chat and summaries of past games' },
];

function privacyEn(): string {
  return page(
    'privacy',
    `<p>This policy explains how Mahjong ("the game") collects, uses, stores and protects your personal information. The game involves no real money: coins are for entertainment only and cannot be bought, exchanged or transferred.</p>
<h2>1. What we collect</h2>
<ul>
<li><b>Account:</b> your Apple or Google account ID and email (if provided), or a random ID generated on your device for guest play. We log sign-in times and IP addresses. We may store a token to revoke Apple authorization when you delete your account.</li>
<li><b>Game data:</b> game records, coin changes, play time, settings.</li>
<li><b>Chat:</b> other players at your table can see your messages. We also use chat for AI replies, moderation and reports. Avoid sharing personal details.</li>
<li><b>AI memory:</b> the AI players remember games with you (for example a great win) and may mention them later. Deleting your account deletes all memories.</li>
<li><b>Crash diagnostics:</b> error messages, platform and app version when the app fails, used to fix problems.</li>
</ul>
<h2>2. AI conversation</h2>
<p>AI characters can use preset lines. When a language model is enabled, we may send it game events, nicknames, chat messages and summaries of past games to generate replies. AI-generated content is labelled as AI.</p>
<h2>3. Use and sharing</h2>
<p>We use this information only to run the game, keep accounts secure, moderate content and comply with the law. We do not sell personal information, do not track you across apps and do not show personalised ads. See the <a href="/legal/sdks?lang=en">third-party SDK list</a>.</p>
<h2>4. Retention</h2>
<p>Login and chat logs are deleted after they are no longer needed.</p>
<h2>5. Your rights</h2>
<p>You can change your nickname and settings under Account, and <b>delete your account</b> at any time. Deletion removes your profile, wallet and AI memories. For accounting, we retain coin transactions after removing the original player ID and additional details. We keep legally required records for the required period.</p>
<h2>6. Children</h2>
<p>The game is not directed at children under 13.</p>
<h2>7. Contact</h2>
<p>Operator: [TBD]　Email: [TBD]</p>`,
    true,
  );
}

function termsEn(): string {
  return page(
    'terms',
    `<h2>1. The service</h2><p>Mahjong currently supports Sichuan Bloody Battle rules. You can play against AI characters or join other people at a friends’ table. Other players can see your nickname, avatar and chat messages.</p>
<h2>2. Coins</h2><p>Coins are free in-game points for entertainment. <b>They cannot be bought with real money, exchanged for cash or anything else, or transferred between players.</b> We may change the coin rules; coins are removed when you delete your account.</p>
<h2>3. Conduct</h2><p>Do not post illegal, sexual, violent, insulting or harassing content, or content that infringes others' rights. We may block messages, restrict chat or suspend accounts that break these rules.</p>
<h2>4. AI-generated content</h2><p>The AI players' lines are generated by AI for entertainment and do not represent our views. Long-press a speech bubble to report anything inappropriate.</p>
<h2>5. Changes</h2><p>We will let you know in the app when these terms change; continuing to play means you accept them.</p>
<p>Operator: [TBD]</p>`,
    true,
  );
}

/** English versions exist for the global build only; the China build is Chinese. */
export function legalPage(name: LegalPage, region: Region, lang: 'zh' | 'en' = 'zh'): string {
  if (lang === 'en' && region === 'global') return name === 'privacy' ? privacyEn() : name === 'terms' ? termsEn() : sdks(region, true);
  return name === 'privacy' ? privacy(region) : name === 'terms' ? terms(region) : sdks(region);
}
