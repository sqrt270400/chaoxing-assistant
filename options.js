// options.js — 配置页逻辑（options.html），默认 DeepSeek 多模态
const $ = (id) => document.getElementById(id);
const DEF = { baseUrl: 'https://api.deepseek.com', apiKey: '', model: 'deepseek-flash', thinking: false, temperature: 0, maxTokens: 1024, timeoutMs: 120000 };

function show(msg, isErr) {
  const st = $('st');
  if (!st) return alert(msg);
  st.className = isErr ? 'st err' : 'st ok';
  st.textContent = msg;
}

(async () => {
  try {
    const { cfg } = await chrome.storage.local.get('cfg');
    const c = Object.assign({}, DEF, cfg || {});
    $('baseUrl').value = c.baseUrl;
    $('apiKey').value = c.apiKey;
    $('model').value = c.model;
    $('thinking').checked = !!c.thinking;
  } catch (e) { show('读取配置失败：' + (e && e.message), true); }
})();

$('save').onclick = async () => {
  try {
    const cfg = {
      baseUrl: $('baseUrl').value.trim() || DEF.baseUrl,
      apiKey: $('apiKey').value.trim(),
      model: $('model').value.trim() || DEF.model,
      thinking: !!$('thinking').checked,
      temperature: 0,
      maxTokens: 1024,
      timeoutMs: 120000
    };
    await chrome.storage.local.set({ cfg });
    const back = await chrome.storage.local.get('cfg');
    const ok = back && back.cfg && back.cfg.apiKey === cfg.apiKey && back.cfg.model === cfg.model;
    show(ok ? '已保存：模型 ' + cfg.model + '（Key ' + cfg.apiKey.length + ' 位）' : '写入后回读不一致，请重试', !ok);
  } catch (e) {
    show('保存失败：' + ((e && e.message) || e), true);
  }
};
