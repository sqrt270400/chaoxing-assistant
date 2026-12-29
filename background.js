// background.js — service worker: DeepSeek 多模态（OpenAI 兼容 chat completions）
const DEFAULT_CFG = {
  baseUrl: 'https://api.deepseek.com',
  apiKey: '',
  model: 'deepseek-flash',
  prompt: '',
  temperature: 0,
  maxTokens: 1024,
  timeoutMs: 120000,
  thinking: false
};

// 内置系统提示词：只有答案，禁止任何推理/解释/步骤/Markdown。
// 优化点（针对答案 A/B/D 漂移）：强制四步内部推演、要求把结果代回选项逐项核对、只输出字母。
const SYSTEM_PROMPT = [
  '你是严谨的阅卷老师，只做一件事：给每道题最终答案。',
  '思路全部在你自己的推理里完成，绝对不要输出推理、解释、步骤、分析、Markdown 或代码块。',
  '做题规则（必须逐条执行）：',
  '1. 先完整读题，看清题目在问什么；图片是题目里的公式/图形/表格/函数图像，必须结合图片读准每个选项。',
  '2. 把每个选项当独立命题，代入原题条件逐个验算，排除错误的；单选只能剩一个，多选把所有正确的都选上。',
  '3. 确认答案字母与选项内容一一对应（不要把选项顺序记错，也不要按位置猜）。',
  '4. 没有把握时，选最符合严格推导的那一项；绝不允许随机猜字母或前后不一致。',
  '输出必须且只能由若干行「第N题：<答案>」组成，第一行就是第1题，最后一行是最后一题，前后不要有任何多余文字。',
  '每行格式严格如下（冒号是中文全角冒号，冒号后直接跟答案，不空格，行尾不换行符以外的符号）：',
  '单选题：第1题：B',
  '多选题：第2题：ABD（字母按 A→Z 排序，连着写，不加逗号/空格）',
  '判断题：第3题：正确  或  第3题：错误（只写这两个词，不写对/错/√/×）',
  '填空题：第4题：<只写答案本身，多个空用分号隔开，如 2;-2;3;-7;-7;-12>',
  '简答题：第5题：<只写最终结论，不写过程>',
  '严禁：英文单词、猜测过程、复述题目、把选项内容当答案、输出任何非「第N题：…」的行。'
].join('\n');

function normalizeBase(url) {
  let u = String(url || DEFAULT_CFG.baseUrl).trim().replace(/\/+$/, '');
  u = u.replace(/\/chat\/completions$/i, '');
  u = u.replace(/\/v1\/v1$/i, '/v1');
  return u;
}

// 从响应 choices[0].message 里取最终答案。content 为主；若只有 reasoning_content 且已结束可兜底。
function pickFinal(m) {
  if (!m) return '';
  return String(m.content || '').trim();
}

