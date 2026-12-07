/* WebKitGTK(아이폰 사파리와 같은 WebKit 엔진) WebDriver 최소 클라이언트
   준비: apt-get install webkit2gtk-driver xvfb  ·  Xvfb :99 &  ·  DISPLAY=:99
   Playwright WebKit 빌드를 받을 수 없는 환경에서도 '진짜 WebKit'으로 화면·스크립트를 돌린다. */
const { spawn } = require('child_process');
const MB = '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser';
async function j(method, url, body) {
  const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.json().catch(() => ({}));
  if (t.value && t.value.error) throw new Error(t.value.error + ': ' + t.value.message);
  return t.value;
}
async function start(port = 4444) {
  const proc = spawn('WebKitWebDriver', ['--port=' + port], { stdio: 'ignore', env: { ...process.env, DISPLAY: process.env.DISPLAY || ':99' } });
  for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${port}/status`); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
  const base = `http://127.0.0.1:${port}`;
  return {
    proc, base,
    async session(w = 390, h = 844) {
      const v = await j('POST', base + '/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: MB, args: ['--automation'] } } } });
      const sid = v.sessionId, S = base + '/session/' + sid;
      await j('POST', S + '/window/rect', { width: w, height: h }).catch(() => {});
      const s = {
        sid,
        go: url => j('POST', S + '/url', { url }),
        js: (script, ...args) => j('POST', S + '/execute/sync', { script, args }),
        jsAsync: (script, ...args) => j('POST', S + '/execute/async', { script, args }),
        shot: async file => { const b64 = await j('GET', S + '/screenshot'); require('fs').writeFileSync(file, Buffer.from(b64, 'base64')); },
        url: () => j('GET', S + '/url'),
        close: () => j('DELETE', S).catch(() => {}),
        wait: ms => new Promise(r => setTimeout(r, ms))
      };
      return s;
    },
    stop() { proc.kill(); }
  };
}
module.exports = { start };
