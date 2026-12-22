// ============================================================
// 작심삼공일 v3.5 — 서버 웹 푸시 함수 (Supabase Edge Function · Deno)
//   10분마다 크론이 부른다 → jaksim_push_due() 로 보낼 알림을 받고 → Web Push 로 보내고
//   → jaksim_push_report() 로 결과(성공·구독 끝·실패)와 함수 버전·공개 키를 남긴다.
//
//   필요한 비밀값 (Supabase → Edge Functions → Secrets):
//     VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY   npx web-push generate-vapid-keys 로 만든 한 쌍
//                                           (v3.5 : VAPID_PRIVATE_JWK 만 넣어 둔 프로젝트도 d 값을 꺼내 쓴다)
//     VAPID_SUBJECT                         mailto:운영 연락 주소 (푸시 서비스가 문제 있을 때 연락)
//     JAKSIM_CRON_SECRET                    크론만 부를 수 있게 하는 임의 문자열 (32자 이상)
//   SUPABASE_URL · SUPABASE_SERVICE_ROLE_KEY 는 Supabase 가 자동으로 넣어 준다.
//
//   배포 : supabase functions deploy jaksim-push --no-verify-jwt
//   (크론 비밀값으로 따로 막으므로 JWT 검사는 끈다)
// ============================================================
import webpush from 'npm:web-push@3.6.7';

export const FN_VERSION = 'v3.5.1';

type Due = { id: number; endpoint: string; p256dh: string; auth: string; title: string; body: string; url: string; kind: string };

const env = (k: string) => Deno.env.get(k) || '';

/* v3.5 : Supabase Secrets 에 VAPID_PRIVATE_KEY 대신 VAPID_PRIVATE_JWK(JSON)만 들어 있는
   프로젝트가 있어 둘 다 받는다. JWK 는 d(개인 키, base64url)만 꺼내 web-push 에 넘긴다.
   둘 다 없거나 모양이 틀리면 '' → 아래에서 500(vapid_missing)으로 돌려준다. */
function vapidPrivate(): string {
  const raw = env('VAPID_PRIVATE_KEY');
  if (raw) return raw;
  const jwk = env('VAPID_PRIVATE_JWK');
  if (!jwk) return '';
  try {
    const o = JSON.parse(jwk);
    const d = o && typeof o.d === 'string' ? o.d : '';
    return /^[A-Za-z0-9_-]{40,90}$/.test(d) ? d : '';
  } catch (_e) {
    return '';
  }
}

async function rpc(name: string, body: unknown) {
  const r = await fetch(env('SUPABASE_URL') + '/rest/v1/rpc/' + name, {
    method: 'POST',
    headers: {
      apikey: env('SUPABASE_SERVICE_ROLE_KEY'),
      Authorization: 'Bearer ' + env('SUPABASE_SERVICE_ROLE_KEY'),
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(name + ' ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return r.json();
}

// 같은 길이 비교 (비밀값 비교 시간으로 새지 않게)
function same(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

export async function sendAll(list: Due[], send: (d: Due) => Promise<number>, limit = 8) {
  const out: { id: number; code: number }[] = [];
  let i = 0;
  async function worker() {
    while (i < list.length) {
      const d = list[i++];
      let code = 0;
      try { code = await send(d); } catch (e) {
        code = (e && (e as { statusCode?: number }).statusCode) || 0;
        /* 구독 주소·열쇠는 남기지 않고 종류·코드·이유만 */
        if (!code) console.error('push error', d.kind, String((e as Error)?.message || e).slice(0, 160));
      }
      out.push({ id: d.id, code });
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker));
  return out;
}

Deno.serve(async (req) => {
  const secret = env('JAKSIM_CRON_SECRET');
  if (secret.length < 32 || !same(req.headers.get('x-cron-secret') || '', secret)) {
    return new Response(JSON.stringify({ ok: false, err: 'denied', fnVersion: FN_VERSION }), { status: 401, headers: { 'content-type': 'application/json' } });
  }
  const pub = env('VAPID_PUBLIC_KEY'), priv = vapidPrivate(), subj = env('VAPID_SUBJECT');
  if (!pub || !priv || !/^(mailto:|https:)/.test(subj)) {
    return new Response(JSON.stringify({ ok: false, err: 'vapid_missing', fnVersion: FN_VERSION }), { status: 500, headers: { 'content-type': 'application/json' } });
  }
  webpush.setVapidDetails(subj, pub, priv);

  const due: Due[] = await rpc('jaksim_push_due', { p_now: new Date().toISOString() });
  const res = await sendAll(due || [], async (d) => {
    /* v3.5.1 : 정한 시각 알림(c1 · c2 · s1)은 'high' — 안드로이드 절전(도즈) 중에도 바로 깨워 받게 한다.
       12/23 에뮬레이터 점검: 'normal' 인 c1 이 화면을 켤 때까지 늦게 도착. 주간 소식(w1)만 'normal'. */
    const payload = JSON.stringify({ title: d.title, body: d.body, url: d.url, tag: 'jaksim-' + d.kind });
    const r = await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, payload,
      { TTL: 3 * 3600, urgency: d.kind === 'w1' ? 'normal' : 'high', timeout: 10000 });
    return r.statusCode;
  });
  const rep = await rpc('jaksim_push_report', { p_res: res, p_version: FN_VERSION, p_vapid: pub });
  return new Response(JSON.stringify({ ok: true, fnVersion: FN_VERSION, due: (due || []).length, report: rep }), { headers: { 'content-type': 'application/json' } });
});