// 单次 chat completions 调用，带超时、带错误信息。
// 5xx/429 属于服务端瞬时问题：在这里按指数退避重试（最多 4 次，合计约 17s），
// 401/403/404/400 等参数类错误不重试，直接抛出，避免无意义消耗。
async function callChat(cfg, reqBody, timeoutMs) {
  const maxAttempts = 4;
  for (let attempt = 1; ; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let r;
    try {
      r = await fetch(cfg.baseUrl + '/chat/completions', {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + cfg.apiKey },
        body: JSON.stringify(reqBody)
      });
    } catch (e) {
      clearTimeout(timer);
      const em = (e && e.message) || String(e);
      const isAbort = e && e.name === 'AbortError';
      // 网络层抖动同样可重试（AbortError 是超时，不重试避免拖太久）
      if (!isAbort && attempt < maxAttempts) {
        await sleep(500 * Math.pow(2, attempt));
        continue;
      }
      if (isAbort) throw new Error('请求超时（' + Math.round(timeoutMs / 1000) + ' 秒未返回）');
      throw new Error('网络请求失败（Failed to fetch）：' + cfg.baseUrl + ' 不可达，检查接口地址/网络/代理后重试。' + em);
    }
    clearTimeout(timer);

    if (!r.ok) {
      let detail = '';
      try { detail = ((await r.json()).error || {}).message || ''; } catch (_) {}
      const retryable = r.status === 500 || r.status === 502 || r.status === 503 || r.status === 504 || r.status === 429;
      if (retryable && attempt < maxAttempts) {
        await sleep(500 * Math.pow(2, attempt));
        continue;
      }
      if (r.status === 401 || r.status === 403) throw new Error('HTTP ' + r.status + ' API Key 无效或无权限：' + detail);
      if (r.status === 404) throw new Error('HTTP 404 模型或接口地址不存在（检查 model 与 baseUrl）：' + detail);
      if (retryable) throw new Error('HTTP ' + r.status + ' 服务端暂时不可用（第 ' + attempt + ' 次尝试仍失败）：' + detail + '｜稍后重试或点击按钮再问一次');
      throw new Error('HTTP ' + r.status + ' ' + detail);
    }
    return await r.json();
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Entry point: a single "ask" action. msg = { query, images?: [dataUrl...] }
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'ASK') return;
  (async () => {
    try {
      const { cfg: stored } = await chrome.storage.local.get('cfg');
      // 旧版保存的是 Kimi 配置（moonshot 地址 / kimi- 模型），这里自动纠正到 DeepSeek 默认值
      const s = Object.assign({}, stored || {});
      if (/moonshot\.cn/i.test(String(s.baseUrl || '')) || /^kimi-/i.test(String(s.model || ''))) {
        s.baseUrl = DEFAULT_CFG.baseUrl;
        s.model = DEFAULT_CFG.model;
      }
      const cfg = Object.assign({}, DEFAULT_CFG, s);
      // 设置页没有 temperature 输入框，固定用 0（最确定）；用户仍可手动改 storage 覆盖。
      if (cfg.temperature === undefined || cfg.temperature === null || cfg.temperature === '') cfg.temperature = 0;
      cfg.baseUrl = normalizeBase(cfg.baseUrl);
      if (!cfg.apiKey) throw new Error('未配置 API Key：点浏览器右上角扩展图标 → 配置接口 → 填 DeepSeek API Key 后保存，再刷新页面');
      if (!cfg.model) throw new Error('未配置模型名称：点浏览器右上角扩展图标 → 配置接口 → 填模型后保存，再刷新页面');

      // 用户消息：文字 + 若干题目图片（OpenAI 多模态 content 数组，DeepSeek 官方文档同格式）
      const content = [];
      if (msg.query) content.push({ type: 'text', text: String(msg.query) });
      (msg.images || []).forEach((url) => {
        if (url) content.push({ type: 'image_url', image_url: { url } });
      });
      if (!content.length) throw new Error('没有可发送的内容');

      const body = {
        model: cfg.model,
        messages: [
          { role: 'system', content: cfg.prompt || SYSTEM_PROMPT },
          { role: 'user', content: content.length === 1 && content[0].type === 'text' ? content[0].text : content }
        ],
        max_tokens: Number(cfg.maxTokens) || 1024
      };
      // DeepSeek 思考模式：默认开启，用 thinking:{type:'disabled'} 关闭以获得最快纯答案输出
      if (cfg.thinking === true) body.thinking = { type: 'enabled' };
      else body.thinking = { type: 'disabled' };
      // 非思考模式下采集 temperature（官方：0~2；越低越确定，0 为最稳定）。
      // 思考模式会忽略该参数，所以只在非思考模式传。
      // 之前 body 里没带 temperature，选项 A/B/D 漂移的主因之一。
      if (!cfg.thinking) {
        let t = (cfg.temperature === undefined || cfg.temperature === null || cfg.temperature === '') ? 0 : Number(cfg.temperature);
        if (!isFinite(t)) t = 0;
        if (t < 0) t = 0;
        if (t > 2) t = 2;
        body.temperature = t;
      }

      const cfgTimeout = Number(cfg.timeoutMs) || 120000;
      // 图片可能被服务端判为 unsupported image（HTTP 400）：逐张剔除后重试，而不是整个请求失败
      let data, ch, m, finish, reply, usedModel = cfg.model, usedFinish;
      const droppedImages = [];
      const tryBody = JSON.parse(JSON.stringify(body));
      let lastErr = null;
      for (let attempt = 0; attempt <= (msg.images || []).length; attempt++) {
        try {
          data = await callChat(cfg, tryBody, cfgTimeout);
          ch = data && data.choices && data.choices[0];
          m = ch && ch.message;
          finish = ch && ch.finish_reason;
          reply = pickFinal(m);
          usedFinish = finish;
          lastErr = null;
          break;
        } catch (e) {
          lastErr = e;
          const em = String((e && e.message) || e);
          if (/HTTP 400/.test(em) && /image/i.test(em)) {
            const blocks = tryBody.messages[1].content;
            if (Array.isArray(blocks)) {
              const idx = blocks.findIndex((b) => b.type === 'image_url');
              if (idx >= 0) {
                droppedImages.push(idx);
                blocks.splice(idx, 1);
                if (blocks.length === 1 && blocks[0].type === 'text') tryBody.messages[1].content = blocks[0].text;
                continue;
              }
            }
          }
          throw e;
        }
      }
      if (lastErr) throw lastErr;
      if (droppedImages.length) console.warn('[cx] 丢弃了服务端拒收的图片索引:', droppedImages.join(','));

      // 思考模式被开启或推理耗尽 max_tokens：content 为空且 finish_reason=length → 加大额度重试一次
      if (!reply && finish === 'length') {
        const big = Math.max(4096, Number(cfg.maxTokens) || 0);
        try {
          const d1 = await callChat(cfg, Object.assign({}, body, { max_tokens: big }), Math.min(cfgTimeout, 60000));
          const c1 = d1 && d1.choices && d1.choices[0];
          const t1 = String((c1 && c1.message && c1.message.content) || '').trim();
          if (t1) { reply = t1; usedFinish = c1.finish_reason; }
        } catch (_) {}
      }
      if (!reply && finish === 'length') {
        // 强制关闭思考再重试
        try {
          const d2 = await callChat(cfg, Object.assign({}, body, { thinking: { type: 'disabled' } }), Math.min(cfgTimeout, 60000));
          const c2 = d2 && d2.choices && d2.choices[0];
          const t2 = String((c2 && c2.message && c2.message.content) || '').trim();
          if (t2) { reply = t2; usedFinish = c2.finish_reason; }
        } catch (_) {}
      }
      if (!reply) {
        const tail = String((m && m.reasoning_content) || '').slice(-160).replace(/\s+/g, ' ');
        throw new Error('响应中未包含最终答案（finish_reason=' + finish + '）' +
          (tail ? '｜推理末尾：' + tail : '') + '。可调大 max_tokens 或关闭思考模式');
      }
      sendResponse({ ok: true, reply, truncated: usedFinish === 'length', modelUsed: usedModel });
    } catch (e) {
      sendResponse({ ok: false, error: (e && e.message) || String(e) });
    }
  })();
  return true;
});
