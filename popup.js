// popup.js — 状态 + 配置入口；配置表单在 options.html
const $ = (id) => document.getElementById(id);

(async () => {
  try {
    const { cfg } = await chrome.storage.local.get('cfg');
    const c = cfg || {};
    const conn = $('conn');
    if (!c.apiKey) { conn.textContent = '未配置 API Key'; conn.className = 'st err'; }
    else { conn.textContent = '已配置：' + (c.model || 'deepseek-flash'); conn.className = 'st ok'; }
  } catch (e) {
    const conn = $('conn');
    if (conn) { conn.textContent = '读取配置失败：' + (e && e.message); conn.className = 'st err'; }
  }
})();

$('openCfg').onclick = () => chrome.runtime.openOptionsPage();
