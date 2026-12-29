// content.js — 做题助手：抓题 → 调 DeepSeek（含图片）→ 自动点选/填入
(() => {
  try { document.documentElement.setAttribute('data-cxh', '1'); } catch (_) {}
  if (window.__cxExamHelperLoaded) return;
  window.__cxExamHelperLoaded = true;

  const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

  // ---------- 1. 抓题 ----------
  function cleanText(s) {
    return (s || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function cleanStem(s) {
    let t = cleanText(s);
    t = t.replace(/^[【\[]\s*(单选|多选|判断|填空|简答|论述|名词解释|计算)?题?\s*[】\]]\s*/g, '');
    t = t.replace(/^[（(]\s*[0-9.]+\s*分\s*[)）]\s*/g, '');
    t = t.replace(/^\s*\d+\s*[.、．]\s*/, '');
    return t.trim();
  }

  function isVisible(el) {
    if (!el) return false;
    if (el.offsetWidth || el.offsetHeight || el.getClientRects().length) return true;
    const style = (el.ownerDocument && el.ownerDocument.defaultView) ? el.ownerDocument.defaultView.getComputedStyle(el) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    return true;
  }

  // 学习通做题页：div.questionLi (含 id=sigleQuestionDiv_<id>, data=<id>)
  function collectQuestions() {
    const boxes = Array.from(document.querySelectorAll('div.questionLi, .questionLi, .TiMu.questionLi'));
    const out = [];
    const seen = new Set();
    boxes.forEach((box) => {
      const key = box.id || box.getAttribute('data') || '';
      if (key && seen.has(key)) return;
      if (key) seen.add(key);
      const stem = extractStem(box);
      // 题干是图片/公式渲染时 innerText 可能为空：只要容器内有 img 或公式容器就保留
      const hasImg = !!box.querySelector('img, [style*="background-image"], .katex, .MathJax, mjx-container, .math, .formula');
      if (!stem && !hasImg) return;
      const options = extractOptions(box);
      const type = detectType(box, stem, options);
      out.push({ node: box, stem: stem || '（题干图片，见附图）', options, type });
    });
    return out;
  }

  // 题干：克隆后移除编号/分数/选项区，只留文字
  function extractStem(box) {
    const clone = box.cloneNode(true);
    clone.querySelectorAll('.qnoRow, .colorShallow, .mark_score, .mark_fid, .answerBn, .answerList, .optionList, .options, .ansList, .optionListLi').forEach((x) => x.remove());
    const h3 = clone.querySelector('h3.mark_name, .mark_name, .Zy_TItle');
    let raw = h3 ? h3.innerText : '';
    if (!raw) raw = (clone.innerText || '').split('\n')[0] || '';
    let stem = cleanStem(raw);
    // 题干是图片（无文字）：没有文字就是空串，但题仍要被抓出来 → 给个占位，图片靠 collectQuestionImages 一起发
    if (!stem && h3) {
      const hasImg = !!(box.querySelector('h3.mark_name img, .mark_name img, .Zy_TItle img, .stem_answer img, .mark_name [style*="background-image"]'));
      if (hasImg) stem = '（题干图片，见附图）';
    }
    return stem;
  }

  // 选项节点：优先使用学习通做题页的 .answerBg 行；避免把 <li> 里的按钮/标签当成选项
  function getOptionNodes(box) {
    if (!box) return [];
    const direct = Array.from(box.querySelectorAll('.answerBg'));
    if (direct.length >= 2) {
      // 只保留最外层 .answerBg，去掉嵌套
      const cleaned = direct.filter((n) => !direct.some((m) => m !== n && n.contains(m)));
      // 过滤掉明显是按钮/提交区的 answerBg（没有选项字母且文本很短）
      const scored = cleaned.filter((n) => cleanText(n.innerText || n.textContent || '').length > 0);
      if (scored.length >= 2) return markOptions(scored);
    }
    const sels = ['.answerBg', '.answerList li', '.answerListLi', '.optionList li', '.optionListLi', '.optionList .option',
      'ul.Zy_ulTop > li', 'ul.Zy_ulTop li', '.answerList .option', '.option-item', '.optionItem', '.options .option', '.options li',
      'ul li', 'ol li', '.after', '.option', 'dd', 'label'];
    for (const sel of sels) {
      let cand;
      try { cand = Array.from(box.querySelectorAll(sel)); } catch (_) { continue; }
      if (!cand.length) continue;
      const cleaned = cand.filter((n) => !cand.some((m) => m !== n && n.contains(m)));
      if (cleaned.length >= 2) return markOptions(cleaned);
    }
    const lis = Array.from(box.querySelectorAll('li'));
    const cleaned = lis.filter((n) => !lis.some((m) => m !== n && n.contains(m)));
    return cleaned.length >= 2 ? markOptions(cleaned) : [];
  }

  function markOptions(nodes) {
    nodes.forEach((n) => { try { n.setAttribute('data-cxh-opt', '1'); } catch (_) {} });
    return nodes;
  }

  // 选项文本清洗：去掉 A./A、/(A) 这类前缀，保留数学公式原样
  function normalizeOptionText(s) {
    let t = cleanText(s);
    t = t.replace(/^[（(]\s*[A-H]\s*[)）]\s*/, '');
    t = t.replace(/^[A-H]\s*[.、．:：)）]\s*/, '');
    t = t.replace(/^[A-H]\s+/, '');
    t = t.replace(/^[☐○□√×✔✗]+[\s.:：、]*/, '');
    return t.trim();
  }

  // 从节点文本取选项字母：先看 .num_option 的 data/文本，再看行首 A./A、/A:；公式开头的 $ 不当作字母
  function optionLetter(node, idx) {
    try {
      const sp = node.querySelector && node.querySelector('[class*="num_option"], .num_option');
      if (sp) {
        // data 属性优先；没有则读 span 文本（可能是 A. / A、 / (A)）
        let v = '';
        try { v = String(sp.getAttribute && (sp.getAttribute('data') || sp.getAttribute('data-value') || '')).trim(); } catch (_) {}
        if (!v) v = String(sp.textContent || sp.innerText || '').trim();
        const m = v.toUpperCase().match(/^\(?([A-H])\)?(?![A-Z_])/);
        if (m) return m[1];
      }
    } catch (_) {}
    // 再从选项节点自身文本开头找字母，允许空白、括号、点号、顿号、冒号、右括号
    const t = String(node.innerText || node.textContent || '').replace(/^[\s\u00a0]+/, '');
    const m = t.match(/^\(?([A-H])\)?\s*[.．、:：)）]\s*/);
    if (m) return m[1];
    // 有些页面把字母放在单独的 <i>/<b>/<em> 或 title 属性里
    try {
      const sp = node.querySelector && node.querySelector('[class*="num_option"], .num_option, .option-letter, .letter, i, b, em');
      const v = sp ? String(sp.getAttribute && (sp.getAttribute('data') || '') || sp.textContent || '').trim() : '';
      const mm = v.toUpperCase().match(/^\(?([A-H])\)?(?![A-Z_])/);
      if (mm) return mm[1];
    } catch (_) {}
    return undefined;
  }

  // 选项节点文本：取 .num_option 之后的真实选项内容（KaTeX 会渲染成 node 而非纯文本，innerText 可能为空或重复）
  function optionText(node) {
    if (!node) return '';
    let t = '';
    try {
      const sp = node.querySelector && node.querySelector('[class*="num_option"], .num_option');
      if (sp) {
        // 选项内容通常是 num_option 之后的兄弟节点（span/div/公式容器）
        let cur = sp.nextElementSibling || sp.nextSibling;
        let guard = 0;
        while (cur && guard++ < 6) {
          const s = String(cur.innerText || cur.textContent || '').trim();
          if (s) { t = s; break; }
          cur = cur.nextElementSibling || cur.nextSibling;
        }
      }
    } catch (_) {}
    if (!t) t = String(node.innerText || node.textContent || '');
    // 去掉 KaTeX 的 MathML 注释、重复空白；只保留一行
    t = t.replace(/[\u200b-\u200d\ufeff]/g, '');
    return normalizeOptionText(t);
  }

  function extractOptions(box) {
    return getOptionNodes(box).map((n) => {
      let t = optionText(n);
      // 选项是图片（无文字）：用占位文本，图片会走 collectQuestionImages 一起发
      if (!t && n.querySelector && n.querySelector('img, [style*="background-image"], canvas, svg')) {
        const letter = optionLetter(n) || '';
        t = '（图片选项' + (letter ? ' ' + letter : '') + '）';
      }
      return t;
    }).filter(Boolean);
  }

  // ---------- 1b. 选项节点与点选 ----------
  // 复用 getOptionNodes 找出的答案节点，按序号给出可点击的 (node, input)
  function getChoiceTargets(box) {
    const nodes = getOptionNodes(box);
    return nodes.map((node, i) => {
      const input = node.matches && node.matches('input') ? node
        : (node.querySelector ? node.querySelector('input[type=radio], input[type=checkbox]') : null);
      // 候选节点上取不到字母（公式选项常见）时，按位置兜底为 A/B/C/D，保证 selectedLetters / 答案回读永远有字母可用
      const letter = optionLetter(node, i) || LETTERS[i];
      return { i, node, input, text: optionText(node), letter };
    });
  }

  // 兜底选择器：直接按选项字母（A/B/C/D）或文本定位可点击元素
  function emergencyTargets(box) {
    const out = [];
    const seen = new Set();
    const all = Array.from(box.querySelectorAll('div.answerBg, ul.Zy_ulTop > li, ul.Zy_ulTop li, li, label, .option, .answerListLi'));
    all.forEach((n) => {
      if (seen.has(n)) return;
      if (out.some((x) => x.contains(n))) return; // 跳过后代
      const txt = normalizeOptionText(n.innerText || n.textContent || '');
      const m = String(n.innerText || n.textContent || '').trim().match(/^([A-H])[\.、．\s]/);
      if (!m && !txt) return;
      // 只保留看起来像选项的：单字母前缀或很短
      if (m || txt.length <= 24) { seen.add(n); out.push(n); }
    });
    return out;
  }

  // 点中第 i 个选项：容器(含 answerBg) + 字母 span + 底层 input 三路都点
  function clickOption(it) {
    const node = it.node || it.input;
    if (!node) return false;
    // 已选中就不要重复点：学习通 addChoice 是 toggle（给 .num_option 加/去 check_answer），
    // 重复调用会把刚选中的又取消掉。
    const already = (typeof isOptionSelected === 'function') && isOptionSelected(it);
    if (already) return true;
    // 只点一次：学习通把 onclick="addChoice(this)" 绑在 .answerBg 这一层，span 不带处理器；
    // 对 div 和 span 都调用 click 会触发两次 addChoice → 选上又立刻取消。先点容器，检查是否生效，没生效才点 span。
    try { node.click(); } catch (_) {}
    let ok = (typeof isOptionSelected === 'function') && isOptionSelected(it);
    if (!ok && node.querySelector) {
      try {
        const span = node.querySelector('.num_option, [class*="num_option"]');
        if (span && span !== node) span.click();
      } catch (_) {}
    }
    if (it.input) {
      try { if (!it.input.checked) it.input.click(); } catch (_) {}
      if (!it.input.checked) {
        try {
          it.input.checked = true;
          it.input.dispatchEvent(new Event('input', { bubbles: true }));
          it.input.dispatchEvent(new Event('change', { bubbles: true }));
        } catch (_) {}
      }
    }
    return true;
  }

  // 选中态判断（单选项）：返回该选项是否处于选中态
  function isOptionSelected(t) {
    const n = t.node;
    if (t.input && t.input.checked) return true;
    if (!n) return false;
    const cls = String(n.className || '');
    if (/(^|\s)(cur|selected|active|on|checked|current|choose|blueBg|check_answer_bg|check_answer)(\s|$)/i.test(cls)) return true;
    // 学习通做题页实际标记：addChoice 给选项里的 <span class="num_option"> 加上 check_answer
    if (n.querySelector && n.querySelector('.check_answer, [class*="check_answer"]')) return true;
    const childOn = n.querySelector && n.querySelector('.on, .cur, .selected, .check, .checked, [class*="check"], [class*="cur"], input:checked');
    if (childOn) return true;
    const st = String((n.getAttribute && n.getAttribute('style')) || '');
    if (/(blue|#2f|rgb\(\s*3[0-9]|rgb\(\s*[0-9]{1,2},\s*1[0-9]{2})/i.test(st) && /background|border/i.test(st)) return true;
    return false;
  }

  // 所有已选中的选项字母（用于回读校验：单选应只有答案那一项，多选应等于答案集合）
  function selectedLetters(q) {
    try {
      return getChoiceTargets(q.node).filter(isOptionSelected).map((t) => t.letter).filter(Boolean);
    } catch (_) { return []; }
  }

  // 回读判断：选项是否处于选中态。超星（addChoice）选中项是给 .answerBg 加样式类「cur / check_answer_bg」或让子 span 变成 on；不同页面略有不同，统一用多路判断。
  function optionLooksSelected(q) {
    try { return getChoiceTargets(q.node).some(isOptionSelected); } catch (_) { return false; }
  }

  // 按答案文本（'A' / 'AC' / '正确'）选上对应选项；getOptionNodes 找不到时走兜底选择器
  function pickByAnswer(q, ans) {
    const box = q.node;
    let targets = getChoiceTargets(box);
    if (!targets.length) {
      const nodes = emergencyTargets(box);
      targets = nodes.map((node, i) => ({ i, node, input: null, text: optionText(node), letter: optionLetter(node, i) }));
    }
    const a = String(ans || '').trim().toUpperCase();
    if (q.type === 'judge') {
      // 单选题式答案 A/B 也映射：A=对、B=错（页面选项常是「A 对 / B 错」）
      const yes = /对|正确|√|^T$|TRUE|^是$|^A$/.test(a) || /^选?\s*A$/.test(a) || /A\s*对/.test(a);
      const no = /错|×|^F$|FALSE|^否$|^B$/.test(a) || /^选?\s*B$/.test(a) || /B\s*错/.test(a);
      // 若页面选项本身就是「A 对」「B 错」，按字母直接取对应项
      const letter = a.replace(/[^A-H]/g, '');
      if (/^[A-H]$/.test(letter)) {
        const byLetter = targets.find((t) => t.letter === letter);
        if (byLetter) return clickOption(byLetter);
        const idx = LETTERS.indexOf(letter);
        if (idx >= 0 && idx < targets.length) return clickOption(targets[idx]);
      }
      const byText = targets.findIndex((it) => {
        const tx = String(it.text || '').replace(/\s/g, '').toUpperCase();
        if (yes && /^(对|正确|是|√|T|TRUE|对的|正确的|A对|对A)$/.test(tx)) return true;
        if (no && /^(错|错误|否|×|F|FALSE|错的|错误的|B错|错B)$/.test(tx)) return true;
        return false;
      });
      if (byText >= 0) return clickOption(targets[byText]);
      const idx = yes ? 0 : (no ? 1 : -1);
      if (idx >= 0 && idx < targets.length) return clickOption(targets[idx]);
      return false;
    }
    // 重点：先按选项字母精准定位；没有字母的选项（公式题常见）按位置（A=0,B=1,C=2,D=3）兜底
    const pool = LETTERS.slice(0, targets.length).split('');
    // 答案可能是 'A'、'AC'、'ABD'，也可能带前缀「答案：B」——统一抽 A-H 字母
    let letters = [...new Set((a.replace(/[^A-H]/g, '').match(/[A-H]/g) || []).filter((l) => pool.includes(l)))];
    // 若抽不到字母（模型回的是选项原文/半截英文/公式），改用选项文本相似度找
    if (!letters.length) {
      const optTexts = targets.map((t) => t.text);
      const g = guessLetterFromText(a, optTexts);
      if (g) letters = [g];
    }
    if (!letters.length) return false;
    // 如果 targets 完全没有 letter（所有题都是无字母公式选项），直接按位置池兜底
    const anyLetter = targets.some((t) => t.letter);
    if (!anyLetter) {
      if (q.type === 'multiple') {
        let hit = false;
        letters.forEach((l) => { const it = targets[pool.indexOf(l)]; if (it) { clickOption(it); hit = true; } });
        return hit;
      }
      const it = targets[pool.indexOf(letters[0])];
      return it ? clickOption(it) : false;
    }
    if (q.type === 'multiple') {
      let hit = false;
      letters.forEach((l) => {
        const it = targets.find((t) => t.letter === l) || targets[pool.indexOf(l)];
        if (it) { clickOption(it); hit = true; }
      });
      return hit;
    }
    const first = letters[0];
    const it = targets.find((t) => t.letter === first) || targets[pool.indexOf(first)];
    return it ? clickOption(it) : false;
  }

  // 题型：关键词 → 表单元素类型 → 选项数量兜底
  function detectType(box, stem, options) {
    const head = cleanText(String(stem || '') + ' ' + (box.querySelector('.mark_name, .Zy_TItle') || {}).innerText).slice(0, 120);
    if (/多选题|多选|多项选择/.test(head)) return 'multiple';
    if (/判断题|判断/.test(head)) return 'judge';
    if (/填空题|填空/.test(head)) return 'fill';
    if (/简答题|简答|论述|名词解释|计算题|材料题|分析题/.test(head)) return 'short';
    if (/单选题|单选|单项选择/.test(head)) return 'single';
    // 学习通做题页常见：div.answerBg.singleoption / .multioption / .judgeoption
    const cls = cleanText(Array.from(box.querySelectorAll('.answerBg')).map((n) => n.className || '').join(' '));
    if (/multi|多选/i.test(cls)) return 'multiple';
    if (/judge|判断/i.test(cls)) return 'judge';
    if (/single|单选/i.test(cls)) return 'single';
    if (box.querySelector('input[type=checkbox]')) return 'multiple';
    if (box.querySelector('input[type=radio]')) return 'single';
    if (box.querySelector('.edui-editor, textarea, [contenteditable="true"]')) return 'short';
    if (options.length === 2 && options.every((o) => /^(对|错|正确|错误|是|否|√|×|T|F)$/i.test(o))) return 'judge';
    if (options.length >= 2) return 'single';
    return 'short';
  }

  // ---------- 2. 图片抓取 ----------
  // 关键：图片抓取必须带「每张最多 X 秒超时」，否则某个跨域图片卡在 fetch 上会让整个 runAsk 永远不返回。
  const IMG_FETCH_TIMEOUT_MS = 6000;
  const IMG_LOAD_TIMEOUT_MS = 6000;
  const TOTAL_IMG_BUDGET_MS = 12000;

  function withTimeout(promise, ms, fallback) {
    return new Promise((resolve) => {
      let done = false;
      const t = setTimeout(() => { if (!done) { done = true; resolve(fallback); } }, ms);
      Promise.resolve(promise).then((v) => {
        if (done) return;
        done = true; clearTimeout(t); resolve(v);
      }, () => {
        if (done) return;
        done = true; clearTimeout(t); resolve(fallback);
      });
    });
  }

  function isQuestionImageEl(el) {
    if (!el || el.tagName !== 'IMG') return false;
    const src = el.getAttribute('src') || el.getAttribute('data-src') || '';
    if (!src) return false;
    // 只接受位图：svg（图标/公式矢量）转成 data URL 后 DeepSeek 拒绝，渲染成 canvas 也常是空白
    if (/\.svg(\?|#|$)/i.test(src) || /^data:image\/svg/i.test(src)) return false;
    const w = el.naturalWidth || el.width || parseInt(el.getAttribute('width'), 10) || 0;
    const h = el.naturalHeight || el.height || parseInt(el.getAttribute('height'), 10) || 0;
    if (w && w < 32 && h && h < 32) return false;
    if (w && h && (w < 24 || h < 24)) return false;
    const cls = String(el.className || '');
    if (/avatar|icon|logo|emoji|face/i.test(cls)) return false;
    return true;
  }

  // fetch 带超时；失败返回 null，交给 canvas 兜底
  // 注意：不能用 credentials:'include' —— p.ananas.chaoxing.com 返回 Access-Control-Allow-Origin:* ，
  // 带 cookies 会被 CORS 直接拒绝（用户控制台里就是这条）。题目图片是公开 CDN 资源，匿名 GET 即可。
  async function fetchAsDataURL(src, ms) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), ms || IMG_FETCH_TIMEOUT_MS);
      let r;
      try {
        r = await fetch(src, { credentials: 'omit', signal: ctrl.signal });
      } finally { clearTimeout(timer); }
      if (!r.ok) return null;
      return await validImageDataURL(await r.blob());
    } catch (_) { return null; }
  }

  // 校验并规范化一张图片：必须是浏览器能解码的真图片（非 SVG/非空/非损坏），统一转成 JPEG。
  // DeepSeek 只接受 JPEG/PNG/GIF/WebP，且 foreignObject 生成的图常常是空白的，这里逐张校验。
  function validImageDataURL(blob) {
    return new Promise((resolve) => {
      let blobUrl = '';
      try { blobUrl = URL.createObjectURL(blob); } catch (_) {}
      const img = new Image();
      let settled = false;
      const finish = (out) => { if (settled) return; settled = true; try { URL.revokeObjectURL(blobUrl); } catch (_) {} resolve(out); };
      img.onload = () => {
        try {
          const w = img.naturalWidth, h = img.naturalHeight;
          if (!w || !h || w < 8 || h < 8) return finish(null);
          const max = 1280;
          const k = Math.min(1, max / Math.max(w, h));
          const cw = Math.round(w * k), ch = Math.round(h * k);
          const c = document.createElement('canvas');
          c.width = cw; c.height = ch;
          const ctx = c.getContext('2d');
          if (!ctx) return finish(null);
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch);
          ctx.drawImage(img, 0, 0, cw, ch);
          const out = c.toDataURL('image/jpeg', 0.82);
          if (!out || out.length < 800) return finish(null);
          finish(out);
        } catch (_) { finish(null); }
      };
      img.onerror = () => finish(null);
      if (blobUrl) img.src = blobUrl;
      else {
        try { const fr = new FileReader(); fr.onload = () => { img.src = String(fr.result || ''); }; fr.onerror = () => finish(null); fr.readAsDataURL(blob); } catch (_) { finish(null); }
      }
      setTimeout(() => finish(null), 5000);
    });
  }

  async function imgToDataURL(src) {
    if (!src) return null;
    if (src.startsWith('data:')) return src;
    // 混合内容：https 页面里请求 http 资源会被浏览器直接拦（Mixed Content），先尝试升级为 https
    let httpsSrc = src;
    if (/^http:\/\//i.test(src)) {
      const cand = src.replace(/^http:\/\//i, 'https://');
      const viaHttps = await withTimeout(canvasFromSrc(cand), IMG_LOAD_TIMEOUT_MS + 800, null)
        || await withTimeout(fetchAsDataURL(cand, IMG_FETCH_TIMEOUT_MS), IMG_FETCH_TIMEOUT_MS + 800, null);
      if (viaHttps) return viaHttps;
    }
    // 0) 图片已成功在页面里渲染过：直接画到 canvas（同源无 CORS 问题，也能拿到被页面脚本注入的图）
    const viaCanvasOrig = await withTimeout(canvasFromSrc(httpsSrc), IMG_LOAD_TIMEOUT_MS + 800, null);
    if (viaCanvasOrig) return viaCanvasOrig;
    // 1) fetch（匿名、带超时），校验解码后再用
    const viaFetch = await withTimeout(fetchAsDataURL(httpsSrc, IMG_FETCH_TIMEOUT_MS), IMG_FETCH_TIMEOUT_MS + 800, null);
    if (viaFetch) return viaFetch;
    // 2) canvas + crossOrigin 兜底
    return await withTimeout(canvasToDataURL(httpsSrc), IMG_LOAD_TIMEOUT_MS + 800, null);
  }

  // 用页面里的 <img> 原始元素画 canvas（不带 crossOrigin，若图未污染 canvas 就能直接导出）
  function canvasFromSrc(src) {
    return new Promise((resolve) => {
      try {
        const list = Array.from(document.images || []);
        const el = list.find((im) => (im.currentSrc || im.src || '') === src) || null;
        if (el && el.complete && el.naturalWidth) {
          try {
            const max = 1280; let w = el.naturalWidth, h = el.naturalHeight;
            const k = Math.min(1, max / Math.max(w, h)); w = Math.round(w * k); h = Math.round(h * k);
            const c = document.createElement('canvas'); c.width = w; c.height = h;
            const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
            ctx.drawImage(el, 0, 0, w, h);
            const out = c.toDataURL('image/jpeg', 0.82);
            if (out && out.length > 800) return resolve(out);
          } catch (_) {}
        }
        resolve(null);
      } catch (_) { resolve(null); }
    });
  }

  function blobToDataURL(blob) {
    return new Promise((resolve) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => resolve(null);
      fr.readAsDataURL(blob);
    });
  }

  function canvasToDataURL(src) {
    return new Promise((resolve) => {
      try {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        let settled = false;
        const done = () => {
          if (settled) return; settled = true;
          try {
            const max = 1280;
            let w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
            if (!w || !h) return resolve(null);
            const k = Math.min(1, max / Math.max(w, h));
            w = Math.round(w * k); h = Math.round(h * k);
            const c = document.createElement('canvas');
            c.width = w; c.height = h;
            const ctx = c.getContext('2d');
            ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            const out = c.toDataURL('image/jpeg', 0.82);
            resolve(out && out.length > 800 ? out : null);
          } catch (_) { resolve(null); }
        };
        img.onload = done;
        img.onerror = () => { if (!settled) { settled = true; resolve(null); } };
        img.src = src;
        if (img.complete && img.naturalWidth) done();
        setTimeout(() => { if (!settled) { settled = true; resolve(null); } }, IMG_LOAD_TIMEOUT_MS);
      } catch (_) { resolve(null); }
    });
  }

  function collectQuestionImageEls(box) {
    const els = Array.from(box.querySelectorAll('img')).filter(isQuestionImageEl);
    box.querySelectorAll('[style*="background-image"]').forEach((el) => {
      if (el.offsetWidth === 20 && el.offsetHeight === 20) return;
      els.push(el);
    });
    return els;
  }

  // 把整道题容器渲染成图片（用于题干/选项是图片、canvas、iframe 等拿不到 img 的情况）。
  // 优先用 SVG foreignObject 方式（同源、无外部依赖）；失败返回 null。
  async function captureElement(el) {
    try {
      const rect = el.getBoundingClientRect();
      if (!rect || rect.width < 10 || rect.height < 10) return null;
      const w = Math.min(1600, Math.ceil(rect.width));
      const h = Math.min(4000, Math.ceil(rect.height));
      const clone = el.cloneNode(true);
      const wrap = document.createElement('div');
      wrap.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
      wrap.style.cssText = 'width:' + w + 'px;height:' + h + 'px;overflow:hidden;background:#fff;font:14px/1.5 "Microsoft YaHei",sans-serif;';
      wrap.appendChild(clone);
      const xml = new XMLSerializer().serializeToString(wrap);
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '"><foreignObject width="100%" height="100%">' + xml + '</foreignObject></svg>';
      const img = new Image();
      const b64 = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = b64; });
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const out = c.toDataURL('image/jpeg', 0.85);
      return out && out.length > 1200 ? out : null;
    } catch (_) { return null; }
  }

  // 返回 [{q: 题号(1-based), url: dataURL}]，按题目顺序；每题最多 3 张、整卷最多 8 张。
  // 整卷总预算 TOTAL_IMG_BUDGET_MS：超出后不再抓图，直接返回已抓到的，避免「点了按钮很久不返回」。
  async function collectQuestionImages(qs) {
    const out = [];
    let total = 0;
    const deadline = Date.now() + TOTAL_IMG_BUDGET_MS;
    for (let i = 0; i < qs.length; i++) {
      if (Date.now() > deadline) break;
      const els = collectQuestionImageEls(qs[i].node);
      let n = 0;
      for (const el of els) {
        if (n >= 3 || total >= 8 || Date.now() > deadline) break;
        let src = '';
        if (el.tagName === 'IMG') {
          src = el.getAttribute('src') || el.getAttribute('data-src') || '';
        } else {
          const m = String(el.getAttribute('style') || '').match(/url\(["']?([^"')]+)["']?\)/);
          if (!m) continue;
          src = m[1];
        }
        if (!src) continue;
        if (/\.svg(\?|#|$)/i.test(src)) continue;
        const url = await imgToDataURL(src);
        if (url) { out.push({ q: i + 1, url }); n++; total++; }
      }
      // 兜底：题干是图片但 <img> 在 iframe / canvas / 特殊容器里抓不到时，把整题容器渲染成图片一起发
      if (!n && Date.now() < deadline) {
        try {
          const shot = await withTimeout(captureElement(qs[i].node), 4000, null);
          if (shot) { out.push({ q: i + 1, url: shot }); n++; total++; }
        } catch (_) {}
      }
    }
    return out;
  }

  // ---------- 3. 写答案（填空/简答）----------
  // 统计这道题有几个空：多空填空题每个空是一个独立的 UEditor（或 input/textarea）。
  function countBlanks(box) {
    if (!box) return 0;
    try {
      const editors = box.querySelectorAll('.edui-editor');
      if (editors.length > 0) return editors.length;
      const tas = box.querySelectorAll('textarea');
      if (tas.length > 0) return tas.length;
      const ce = box.querySelectorAll('[contenteditable="true"]');
      if (ce.length > 0) return ce.length;
      const ins = box.querySelectorAll('input[type=text],input:not([type])');
      if (ins.length > 0) return ins.length;
    } catch (_) {}
    return 0;
  }

  // 把一组答案写进一个 UEditor（iframe 的 body + 同步 textarea）
  function setEditorValue(ed, text) {
    let done = false;
    try {
      const ue = ed.querySelector('iframe');
      if (ue) {
        const doc = ue.contentDocument || ue.contentWindow.document;
        if (doc && doc.body) {
          doc.body.innerText = text;
          try { doc.execCommand('selectAll', false, null); doc.execCommand('insertText', false, text); } catch (_) {}
          done = true;
        }
      }
      const ta = ed.parentNode && ed.parentNode.querySelector('textarea');
      if (ta) { ta.value = text; try { ta.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) {} done = true; }
    } catch (_) {}
    return done;
  }

  // 写入一个空（单空题时 box 就是题目容器，里面只有一个编辑器）
  function writeUEditor(box, text) {
    const editors = Array.from(box.querySelectorAll('.edui-editor'));
    if (editors.length) return setEditorValue(editors[0], text);
    let done = false;
    try {
      const ce = box.querySelector('[contenteditable="true"]');
      if (ce) { ce.innerText = text; try { ce.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) {} done = true; }
      const ta = box.querySelector('textarea');
      if (ta) { ta.value = text; try { ta.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) {} done = true; }
      const inp = box.querySelector('input[type=text],input:not([type])');
      if (inp) {
        try {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(inp, text);
        } catch (_) { inp.value = text; }
        try { inp.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) {}
        try { inp.dispatchEvent(new Event('change', { bubbles: true })); } catch (_) {}
        done = true;
      }
    } catch (_) {}
    return done;
  }

  // 把模型给的一段答案拆成若干空的值。优先按分号（;；）拆；没有分号时按换行拆；段数不足时空返回。
  function splitBlanks(raw, n) {
    const s = String(raw || '').trim().replace(/^(答案|正确答案|答)\s*[:：]\s*/i, '');
    if (!s) return [];
    let parts = s.split(/\s*[;；]\s*/).map((x) => x.trim()).filter(Boolean);
    if (parts.length < n) {
      const lines = s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
      if (lines.length === n) parts = lines;
      else if (lines.length > parts.length) parts = lines;
    }
    return parts;
  }

  function fillAnswer(q, raw) {
    const box = q.node;
    const n = countBlanks(box);
    const s = String(raw || '').trim().replace(/^(答案|正确答案|答)\s*[:：]\s*/i, '');
    if (!s) return false;
    if (n <= 1) return writeUEditor(box, s);

    const parts = splitBlanks(s, n);
    // 该题的所有空：UEditor / textarea / contenteditable / input 都按 DOM 顺序一一对应
    const editors = Array.from(box.querySelectorAll('.edui-editor'));
    const tas = Array.from(box.querySelectorAll('textarea'));
    const ces = Array.from(box.querySelectorAll('[contenteditable="true"]'));
    const ins = Array.from(box.querySelectorAll('input[type=text],input:not([type])'));
    // UEditor 的 textarea 本身就是编辑器的一部分，优先走编辑器；没有编辑器时用 textarea/ce/input
    let any = false;
    if (editors.length >= n) {
      for (let i = 0; i < n; i++) {
        const v = parts[i] !== undefined ? parts[i] : '';
        if (setEditorValue(editors[i], v)) any = true;
      }
      return any;
    }
    if (tas.length >= n) {
      for (let i = 0; i < n; i++) { try { tas[i].value = parts[i] || ''; tas[i].dispatchEvent(new Event('input', { bubbles: true })); any = true; } catch (_) {} }
      return any;
    }
    if (ces.length >= n) {
      for (let i = 0; i < n; i++) { try { ces[i].innerText = parts[i] || ''; ces[i].dispatchEvent(new Event('input', { bubbles: true })); any = true; } catch (_) {} }
      return any;
    }
    if (ins.length >= n) {
      for (let i = 0; i < n; i++) {
        try {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(ins[i], parts[i] || '');
          ins[i].dispatchEvent(new Event('input', { bubbles: true }));
          ins[i].dispatchEvent(new Event('change', { bubbles: true }));
          any = true;
        } catch (_) {}
      }
      return any;
    }
    return writeUEditor(box, s);
  }

  function isChoice(t) { return t === 'single' || t === 'multiple' || t === 'judge'; }

  // 选项字母 ↔ 选项文本 模糊匹配：模型回复里没有字母、但带选项原文/公式时，用相似度找回第几个选项
  function normForMatch(s) {
    return String(s || '').toLowerCase()
      .replace(/\\[a-z]+/g, ' ')          // LaTeX 命令名：\dfrac \ln \cot
      .replace(/[\\$(){}\[\]^_.,，。:：;；!！?？、\s"']/g, ' ')
      .replace(/−|－|—/g, '-')
      .replace(/（|）/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  function matchChoiceIndex(text, optionTexts) {
    const tt = normForMatch(text);
    if (!tt) return -1;
    let best = -1, bestScore = 0;
    optionTexts.forEach((o, i) => {
      const oo = normForMatch(o);
      if (!oo) return;
      // 完全包含
      let score = 0;
      if (tt.includes(oo)) score = 100 + oo.length;
      else if (oo.includes(tt)) score = 60 + tt.length;
      else {
        // 词重叠 + 数字/字母片段重叠
        const a = new Set(tt.split(' ')); let common = 0;
        oo.split(' ').forEach((w) => { if (a.has(w)) common++; });
        const ooWords = oo.split(' ').length || 1;
        score = (common / Math.max(ooWords, 1)) * 50;
        const numsT = tt.match(/\d+/g) || [], numsO = oo.match(/\d+/g) || [];
        if (numsT.length && numsO.length && numsT.some((n) => numsO.includes(n))) score += 15;
      }
      if (score > bestScore) { bestScore = score; best = i; }
    });
    return bestScore >= 25 ? best : -1;
  }

  // 模型没给字母时的文本兜底：把「The li」「（singl」这种半截/选项原文，去跟 4 个选项文本比相似度
  function guessLetterFromText(text, optionTexts) {
    const idx = matchChoiceIndex(text, optionTexts);
    return idx >= 0 ? LETTERS[idx] : '';
  }

  // ---------- 4. 拆回包 ----------
  function splitReply(raw, count) {
    const out = [];
    const text = String(raw || '');
    const re = /第\s*(\d+)\s*题\s*[:：]?\s*([\s\S]*?)(?=第\s*\d+\s*题\s*[:：]?|$)/g;
    let m;
    while ((m = re.exec(text)) !== null) { const i = parseInt(m[1], 10); if (i >= 1 && i <= count) out[i - 1] = m[2].trim(); }
    if (!out.some(Boolean)) {
      text.split(/\r?\n/).forEach((line) => {
        const mm = line.match(/^\s*(\d+)\s*[.、．)）]\s*(.+)$/);
        if (mm) { const i = parseInt(mm[1], 10); if (i >= 1 && i <= count && !out[i - 1]) out[i - 1] = mm[2].trim(); }
      });
    }
    return out;
  }

  function normalizeChoice(t, type, optCount) {
    let x = String(t || '').replace(/[\u200b\u200c\u200d\ufeff]/g, '').trim().replace(/\*\*|__|`/g, '');
    x = x.replace(/^(答案|正确答案|答|选)\s*[:：]\s*/i, '').trim();
    const n = Math.max(4, optCount || 4);
    if (type === 'judge') {
      if (/(不正确|不对|错误|×|✗|FALSE|错|否)/i.test(x)) return '错误';
      if (/(正确|√|✔|TRUE|对|是)/i.test(x)) return '正确';
      return '';
    }
    // 单选：先剥掉 "B." / "B、" / "选B" 等前缀，只接受真的 A-H 字母；不要把英文单词里的 a/e 当答案
    if (type === 'single') {
      const pool = LETTERS.slice(0, n).split('');
      // 1) 明确的单一字母答案：开头 A-H 后跟标点/空白 or 结尾
      let m = x.match(/^[\s*`>#-]*([A-Ha-h])(?=[\s.、．:：)）*`]|$)/);
      if (m && pool.includes(m[1].toUpperCase())) return m[1].toUpperCase();
      // 2) 形如 "（B）" "【C】"
      m = x.match(/[（(【\[]\s*([A-Ha-h])\s*[）)】\]]/);
      if (m && pool.includes(m[1].toUpperCase())) return m[1].toUpperCase();
      // 3) 形如 "选B" "答案B" / 英文 "answer is B" "Ans: B" "option C"
      m = x.match(/(?:选|答案|正确选项|应选|选\s*[:：]?)\s*([A-Ha-h])(?![A-Za-z])/);
      if (m && pool.includes(m[1].toUpperCase())) return m[1].toUpperCase();
      m = x.match(/(?:answer|ans|option|choice)\s*(?:is|:|：)?\s*([A-Ha-h])(?![A-Za-z])/i);
      if (m && pool.includes(m[1].toUpperCase())) return m[1].toUpperCase();
      // 4) 整段去掉非字母后正好是单个 A-D
      const only = x.replace(/[^A-Za-z]/g, '').toUpperCase();
      if (only.length === 1 && pool.includes(only)) return only;
      // 5) 任意位置出现独立的 A-H 字母（前后不是字母/数字），如 "it is C" "so B"
      m = x.match(/(?<![A-Za-z0-9])([A-Ha-h])(?![A-Za-z0-9])/);
      if (m && pool.includes(m[1].toUpperCase())) return m[1].toUpperCase();
      return '';
    }
    const pool = LETTERS.slice(0, n).split('');
    const ls = [...new Set((x.toUpperCase().match(/[A-Z]/g) || []).filter((l) => pool.includes(l)))].sort();
    return ls.join('');
  }

  function tidyChoice(t, type, optCount) {
    const n = normalizeChoice(t, type, optCount);
    if (n) return n;
    const raw = String(t || '').trim();
    return raw ? raw.slice(0, 6) : '';
  }

  // 从一段自由文本里硬抠出答案（模型不按格式回来时兜底）
  function extractChoice(text, type, optCount) {
    const t = String(text || '');
    if (!t.trim()) return '';
    const n = Math.max(4, optCount || 4);
    const pool = LETTERS.slice(0, n);
    const dedupe = (s) => [...new Set(String(s).match(/[A-H]/g) || [])].filter((l) => pool.includes(l)).sort().join('');
    const box = t.match(/[\[【(（]\s*([A-H]{1,8})\s*[\]】)）]/);
    if (type !== 'judge' && box) {
      const hit = dedupe(box[1]);
      if (hit) return hit;
    }
    // 多选：先把「答案：A、C」「选 A,B,D」这种带分隔符的整段收集起来
    if (type === 'multiple') {
      const seg = t.match(/[A-H](?:\s*[、,，/;\s]\s*[A-H]){1,7}/);
      if (seg) {
        const hit = dedupe(seg[0]);
        if (hit.length >= 2) return hit;
      }
    }
    const ans = t.match(/(?:答案|正确答案|选|是|为)\s*[:：]?\s*([A-H](?:\s*[、,，/]?\s*[A-H]){0,7})\b/);
    if (type !== 'judge' && ans) {
      const hit = dedupe(ans[1]);
      if (hit) return hit;
    }
    if (type === 'judge') {
      const j = t.match(/(正确|错误|√|×|✔|✗|对|错)/);
      return j ? normalizeChoice(j[1], 'judge') : '';
    }
    if (type === 'single') {
      const m = t.match(/^[\s*`>#-]*([A-Ha-h])(?=[\s.、:：)）*`]|$)/m);
      if (m && pool.includes(m[1].toUpperCase())) return m[1].toUpperCase();
      const mb = t.match(/[（(]\s*([A-Ha-h])\s*[)）]/);
      if (mb && pool.includes(mb[1].toUpperCase())) return mb[1].toUpperCase();
      return '';
    }
    // 多选兜底：整行就是 ABC / A、B、C
    const lines = t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
      const clean = line.replace(/[\s,，、.;；]/g, '');
      if (/^[A-H]{2,8}$/.test(clean)) {
        const hit = dedupe(clean);
        if (hit) return hit;
      }
    }
    return '';
  }

  function buildPrompt(questions, images) {
    // 输出约束放到 user 消息里再强调一遍：有些模型对 system 的「只输出答案」执行不严，
    // 会在 content 里写推理过程或只写「The li」之类的半截，导致前端拿不到可解析的字母。
    const lines = [
      '请回答下面这份试卷的题目。',
      '【硬性要求】只输出答案行，格式严格为「第N题：答案」，一条一行，不要推理过程、不要解释、不要 Markdown、不要英文单词。',
      '选择题：第1题：B / 第2题：ABD；判断题：第3题：正确 或 第3题：错误；填空/简答：第4题：只写最终答案。',
      '填空题有多个空时（如 (1)(2)(3)(4)(5)(6)），每个空的答案用英文分号 ; 分隔写在同一行，例如 第4题：2;-2;3;-7;-7;-12。',
      '第一行必须是第1题，最后一行必须是最后一题，不要开场白，不要结束语。'
    ];
    if (images && images.length) {
      // 明确告诉模型：第N张图属于第几题；题干或选项是图片时，以图片内容为准
      const map = images.map((x) => '第' + x.q + '题').join('、');
      lines.push('附带 ' + images.length + ' 张图片，分别对应：' + map + '。图片可能是题干或选项的内容，请以图片为准作答。');
      lines.push('看图时逐字核对公式符号与指数大小，先确定题目问的是哪个量，再把每个选项代入计算。');
    }
    questions.forEach((q, i) => {
      lines.push('');
      lines.push('第' + (i + 1) + '题（' + q.type + '）：' + q.stem);
      q.options.forEach((o, j) => lines.push(LETTERS[j] + '. ' + o));
      const blanks = countBlanks(q.node);
      if (blanks > 1) lines.push('（本题有 ' + blanks + ' 个空，答案按顺序用 ; 分隔）');
      if (images && images.some((x) => x.q === i + 1)) lines.push('（本题配图见上方对应编号的图片）');
    });
    return lines.join('\n');
  }

  // ---------- 5. 浮窗 ----------
  let state = { busy: false, answers: [], lastError: '', hideTimer: 0, truncated: false };

  function ensurePanel() {
    let el = document.getElementById('__cxExamHelperPanel');
    if (el) return el;
    el = document.createElement('div');
    el.id = '__cxExamHelperPanel';
    el.innerHTML = '<button id="cxhAsk"></button><div id="cxhAns"></div>';
    el.style.display = 'none';
    (document.body || document.documentElement).appendChild(el);
    const style = document.createElement('style');
    style.id = '__cxExamHelperStyle';
    style.textContent = `
      #__cxExamHelperPanel{position:fixed;top:22%;right:0;z-index:2147483647;margin:0;padding:0;background:transparent;display:block !important}
      #cxhAsk{display:block;margin-left:auto;width:14px;height:24px;padding:0;border:1px solid #d8dbe0;border-radius:4px 0 0 4px;border-right:0;
        background:#fff;color:transparent;font:11px/1.3 "Segoe UI","Microsoft YaHei",sans-serif;cursor:pointer;opacity:.35;font-weight:400;overflow:hidden;text-indent:-9999px}
      #cxhAsk:hover{opacity:.9;border-color:#2f6fed;background:#eef3ff}
      #cxhAsk:disabled{cursor:default;opacity:.35}
      #cxhAns{display:none;width:auto;height:auto;max-width:200px;margin-top:2px;padding:1px 6px;border:1px solid #e5e6eb;border-radius:4px 0 0 4px;border-right:0;
        background:#fff;color:#4e5969;font:10px/1.35 "Segoe UI","Microsoft YaHei",sans-serif;opacity:.82;white-space:normal;word-break:break-all}
      #cxhAns.show{display:block}
    `;
    (document.head || document.documentElement).appendChild(style);
    el.querySelector('#cxhAsk').onclick = () => runAsk();
    return el;
  }

  function showPanel() { const el = ensurePanel(); el.style.display = ''; return el; }
  function askButton() { const el = ensurePanel(); return el.querySelector('#cxhAsk'); }
  function ansBar() { const el = ensurePanel(); return el.querySelector('#cxhAns'); }

  function setBusy(b) {
    state.busy = b;
    if (!b) stopBusyAnim();
    const btn = askButton();
    if (!btn) return;
    btn.disabled = b;
    // 用户要求：等待回复期间只需「不能点击」，按钮不变色、不变样
    btn.disabled = b;
    if (b) { btn.setAttribute('data-busy', '1'); } else { btn.removeAttribute('data-busy'); }
  }

  function showAnswer(text, isErr, autoHideMs) {
    const bar = ansBar();
    if (!bar) return;
    if (state.hideTimer) { clearTimeout(state.hideTimer); state.hideTimer = 0; }
    bar.style.display = text ? 'block' : 'none';
    bar.textContent = text || '';
    bar.style.color = isErr ? '#c0353f' : '#4e5969';
    if (text && autoHideMs > 0) {
      state.hideTimer = setTimeout(() => {
        state.hideTimer = 0;
        const b = document.getElementById('cxhAns');
        if (b) { b.style.display = 'none'; b.textContent = ''; }
      }, autoHideMs);
    }
  }
  function clearAnswer() { showAnswer('', false); }

  // 把答案直接写进按钮：默认按钮透明无字，这里临时显示文字并在 ms 后恢复空白
  function showAnswerInBtn(text, isErr, ms) {
    const btn = askButton();
    if (!btn) return;
    if (state.hideTimer) { clearTimeout(state.hideTimer); state.hideTimer = 0; }
    if (!text) return;
    btn.textContent = String(text).replace(/\s+/g, ' ').slice(0, 24);
    btn.style.setProperty('color', isErr ? '#c0353f' : '#1f2329', 'important');
    btn.style.setProperty('text-indent', '0', 'important');
    btn.style.setProperty('width', 'auto', 'important');
    btn.style.setProperty('padding', '0 6px', 'important');
    btn.style.setProperty('opacity', '.95', 'important');
    state.hideTimer = setTimeout(() => {
      state.hideTimer = 0;
      const b = askButton();
      if (b) {
        b.textContent = '';
        b.style.removeProperty('color');
        b.style.removeProperty('text-indent');
        b.style.removeProperty('width');
        b.style.removeProperty('padding');
        b.style.removeProperty('opacity');
      }
    }, ms || 2000);
  }

  // 与后端通信：发 ASK（query + images），拿回 {ok, reply, truncated, modelUsed}
  async function askDeepSeek(text, images) {
    // 请求期间按钮保持禁用，最多 15 秒：超时或收到回复/报错后都解除禁用。
    const res = await new Promise((resolve) => {
      let settled = false;
      const t = setTimeout(() => {
        if (!settled) { settled = true; state.timedOut = true; resolve({ ok: false, error: '请求超时（30 秒未返回），按钮已恢复，可重试' }); }
      }, 30000);
      try {
        chrome.runtime.sendMessage({ type: 'ASK', query: text, images: images || [] }, (r) => {
          if (settled) return;
          settled = true; clearTimeout(t);
          resolve(r || { ok: false, error: '扩展未响应' });
        });
      } catch (e) {
        if (!settled) { settled = true; clearTimeout(t); resolve({ ok: false, error: (e && e.message) || String(e) }); }
      }
    });
    if (!res || !res.ok) throw new Error((res && res.error) || '请求失败');
    // 被截断（finish_reason=length）时把标记挂出来，由 runAsk 决定怎么提示
    if (res.truncated) state.truncated = true;
    return res.reply;
  }

  // ---------- 6. 主流程 ----------
  // 正在等待回复时，按钮保持 "…" 旋转样式的忙碌态，并每隔几秒更新省略号（不改变宽度），
  // 让用户明确知道「正在等回复，暂时不能再点」。计时器在 setBusy(false) 时清除。
  let busyTimer = 0;
  // 忙碌期间只禁用按钮；不再改按钮文字/颜色
  function startBusyAnim() { stopBusyAnim(); }
  function stopBusyAnim() {
    if (busyTimer) { clearInterval(busyTimer); busyTimer = 0; }
  }

  async function runAsk() {
    if (state.busy) return;
    showPanel();
    state.lastError = '';
    state.truncated = false;
    const qs = collectQuestions();
    if (!qs.length) { return; }
    setBusy(true);
    startBusyAnim();
    clearAnswer();
    try {
      const images = await collectQuestionImages(qs);
      // 抓图后仍在等待：在 console 里留一条，便于排查是卡在抓图还是卡在请求
      console.log('[cx] 抓题 ' + qs.length + ' 道，图片 ' + images.length + ' 张，开始请求 DeepSeek…');
      const reply = await askDeepSeek(buildPrompt(qs, images), images.map((x) => x.url));
      console.log('[cx] 收到回复，长度 ' + String(reply || '').length, JSON.stringify(String(reply || '').slice(0, 120)));
      const parts = splitReply(reply, qs.length);
      // 有些模型回复没有「第N题」前缀，整段只有一串答案（如 "B"）：按行拆给每一题
      const rawLines = String(reply || '').trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const summary = [];
      let filled = 0;
      qs.forEach((q, i) => {
        let raw = (parts[i] || (qs.length === 1 ? reply : '') || '');
        if (!raw && rawLines.length === qs.length) raw = rawLines[i];
        if (!raw && rawLines.length === 1 && qs.length > 1) raw = rawLines[0];
        raw = String(raw).slice(0, 300);
        if (isChoice(q.type)) {
          let a = tidyChoice(raw, q.type, q.options.length);
          if (!a) a = extractChoice(raw, q.type, q.options.length);
          if (!a && parts[i]) a = extractChoice(parts[i], q.type, q.options.length);
          // 兜底：模型回的是选项原文/半截英文（如 "The li"、"（singl"），按文本相似度找字母
          if (!a && raw) {
            const g = guessLetterFromText(raw, q.options);
            if (g) { a = g; console.warn('[cx] 文本兜底选中：', raw.slice(0, 30), '→', g); }
          }
          q.answer = a;
          if (a) {
            // 多选题：先清掉页面上可能残留的旧勾选（只清不在答案里的），再逐个点正确答案
            if (q.type === 'multiple') {
              try {
                const want = new Set(String(a).toUpperCase().match(/[A-H]/g) || []);
                getChoiceTargets(q.node).forEach((t) => {
                  if (t.letter && !want.has(t.letter) && t.input && t.input.checked) {
                    t.input.checked = false;
                    t.input.dispatchEvent(new Event('change', { bubbles: true }));
                  }
                });
              } catch (_) {}
            }
            q.picked = pickByAnswer(q, a);
            // 回读校验：应选中的字母集合 vs 页面实际已选集合。不一致才补点，最多 3 次。
            const wantSet = String(a).toUpperCase().replace(/[^A-H]/g, '');
            const sameSet = () => {
              const got = selectedLetters(q).slice().sort().join('');
              return got === wantSet;
            };
            let lookSel = sameSet();
            let retry = 0;
            while (q.picked && !lookSel && retry < 3) {
              retry++;
              try {
                const its = getChoiceTargets(q.node);
                const pool = LETTERS.slice(0, its.length).split('');
                wantSet.split('').forEach((letter) => {
                  const byLetter = its.find((t) => t.letter === letter);
                  const it = byLetter || its[pool.indexOf(letter)];
                  if (it && !isOptionSelected(it)) { clickOption(it); console.warn('[cx] 回读未选中，补点：' + letter + ' 第' + retry + '次'); }
                });
              } catch (_) {}
              lookSel = sameSet();
            }
            if (!lookSel) {
              // 最后一次兜底：直接用 addChoice / 全局函数（若页面暴露）。已选中的项不要重复调用（会切换取消）。
              try {
                const its = getChoiceTargets(q.node);
                const pool = LETTERS.slice(0, its.length).split('');
                wantSet.split('').forEach((letter) => {
                  const it = its.find((t) => t.letter === letter) || its[pool.indexOf(letter)];
                  if (it && it.node && !isOptionSelected(it)) {
                    const n = it.node;
                    if (typeof n.onclick === 'function') { n.onclick(); }
                    else if (typeof window.addChoice === 'function') { window.addChoice(n); }
                    console.warn('[cx] 兜底直接调用 onclick/addChoice：' + letter);
                  }
                });
                lookSel = sameSet();
              } catch (_) {}
            }
            const okPick = q.picked || lookSel;
            summary.push(okPick ? a : a + '(未定位)');
            if (!lookSel && okPick) console.warn('[cx] 回读仍不对：want=' + wantSet + ' got=' + selectedLetters(q).join(''));
            if (!q.picked) {
              const ns = getOptionNodes(q.node);
              const tgt = ns.map((n, k) => k + ':' + n.className + '|' + (n.innerText || '').replace(/\s+/g, ' ').slice(0, 12)).join(' ; ');
              const dbg = '未定位 q=' + q.type + ' ans=' + a + ' n=' + ns.length + ' cls=' + ns.map((n) => n.className).join('/').slice(0, 120);
              state.lastError = dbg;
              console.warn('[cx]', dbg, tgt);
            }
          } else {
            summary.push('?(原话:' + raw.replace(/\s+/g, ' ').slice(0, 24) + ')');
          }
        } else {
          q.answer = raw;
          if (fillAnswer(q, raw)) filled++;
        }
      });
      const bits = [];
      if (summary.length) bits.push(summary.join(' '));
      if (filled) bits.push('已填 ' + filled);
      let out = bits.join(' ｜ ');
      if (!out) {
        // 一个都没有：把回包前 60 字直接显示出来，便于判断是格式问题还是模型没回
        out = '无可用答案' + (reply ? '｜' + String(reply).replace(/\s+/g, ' ').slice(0, 60) : '');
      }
      // 先把按钮从 busy 状态恢复。选择题只做自动点选，不在按钮/浮窗显示答案字母。
      setBusy(false);
      state.rawReply = reply;
      state.answers = qs.map((q) => q.answer || '');
      if (state.truncated) {
        out = (out ? out + ' ｜ ' : '') + '⚠ 回复被截断(加 max_tokens)';
      }
      console.log('[cx] 结果摘要:', out, '| rawReply:', JSON.stringify(String(reply || '').slice(0, 80)));
      // 选择题已自动选中选项，不再把答案字母显示在按钮或浮窗上
    } catch (e) {
      // 全程不向页面提示任何文字/红字：出错、超时都只是静默恢复按钮
      state.lastError = (e && e.message) || String(e);
      console.warn('[cx] 已静默恢复按钮：', state.lastError);
      clearAnswer();
      setBusy(false);
    } finally {
      setBusy(false);
    }
  }

  // ---------- 7. 消息 ----------
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (window.top !== window) return;
    if (msg.type === 'SHOW_PANEL') { showPanel(); sendResponse({ ok: true }); return true; }
    if (msg.type === 'HIDE_PANEL') { const el = document.getElementById('__cxExamHelperPanel'); if (el) el.style.display = 'none'; sendResponse({ ok: true }); return true; }
    if (msg.type === 'ASK') { runAsk(); sendResponse({ ok: true }); return true; }
    if (msg.type === 'PING') { sendResponse({ ok: true }); return true; }
  });

  function boot() { if (window.top === window) showPanel(); }
  boot();
  setTimeout(boot, 800);
  setTimeout(boot, 2500);
})();
