# 做题助手 · DeepSeek（Edge MV3）

## 免责声明

本项目为个人学习、研究与技术交流用途的开源工具，不附带任何明示或默示的担保，包括但不限于适销性、特定用途适用性及不侵权的担保。

- **使用风险自负**：因使用、误用或无法使用本扩展而导致的任何直接、间接、附带、特殊或后果性损失（包括但不限于成绩、账号、数据、设备或法律方面的影响），作者不承担任何责任。
- **请遵守所在机构的做题规则与相关法律法规**：本工具不鼓励也不支持任何形式的学术不端或违规作弊行为；使用者应自行确认其使用场景符合所在学校、课程教师的要求以及当地法律。使用本扩展即表示你已理解并接受这一点。
- **第三方服务**：本扩展会调用 DeepSeek 对外开放的 API，模型输出由第三方服务提供，可能存在不准确、过时或错误的内容，作者不对其准确性、可用性或费用负责；调用产生的 token 费用由使用者自行承担。请始终自行核对答案。
- **数据与凭据**：API Key 仅保存在本机浏览器 `chrome.storage.local` 中，不会上传到作者服务器；请妥善保管自己的 Key，勿在公共设备上保存配置。
- **兼容性**：学习通页面结构与模型接口可能随时变化，本扩展不保证在所有账号、课程或题型下均可用。
- **许可**：本项目仅供学习参考；如你fork或二次分发，请保留本声明，并自行承担相应责任。

如果你不同意以上任何一条，请勿安装或使用本扩展。

## 触发按钮

打开做题页面后，页面右侧只有一个极小的半透明「提问」按钮。点一下：抓本页题目（文字 + 题目里的图片/公式）→ 发 DeepSeek 多模态模型 → 选择题/多选题/判断题自动点选对应选项，填空题/简答题自动写入答题框。全程不弹任何提示或红字。

## 安装（Edge 开发者模式）

1. 打开 `edge://extensions/`，打开左下角 **开发者模式**。
2. 点 **加载解压缩的扩展**，选择本目录 `chaoxing`（含 `manifest.json`）。
3. 加载后列表里出现 **做题助手**（图标 16/48/128）。

## 配置接口

1. 点浏览器工具栏的扩展图标（拼图图标 → 做题助手）。
2. 点 **配置接口**，打开配置页。
3. 填写：

| 字段 | 填什么 |
|---|---|
| 接口 Base URL | `https://api.deepseek.com`（自动补 `/chat/completions`，填 `.../v1` 也能识别） |
| API Key | DeepSeek 开放平台申请的 key（`sk-...`） |
| 模型 | `deepseek-flash`（多模态，可识图） |
| 开启思考模式 | 默认不勾选（关闭思考、最快）；勾选后更慢但更准 |

4. 点 **保存**，下方显示「已保存：模型 deepseek-flash（Key N 位）」。
5. 回到做题页，刷新页面后生效。


## 使用

1. 打开学习通的做题/答题页面（`mooc1.chaoxing.com/exam-ans/...` 等），登录着即可。
2. 页面右侧中上位置有一个竖着的小白条按钮（约 14×24 像素，很淡，鼠标移上去会变蓝）。点它。
3. 按钮随即禁用（变淡，不可再点）；开始「抓题 → 抓图 → 请求 DeepSeek」。

| 题型 | 行为 |
|---|---|
| 单选题 | 按模型返回的字母，自动点选对应的 `.answerBg` 选项（`.num_option` 出现 `check_answer` 即选中） |
| 多选题 | 逐个点选所有正确字母；会自动避开已选项，避免被再点一次取消 |
| 判断题 | 模型返回「正确/错误」或 `A/B` 都按「对/错」映射到页面对应选项 |
| 填空题（含多空） | 每个空逐个写入 UEditor / textarea / input；多空答案按 `;` 或换行拆开，按顺序填入 |
| 简答题 | 写入对应编辑框（UEditor iframe 的 body + 同步隐藏 textarea） |

4. 收到回复并处理完后，按钮自动恢复可点击；**不显示任何答案文字、提示、红字**。
5. 30 秒内没收到回复：静默放弃，按钮自动恢复可点，可再次点击重试。等待期间重复点击无效。

按钮外观：默认透明字、半透明白底圆角左边，`opacity .35`，hover 时变蓝底蓝边。

## 常见问题

- **点了没反应**：确认扩展已「重新加载」并 `Ctrl+F5` 刷新做题页；按钮在页面右侧中部，是一根很细的小白条。
- **没自动选中**：看做题页 Console 的 `[cx]` 日志。正常情况下只有 `抓题 N 道，图片 M 张，开始请求 DeepSeek…`、`收到回复，长度 …`、`结果摘要: A | rawReply: "第1题：A"`。出现 `[cx] 未定位` 或 `[cx] 回读仍不对` 才代表页面结构不同，把那一行发来即可适配。
- **报 401/403**：API Key 无效；**404**：模型名或 Base URL 错；**400**：看返回 message（如模型不支持图片）。
- **HTTP 500**：DeepSeek 服务端瞬时故障，后台会自动重试 4 次；仍失败会在 Console 看到 `HTTP 500 …第 4 次尝试仍失败`，等几秒再点按钮即可。
- **答案在 A/D 之间飘**：同一题每次点击都会重新请求一次模型，结果可能不同。要固定答案可勾选「开启思考模式」或提高 `max_tokens`。当前版本已传 `temperature: 0` 降低随机性。
- **收不到图片/图片是 http 被拦**：`Mixed Content` 是页面里图片是 `http://` 导致，扩展已先尝试 https 再抓。

## 工作原理（简）

```
content.js（页面内）
  collectQuestions()      抓 div.questionLi，取题干 + .answerBg 选项 + 题型
  collectQuestionImages() 抓题目里的 <img>（formula/题图），限制每张/总量并带超时
  askDeepSeek()           chrome.runtime.sendMessage({type:'ASK', query, images})
  splitReply()            按「第N题：…」拆回包
  pickByAnswer() / fillAnswer()  选择题点选 / 填空白写框
background.js（service worker）
  onMessage 'ASK'         chrome.storage.local.cfg → POST {baseUrl}/chat/completions
                          带 thinking:{type:'disabled'|'enabled'}、temperature:0、max_tokens
                          5xx/429 指数退避重试；400 且含 image 时逐张剔除图片重试
```

## 文件

- `manifest.json` — MV3；`permissions: ["storage"]`；`host_permissions: ["<all_urls>"]`；content_scripts 注入 `*.chaoxing.com / *.xuexitong.com / *.edu.cn / *.chaoxing.cn / *.chaoxing.net`，`all_frames: true`，`run_at: document_idle`。
- `background.js` — 读配置、调用 DeepSeek 多模态接口、重试与超时；系统提示词要求只输出「第N题：答案」。
- `content.js` — 抓题、抓图、请求、拆包、自动点选/写框、浮窗按钮。
- `popup.html` / `popup.js` — 扩展图标弹窗：显示已配置模型 + 「配置接口」按钮。
- `options.html` / `options.js` — 配置页（Base URL / API Key / 模型 / 思考模式 / 保存）。
- `icons/` — `icon16.png`、`icon48.png`、`icon128.png`。

## 权限说明

- `storage`：保存配置（含 API Key，仅存在本机 Edge 的 `chrome.storage.local`）。
- `<all_urls>`：让 content script 在任意学习通域名/端口与图片 CDN 上抓题和跨域取图；不向这些站点回传任何东西。唯一对外请求是你在配置页填写的 DeepSeek 接口地址。
- 抓到的题目文字与图片只发给配置的模型接口，扩展不保存题目内容。

