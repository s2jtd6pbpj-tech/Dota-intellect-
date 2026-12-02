const APP = 'https://s2jtd6pbpj-tech.github.io/Dota-intellect-/';

const WELCOME = `Привет! Я Dota Intellect 👋

Помогаю выигрывать больше:
⚔️ Драфт — герой против вражеской команды и что собирать
🗺 Карта вардов — где ставить и что будет видно
📊 Герои — кто силён в текущем патче
🔍 Разбор матча — вставьте Match ID и посмотрите драфт и варды

Жмите кнопку ниже и начните с драфта 👇

💬 Что-то непонятно или не работает? Просто напишите сюда сообщение — я читаю каждое.`;

const HINT = 'Все функции внутри приложения. Нажмите кнопку ниже 👇';

const FB_PROMPT = `💬 Напишите одним сообщением:
• что непонятно или неудобно;
• что не работает (можно скриншот);
• чего не хватает.

Читаю каждое сообщение лично и отвечаю 🙏`;

const FB_THANKS = 'Спасибо! Передал разработчику 🙏 Если ответит — сообщение придёт сюда.';

const OWNER_HELP = `Команды владельца:
/stats — статистика
/online — кто сейчас в приложении и как долго сидят
/inbox — последние отзывы
/errors — ошибки в приложении у пользователей
/ghkey — запасной ключ для GitHub (обычно не нужен)
/broadcast — рассылка всем пользователям

Чтобы ответить на отзыв, ответьте (свайп влево) на уведомление о нём.`;

// Данные хранятся в базе D1 (привязка DB). Токен бота — секрет BOT_TOKEN.
const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS bot_users (id INTEGER PRIMARY KEY, first INTEGER, last INTEGER, src TEXT, msgs INTEGER DEFAULT 0)',
  'CREATE TABLE IF NOT EXISTS app_users (id TEXT PRIMARY KEY, first INTEGER, last INTEGER, plat TEXT, src TEXT, opens INTEGER DEFAULT 0)',
  'CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)',
  'CREATE TABLE IF NOT EXISTS feedback (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, uid TEXT, chat INTEGER, name TEXT, src TEXT, rating INTEGER, tags TEXT, text TEXT, answered INTEGER DEFAULT 0)',
  'CREATE TABLE IF NOT EXISTS bcast (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, text TEXT, entities TEXT, total INTEGER DEFAULT 0, sent INTEGER DEFAULT 0, failed INTEGER DEFAULT 0, status TEXT)',
  'CREATE TABLE IF NOT EXISTS bq (bc INTEGER, chat INTEGER, PRIMARY KEY (bc, chat))',
  'CREATE TABLE IF NOT EXISTS sess (id TEXT PRIMARY KEY, uid TEXT, start INTEGER, last INTEGER, pings INTEGER DEFAULT 1)',
  'CREATE INDEX IF NOT EXISTS sess_last ON sess (last)',
  'CREATE INDEX IF NOT EXISTS sess_start ON sess (start)',
  'CREATE TABLE IF NOT EXISTS stabs (sid TEXT, tab TEXT, PRIMARY KEY (sid, tab))',
  'CREATE TABLE IF NOT EXISTS subs (uid INTEGER PRIMARY KEY, acc TEXT, last INTEGER DEFAULT 0, on_ INTEGER DEFAULT 1, soft INTEGER DEFAULT 0, ts INTEGER)',
  'CREATE TABLE IF NOT EXISTS odc (k TEXT PRIMARY KEY, exp INTEGER, body TEXT)',
  'CREATE TABLE IF NOT EXISTS errs (h TEXT PRIMARY KEY, first INTEGER, last INTEGER, n INTEGER DEFAULT 1, msg TEXT, src TEXT, ua TEXT, tab TEXT)'
];
let ready = false;
async function db(env) {
  if (!env.DB) return null;
  if (!ready) {
    await env.DB.batch(SCHEMA.map(s => env.DB.prepare(s)));
    ready = true;
  }
  return env.DB;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};
const APP_BTN = { text: '⚔️ Открыть Dota Intellect', web_app: { url: APP } };
const RATE_ROW = [1, 2, 3, 4, 5].map(n => ({ text: ['😡', '🙁', '😐', '🙂', '😍'][n - 1] + ' ' + n, callback_data: 'rt:' + n }));
const BATCH = 30; // сообщений рассылки за один запуск (лимит подзапросов Cloudflare)

function json(body) {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
}
function reply(chatId, text, button = true, extra = {}) {
  const body = { method: 'sendMessage', chat_id: chatId, text, ...extra };
  if (button && !body.reply_markup) body.reply_markup = { inline_keyboard: [[APP_BTN]] };
  return json(body);
}

// ---------- Telegram API (нужен секрет BOT_TOKEN) ----------
async function tg(env, method, body) {
  if (!env.BOT_TOKEN) return { ok: false, description: 'no token' };
  try {
    const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    return await r.json();
  } catch (e) {
    return { ok: false, description: String(e) };
  }
}

async function sha256hex(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
async function hmac(key, msg) {
  const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? new TextEncoder().encode(key) : key,
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg)));
}
// Секрет вебхука выводится из токена: отдельно хранить ничего не нужно.
async function hookSecret(env) {
  return (await sha256hex('webhook:' + env.BOT_TOKEN)).slice(0, 48);
}

let setupDone = false;
async function setup(env, origin) {
  if (setupDone) return true;
  const r = await tg(env, 'setWebhook', {
    url: origin + '/', secret_token: await hookSecret(env),
    allowed_updates: ['message', 'callback_query']
  });
  if (!r.ok) {
    console.log('setWebhook failed', r.description);
    return false;
  }
  setupDone = true;
  await tg(env, 'setMyCommands', { commands: [
    { command: 'start', description: 'Открыть Dota Intellect' },
    { command: 'feedback', description: 'Написать отзыв или сообщить об ошибке' }
  ] });
  return true;
}

// Проверка подписи данных мини-приложения (Telegram.WebApp.initData)
async function checkInit(init, token) {
  try {
    const p = new URLSearchParams(init);
    const hash = p.get('hash');
    if (!hash) return null;
    p.delete('hash');
    const dcs = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => k + '=' + v).join('\n');
    const key = await hmac('WebAppData', token);
    const sig = [...await hmac(key, dcs)].map(x => x.toString(16).padStart(2, '0')).join('');
    if (sig !== hash) return null;
    if (Date.now() / 1000 - Number(p.get('auth_date') || 0) > 7 * 86400) return null;
    return JSON.parse(p.get('user') || 'null');
  } catch {
    return null;
  }
}

// ---------- вспомогательное ----------
const getOwner = d => d.prepare(`SELECT v FROM meta WHERE k='owner'`).first('v');
const setMeta = (d, k, v) => d.prepare(`INSERT INTO meta (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v=?2`).bind(k, v).run();
const delMeta = (d, k) => d.prepare(`DELETE FROM meta WHERE k=?1`).bind(k).run();
const who = u => u ? ((u.first_name || '') + (u.last_name ? ' ' + u.last_name : '')).trim().slice(0, 60) +
  (u.username ? ' (@' + u.username + ')' : '') : 'аноним';
const stars = r => r ? '⭐'.repeat(r) + ` (${r} из 5)` : '';
function msk(ts) {
  const d = new Date(ts + 3 * 3600e3), z = n => String(n).padStart(2, '0');
  return `${z(d.getUTCDate())}.${z(d.getUTCMonth() + 1)} ${z(d.getUTCHours())}:${z(d.getUTCMinutes())}`;
}

async function saveFeedback(d, f) {
  const r = await d.prepare(`INSERT INTO feedback (ts, uid, chat, name, src, rating, tags, text) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) RETURNING id`)
    .bind(Date.now(), f.uid, f.chat || null, f.name || '', f.src, f.rating || null, f.tags || '', (f.text || '').slice(0, 3000)).first();
  return r && r.id;
}
async function tooMany(d, uid) {
  const n = await d.prepare(`SELECT COUNT(*) n FROM feedback WHERE uid=?1 AND ts>?2`).bind(uid, Date.now() - 86400e3).first('n');
  return n >= 20;
}
async function notifyOwner(env, d, id, f, copyFrom) {
  const owner = await getOwner(d);
  if (!owner) return;
  const where = { bot: 'в боте', app: 'из приложения', rate: 'оценка из рассылки' }[f.src] || f.src;
  let t = `💬 Отзыв #${id} · ${where}\nОт: ${f.name || 'аноним'}${f.chat ? ' · id ' + f.chat : ''}`;
  if (f.rating) t += `\nОценка: ${stars(f.rating)}`;
  if (f.tags) t += `\nТеги: ${f.tags}`;
  if (f.text) t += `\n\n${f.text}`;
  if (f.chat) t += `\n\n↩️ Ответьте на это сообщение, чтобы ответить человеку.`;
  if (copyFrom) await tg(env, 'copyMessage', { chat_id: Number(owner), from_chat_id: copyFrom.chat, message_id: copyFrom.id });
  await tg(env, 'sendMessage', { chat_id: Number(owner), text: t.slice(0, 4000) });
}

// ---------- статистика ----------
async function stats(d, now) {
  const t0 = now - 86400e3, d7 = now - 7 * 86400e3, d30 = now - 30 * 86400e3;
  const q = (sql, ...a) => d.prepare(sql).bind(...a);
  const [b, a, plat, src, asrc, sb, fb] = await d.batch([
    q(`SELECT COUNT(*) n,
         SUM(first>=?1) nt, SUM(first>=?2) n7,
         SUM(last>=?1) at, SUM(last>=?2) a7, SUM(last>=?3) a30,
         SUM(msgs) m FROM bot_users`, t0, d7, d30),
    q(`SELECT COUNT(*) n, SUM(id LIKE 'tg%') tgn,
         SUM(first>=?1) nt, SUM(first>=?2) n7,
         SUM(last>=?1) at, SUM(last>=?2) a7, SUM(last>=?3) a30,
         SUM(opens) o FROM app_users`, t0, d7, d30),
    q(`SELECT plat, COUNT(*) n FROM app_users GROUP BY plat ORDER BY n DESC LIMIT 6`),
    q(`SELECT src, COUNT(*) n FROM bot_users WHERE src<>'' GROUP BY src ORDER BY n DESC LIMIT 5`),
    q(`SELECT src, COUNT(*) n FROM app_users WHERE src<>'' GROUP BY src ORDER BY n DESC LIMIT 8`),
    q(`SELECT COUNT(*) n, SUM(on_) a FROM subs`),
    q(`SELECT COUNT(*) n, SUM(ts>=?1) n7, AVG(rating) avg, COUNT(rating) nr FROM feedback`, d7)
  ]);
  const B = b.results[0], A = a.results[0], F = fb.results[0], z = v => v || 0;
  const names = { ios: 'iPhone', android: 'Android', android_x: 'Android',
    tdesktop: 'Telegram Desktop', macos: 'Telegram Mac', weba: 'Telegram Web',
    webk: 'Telegram Web', web: 'браузер (вне Telegram)', unknown: 'неизвестно' };
  let t = `📊 Статистика Dota Intellect\n\n`;
  t += `🤖 Бот (писали боту)\n`;
  t += `• всего людей: ${z(B.n)}\n`;
  t += `• новых: за 24 часа ${z(B.nt)} · 7 дней ${z(B.n7)}\n`;
  t += `• активны: за 24 часа ${z(B.at)} · 7 дней ${z(B.a7)} · 30 дней ${z(B.a30)}\n`;
  t += `• сообщений всего: ${z(B.m)}\n\n`;
  t += `📱 Приложение (открывали)\n`;
  t += `• всего: ${z(A.n)} (из Telegram ${z(A.tgn)}, из браузера ${z(A.n) - z(A.tgn)})\n`;
  t += `• новых: за 24 часа ${z(A.nt)} · 7 дней ${z(A.n7)}\n`;
  t += `• активны: за 24 часа ${z(A.at)} · 7 дней ${z(A.a7)} · 30 дней ${z(A.a30)}\n`;
  t += `• открытий всего: ${z(A.o)}\n\n`;
  const on = await d.prepare(`SELECT COUNT(DISTINCT uid) n FROM sess WHERE last>=?1`).bind(now - 90e3).first('n');
  t += `🟢 Сейчас в приложении: ${z(on)} · подробно: /online\n\n`;
  t += `💬 Отзывы: всего ${z(F.n)} · за 7 дней ${z(F.n7)}`;
  t += F.nr ? ` · средняя оценка ${F.avg.toFixed(1)} (оценок: ${F.nr})\n` : '\n';
  if (plat.results.length) {
    t += `\nУстройства:\n` + plat.results
      .map(r => `• ${names[r.plat] || r.plat}: ${r.n}`).join('\n') + '\n';
  }
  if (src.results.length) {
    t += `\nОткуда пришли в бота (t.me/DotaIntellectBot?start=…):\n` + src.results
      .map(r => `• ${r.src}: ${r.n}`).join('\n') + '\n';
  }
  if (asrc.results.length) {
    t += `\nОткуда открыли приложение (t.me/DotaIntellectBot?startapp=…):\n` + asrc.results
      .map(r => `• ${r.src}: ${r.n}`).join('\n') + '\n';
  }
  const S = sb.results[0];
  t += `\n🔔 Итоги после игр: включены у ${z(S.a)} из ${z(S.n)}\n`;
  return t;
}

const TAB_NAMES = { home: 'Главная', map: 'Карта', heroes: 'Герои', draft: 'Драфт', pl: 'Игроки', more: 'Ещё' };
function dur(ms) {
  const s = Math.round(ms / 1000);
  return s < 30 ? 'до 30 сек' : s < 60 ? s + ' сек' : s < 3600 ? Math.floor(s / 60) + ' мин ' + (s % 60) + ' сек' : Math.floor(s / 3600) + ' ч ' + Math.floor(s % 3600 / 60) + ' мин';
}
// Реальная активность: приложение шлёт отметку каждые 30 с, пока открыто на экране.
async function online(d, now) {
  const t0 = now - 86400e3, d7 = now - 7 * 86400e3;
  const q = (sql, ...a) => d.prepare(sql).bind(...a);
  const [on, s24, tabs, ret, hours] = await d.batch([
    q(`SELECT COUNT(DISTINCT uid) n FROM sess WHERE last>=?1`, now - 90e3),
    q(`SELECT uid, last-start ms FROM sess WHERE start>=?1 LIMIT 20000`, t0),
    q(`SELECT t.tab, COUNT(DISTINCT s.uid) n FROM stabs t JOIN sess s ON s.id=t.sid WHERE s.start>=?1 GROUP BY t.tab ORDER BY n DESC`, t0),
    q(`SELECT COUNT(*) n, SUM(dd>=2) r FROM (SELECT uid, COUNT(DISTINCT (start+10800000)/86400000) dd FROM sess WHERE start>=?1 GROUP BY uid)`, d7),
    q(`SELECT ((start+10800000)/3600000)%24 h, COUNT(DISTINCT uid) n FROM sess WHERE start>=?1 GROUP BY h ORDER BY n DESC LIMIT 3`, t0)
  ]);
  const S = s24.results, ms = S.map(x => x.ms).sort((a, b) => a - b);
  const users = new Set(S.map(x => x.uid));
  const perUser = {}, nUser = {};
  for (const x of S) { perUser[x.uid] = (perUser[x.uid] || 0) + x.ms; nUser[x.uid] = (nUser[x.uid] || 0) + 1; }
  const ut = Object.values(perUser).sort((a, b) => a - b);
  const med = a => a.length ? a[Math.floor(a.length / 2)] : 0;
  const pct = (n, all) => all ? Math.round(n * 100 / all) + '%' : '—';
  const R = ret.results[0];
  let t = `🟢 Сейчас в приложении: ${on.results[0].n}\n\n`;
  t += `За 24 часа:\n`;
  t += `• людей: ${users.size}, заходов: ${S.length}\n`;
  if (S.length) {
    t += `• заход длится (медиана): ${dur(med(ms))}\n`;
    t += `• время на человека за сутки (медиана): ${dur(med(ut))}\n`;
    t += `• зашли и вышли (до 30 сек): ${pct(ms.filter(x => x < 30e3).length, ms.length)} заходов\n`;
    t += `• сидели дольше 2 минут: ${pct(ms.filter(x => x >= 120e3).length, ms.length)} заходов\n`;
    t += `• больше одного захода: ${pct(Object.values(nUser).filter(n => n > 1).length, users.size)} людей\n`;
  }
  if (tabs.results.length) {
    t += `\nКуда заходят (людей за 24 ч):\n` + tabs.results.map(x => `• ${TAB_NAMES[x.tab] || x.tab}: ${x.n} (${pct(x.n, users.size)})`).join('\n') + '\n';
  }
  t += `\nВозвращаются (7 дней): ${R.r || 0} из ${R.n || 0} заходили в 2 и больше разных дня`;
  if (hours.results.length) t += `\nСамые активные часы (МСК): ` + hours.results.map(x => `${String(x.h).padStart(2, '0')}:00`).join(', ');
  t += `\n\nСчитается только время, когда приложение открыто на экране. Данные — с момента обновления бота.`;
  return t;
}

async function inbox(d) {
  const r = await d.prepare(`SELECT * FROM feedback ORDER BY id DESC LIMIT 10`).all();
  if (!r.results.length) return 'Отзывов пока нет.';
  return '💬 Последние отзывы (новые сверху):\n\n' + r.results.map(f =>
    `#${f.id} · ${msk(f.ts)} · ${f.name || 'аноним'}` +
    (f.rating ? ` · ${'⭐'.repeat(f.rating)}` : '') + (f.answered ? ' · ✅ отвечено' : '') +
    (f.tags ? `\n${f.tags}` : '') + (f.text ? `\n${f.text.slice(0, 300)}` : '')
  ).join('\n\n').slice(0, 4000) + '\n\nЧтобы ответить: /reply номер текст';
}

// ---------- рассылка ----------
async function bcPreview(env, d, owner, text, entities) {
  const id = (await d.prepare(`INSERT INTO bcast (ts, text, entities, status) VALUES (?1, ?2, ?3, 'draft') RETURNING id`)
    .bind(Date.now(), text, JSON.stringify(entities || [])).first()).id;
  const n = await d.prepare(`SELECT COUNT(*) n FROM (SELECT id c FROM bot_users UNION SELECT CAST(substr(id,3) AS INTEGER) FROM app_users WHERE id LIKE 'tg%')`).first('n');
  await tg(env, 'sendMessage', { chat_id: owner, text: `👀 Так увидят рассылку (получателей: ${n}):` });
  await tg(env, 'sendMessage', { chat_id: owner, text, entities: entities || [], reply_markup: { inline_keyboard: [RATE_ROW, [APP_BTN]] } });
  await tg(env, 'sendMessage', { chat_id: owner, text: 'Отправить?', reply_markup: { inline_keyboard: [[
    { text: `✅ Отправить всем (${n})`, callback_data: 'bc_go:' + id },
    { text: '✖️ Отмена', callback_data: 'bc_no:' + id }
  ]] } });
}

async function bcSend(env, d, id, owner) {
  const bc = await d.prepare(`SELECT * FROM bcast WHERE id=?1`).bind(id).first();
  if (!bc || bc.status === 'done' || bc.status === 'cancel') return;
  if (bc.status === 'draft') {
    await d.prepare(`INSERT OR IGNORE INTO bq (bc, chat) SELECT ?1, c FROM (SELECT id c FROM bot_users UNION SELECT CAST(substr(id,3) AS INTEGER) FROM app_users WHERE id LIKE 'tg%')`).bind(id).run();
    const total = await d.prepare(`SELECT COUNT(*) n FROM bq WHERE bc=?1`).bind(id).first('n');
    await d.prepare(`UPDATE bcast SET status='sending', total=?2 WHERE id=?1`).bind(id, total).run();
    bc.total = total;
  }
  const rows = (await d.prepare(`SELECT chat FROM bq WHERE bc=?1 LIMIT ${BATCH}`).bind(id).all()).results;
  const entities = JSON.parse(bc.entities || '[]');
  let ok = 0, bad = 0;
  for (const r of rows) {
    const res = await tg(env, 'sendMessage', { chat_id: r.chat, text: bc.text, entities,
      reply_markup: { inline_keyboard: [RATE_ROW, [APP_BTN]] } });
    if (res.ok) ok++; else bad++;
    await d.prepare(`DELETE FROM bq WHERE bc=?1 AND chat=?2`).bind(id, r.chat).run();
  }
  const left = await d.prepare(`SELECT COUNT(*) n FROM bq WHERE bc=?1`).bind(id).first('n');
  await d.prepare(`UPDATE bcast SET sent=sent+?2, failed=failed+?3, status=?4 WHERE id=?1`)
    .bind(id, ok, bad, left ? 'sending' : 'done').run();
  const s = await d.prepare(`SELECT * FROM bcast WHERE id=?1`).bind(id).first();
  if (!owner) return;
  if (left) {
    await tg(env, 'sendMessage', { chat_id: owner, text: `📨 Отправлено ${s.sent + s.failed} из ${s.total}. Осталось ${left}.`,
      reply_markup: { inline_keyboard: [[{ text: `▶️ Отправить следующие ${Math.min(left, BATCH)}`, callback_data: 'bc_more:' + id }]] } });
  } else {
    await tg(env, 'sendMessage', { chat_id: owner, text: `✅ Рассылка #${id} завершена.\nДоставлено: ${s.sent}\nНе доставлено: ${s.failed} (заблокировали бота или ни разу его не запускали)` });
  }
}

// ---------- обработка сообщений ----------
async function onMessage(msg, env, ctx) {
  const text = msg.text || msg.caption || '';
  const u = msg.from || {};
  const uid = u.id;
  const chat = msg.chat.id;
  const now = Date.now();
  const d = await db(env).catch(() => null);

  if (d && uid) {
    const m = (msg.text || '').match(/^\/start\s+(\S{1,64})/);
    const src = m ? m[1].replace(/[^\w-]/g, '').slice(0, 32) : '';
    await d.prepare(`INSERT INTO bot_users (id, first, last, src, msgs) VALUES (?1, ?2, ?2, ?3, 1)
      ON CONFLICT(id) DO UPDATE SET last=?2, msgs=msgs+1`).bind(uid, now, src).run().catch(() => {});
  }
  if (!d) {
    if (msg.text && msg.text.startsWith('/start')) return reply(chat, WELCOME);
    return reply(chat, HINT);
  }

  let owner = await getOwner(d);
  const isOwner = owner && owner === String(uid);
  const cmd = (msg.text || '').startsWith('/') ? msg.text.split(/[\s@]/)[0].toLowerCase() : '';

  // ----- команды -----
  if (cmd === '/start') {
    const p = (msg.text.split(/\s+/)[1] || '');
    if (p === 'fb' || p === 'feedback') return reply(chat, FB_PROMPT, false);
    return reply(chat, WELCOME);
  }
  if (cmd === '/help') return reply(chat, isOwner ? WELCOME + '\n\n' + OWNER_HELP : WELCOME);
  if (cmd === '/feedback') return reply(chat, FB_PROMPT, false);
  if (cmd === '/stats') {
    if (!owner) {
      // Первый, кто отправил /stats, становится владельцем.
      await setMeta(d, 'owner', String(uid));
      return reply(chat, '✅ Вы владелец бота. Статистику и отзывы бот будет показывать только вам.\n\n' + await stats(d, now) + '\n' + OWNER_HELP, false);
    }
    if (!isOwner) return reply(chat, HINT);
    return reply(chat, await stats(d, now), false);
  }
  if (isOwner && cmd === '/online') return reply(chat, await online(d, now), false);
  if (isOwner && cmd === '/ghkey') {
    if (!env.BOT_TOKEN) return reply(chat, 'Сначала добавьте секрет BOT_TOKEN.', false);
    return reply(chat, `Ключ для GitHub (итоги после игр):\n\n${await ghKey(env)}\n\nGitHub → репозиторий → Settings → Secrets and variables → Actions → New repository secret. Name: WORKER_KEY, Secret: этот ключ.`, false);
  }
  if (isOwner && cmd === '/errors') return reply(chat, await errors(d), false);
  if (isOwner && cmd === '/inbox') return reply(chat, await inbox(d), false);
  if (isOwner && cmd === '/reply') {
    const m = msg.text.match(/^\/reply(?:@\w+)?\s+#?(\d+)\s+([\s\S]+)/);
    if (!m) return reply(chat, 'Формат: /reply номер текст\nНапример: /reply 12 Спасибо, исправил!', false);
    return answer(env, d, chat, Number(m[1]), m[2]);
  }
  if (isOwner && cmd === '/broadcast') {
    if (!env.BOT_TOKEN) return reply(chat, 'Для рассылки добавьте в Cloudflare секрет BOT_TOKEN (Settings → Variables and Secrets).', false);
    const body = msg.text.replace(/^\/broadcast(@\w+)?\s*/, '');
    if (!body) {
      await setMeta(d, 'bc_wait', '1');
      return reply(chat, '✍️ Пришлите текст рассылки следующим сообщением. Можно с жирным и ссылками.\n\nПод сообщением будут кнопки оценки 1–5 и кнопка открытия приложения.\n\nОтмена: /cancel', false);
    }
    const off = msg.text.length - body.length;
    const ents = (msg.entities || []).filter(e => e.offset >= off).map(e => ({ ...e, offset: e.offset - off }));
    ctx.waitUntil(bcPreview(env, d, chat, body, ents));
    return new Response('ok');
  }
  if (isOwner && cmd === '/cancel') {
    await delMeta(d, 'bc_wait');
    return reply(chat, 'Отменено.', false);
  }
  if (cmd) return reply(chat, isOwner ? OWNER_HELP : HINT, !isOwner);

  // ----- владелец: ответ на отзыв или текст рассылки -----
  if (isOwner) {
    const rt = msg.reply_to_message && (msg.reply_to_message.text || '');
    const m = rt && rt.match(/Отзыв #(\d+)/);
    if (m) {
      if (!msg.text) return reply(chat, 'Ответить можно только текстом.', false);
      return answer(env, d, chat, Number(m[1]), msg.text);
    }
    if (await d.prepare(`SELECT v FROM meta WHERE k='bc_wait'`).first('v')) {
      if (!msg.text) return reply(chat, 'Рассылка пока только текстом. Пришлите текст или /cancel.', false);
      await delMeta(d, 'bc_wait');
      ctx.waitUntil(bcPreview(env, d, chat, msg.text, msg.entities || []));
      return new Response('ok');
    }
  }

  // ----- всё остальное — отзыв -----
  if (await tooMany(d, String(uid))) return reply(chat, HINT);
  const kind = msg.text ? '' : msg.photo ? '[фото] ' : msg.voice ? '[голосовое] ' : msg.video ? '[видео] ' :
    msg.document ? '[файл] ' : msg.sticker ? '[стикер] ' : '[вложение] ';
  const f = { uid: String(uid), chat, name: who(u), src: 'bot', text: kind + text };
  const id = await saveFeedback(d, f);
  ctx.waitUntil(notifyOwner(env, d, id, f, msg.text ? null : { chat, id: msg.message_id }));
  return reply(chat, FB_THANKS);
}

async function answer(env, d, chat, id, text) {
  const f = await d.prepare(`SELECT * FROM feedback WHERE id=?1`).bind(id).first();
  if (!f) return reply(chat, `Отзыв #${id} не найден.`, false);
  if (!f.chat) return reply(chat, `Отзыв #${id} оставлен из браузера без Telegram — ответить некому.`, false);
  if (!env.BOT_TOKEN) return reply(chat, 'Чтобы отвечать, добавьте в Cloudflare секрет BOT_TOKEN.', false);
  const r = await tg(env, 'sendMessage', { chat_id: f.chat, text: '💬 Ответ разработчика Dota Intellect:\n\n' + text,
    reply_markup: { inline_keyboard: [[APP_BTN]] } });
  if (!r.ok) return reply(chat, `Не доставлено: ${r.description || 'ошибка'}`, false);
  await d.prepare(`UPDATE feedback SET answered=1 WHERE id=?1`).bind(id).run();
  return reply(chat, `✅ Ответ на отзыв #${id} отправлен.`, false);
}

async function onCallback(cq, env, ctx) {
  const d = await db(env).catch(() => null);
  const ans = text => json({ method: 'answerCallbackQuery', callback_query_id: cq.id, text });
  if (!d) return ans('');
  const data = cq.data || '';
  const u = cq.from || {};
  const owner = await getOwner(d);
  const isOwner = owner && owner === String(u.id);

  let m = data.match(/^rt:([1-5])$/);
  if (m) {
    const r = Number(m[1]);
    const chat = cq.message ? cq.message.chat.id : u.id;
    if (await tooMany(d, String(u.id))) return ans('Спасибо!');
    const f = { uid: String(u.id), chat, name: who(u), src: 'rate', rating: r };
    const id = await saveFeedback(d, f);
    ctx.waitUntil((async () => {
      if (cq.message) {
        await tg(env, 'editMessageReplyMarkup', { chat_id: chat, message_id: cq.message.message_id,
          reply_markup: { inline_keyboard: [[APP_BTN]] } });
      }
      await tg(env, 'sendMessage', { chat_id: chat, text: r >= 4
        ? 'Спасибо за оценку! 🙌 Что нравится больше всего и чего не хватает? Напишите сюда одним сообщением.'
        : 'Спасибо за честность 🙏 Что мешает или непонятно? Напишите сюда одним сообщением — постараюсь исправить.' });
      await notifyOwner(env, d, id, f);
    })());
    return ans('Спасибо за оценку!');
  }

  if (data === 'unsub') {
    await d.prepare(`UPDATE subs SET on_=0 WHERE uid=?1`).bind(u.id).run();
    if (cq.message) ctx.waitUntil(tg(env, 'editMessageReplyMarkup', { chat_id: cq.message.chat.id, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [[APP_BTN]] } }));
    return ans('Итоги отключены. Включить снова — в приложении, «Разбор матча» → «Мои игры».');
  }
  m = data.match(/^bc_(go|no|more):(\d+)$/);
  if (m && isOwner) {
    const id = Number(m[2]);
    if (m[1] === 'no') {
      await d.prepare(`UPDATE bcast SET status='cancel' WHERE id=?1 AND status='draft'`).bind(id).run();
      return ans('Рассылка отменена');
    }
    const bc = await d.prepare(`SELECT status FROM bcast WHERE id=?1`).bind(id).first('status');
    if (m[1] === 'go' && bc !== 'draft') return ans('Эта рассылка уже запущена или отменена');
    if (cq.message) {
      ctx.waitUntil(tg(env, 'editMessageReplyMarkup', { chat_id: cq.message.chat.id, message_id: cq.message.message_id,
        reply_markup: { inline_keyboard: [] } }));
    }
    ctx.waitUntil(bcSend(env, d, id, Number(owner)));
    return ans('Отправляю…');
  }
  return ans('');
}

// ---------- запросы из приложения ----------
// ---------- защита от накрутки ----------
// Лимит запросов с одного IP (в памяти воркера, грубо, но бесплатно)
const RL = new Map();
function limited(request, kind, perMin) {
  const ip = request.headers.get('CF-Connecting-IP') || 'x';
  const k = kind + ':' + ip, now = Date.now();
  let e = RL.get(k);
  if (!e || now - e.t > 60e3) { e = { t: now, n: 0 }; RL.set(k, e); }
  e.n++;
  if (RL.size > 5000) RL.clear();
  return e.n > perMin;
}
// Дневные счётчики для анонимов из браузера (чтобы спам не съел лимит записей D1)
const dayKey = k => k + ':' + new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
async function dayCount(d, k) { return Number(await d.prepare(`SELECT v FROM meta WHERE k=?1`).bind(dayKey(k)).first('v')) || 0; }
async function dayInc(d, k) {
  await d.prepare(`INSERT INTO meta (k, v) VALUES (?1, '1') ON CONFLICT(k) DO UPDATE SET v=CAST(v AS INTEGER)+1`).bind(dayKey(k)).run();
}
const CAP = { wnew: 3000, wsess: 20000, wfb: 30, wfbNotify: 10, err: 500 };
// Кто прислал запрос: пользователь Telegram (подпись проверена) или аноним из браузера.
// null — запрос поддельный.
async function appUser(j, env) {
  if (env.BOT_TOKEN && j.init) {
    const user = await checkInit(String(j.init), env.BOT_TOKEN);
    return user && user.id ? { id: 'tg' + user.id, user } : null;
  }
  const u = String(j.u || '');
  if (/^w[a-z0-9]{8,24}$/.test(u)) return { id: u, anon: true };
  // Без токена бота подпись проверить нечем — принимаем как раньше
  if (!env.BOT_TOKEN && /^tg\d{1,15}$/.test(u)) return { id: u };
  return null;
}
const bad = () => new Response('bad', { status: 400, headers: CORS });

// Отметка открытия: {init: подпись Telegram или u: "w<случайный id>", p: платформа, s: источник}
async function onOpen(request, env) {
  if (limited(request, 'open', 20)) return new Response('slow', { status: 429, headers: CORS });
  const d = await db(env).catch(() => null);
  if (!d) return new Response('no db', { headers: CORS });
  let j;
  try { j = JSON.parse(await request.text()); } catch { return bad(); }
  const who_ = await appUser(j, env);
  if (!who_) return bad();
  const u = who_.id;
  const p = String(j.p || 'unknown').replace(/[^\w]/g, '').slice(0, 16) || 'unknown';
  const s = String(j.s || '').replace(/[^\w-]/g, '').slice(0, 32);
  const now = Date.now();
  const old = await d.prepare(`SELECT last FROM app_users WHERE id=?1`).bind(u).first('last');
  if (old == null) {
    if (who_.anon) {
      if (await dayCount(d, 'wnew') >= CAP.wnew) return new Response('cap', { headers: CORS });
      await dayInc(d, 'wnew');
    }
    await d.prepare(`INSERT OR IGNORE INTO app_users (id, first, last, plat, src, opens) VALUES (?1, ?2, ?2, ?3, ?4, 1)`).bind(u, now, p, s).run();
  } else if (now - old > 60e3) {
    await d.prepare(`UPDATE app_users SET last=?2, plat=?3, opens=opens+1 WHERE id=?1`).bind(u, now, p).run();
  }
  return new Response('ok', { headers: CORS });
}

// Пульс приложения: {s: id захода, u: id пользователя, t: вкладка}
async function onPing(request, env) {
  if (limited(request, 'ping', 60)) return new Response('slow', { status: 429, headers: CORS });
  const d = await db(env).catch(() => null);
  if (!d) return new Response('no db', { headers: CORS });
  let j;
  try { j = JSON.parse(await request.text()); } catch { return bad(); }
  const sid = String(j.s || ''), tab = String(j.t || '');
  if (!/^[a-z0-9]{8,32}$/.test(sid)) return bad();
  const who_ = await appUser(j, env);
  if (!who_) return bad();
  const u = who_.id, now = Date.now();
  const cur = await d.prepare(`SELECT uid, last FROM sess WHERE id=?1`).bind(sid).first();
  const st = [];
  if (!cur) {
    if (who_.anon) {
      if (await dayCount(d, 'wsess') >= CAP.wsess) return new Response('cap', { headers: CORS });
      st.push(d.prepare(`INSERT INTO meta (k, v) VALUES (?1, '1') ON CONFLICT(k) DO UPDATE SET v=CAST(v AS INTEGER)+1`).bind(dayKey('wsess')));
    }
    st.push(d.prepare(`INSERT OR IGNORE INTO sess (id, uid, start, last) VALUES (?1, ?2, ?3, ?3)`).bind(sid, u, now));
  } else if (cur.uid === u && now - cur.last > 20e3 && now - cur.last < 600e3) {
    st.push(d.prepare(`UPDATE sess SET last=?2, pings=pings+1 WHERE id=?1`).bind(sid, now));
  } else if (cur.uid !== u) return bad();
  if (/^[a-z]{2,8}$/.test(tab) && (st.length || cur)) st.push(d.prepare(`INSERT OR IGNORE INTO stabs (sid, tab) VALUES (?1, ?2)`).bind(sid, tab));
  if (Math.random() < 0.002) {
    const old = now - 90 * 86400e3;
    st.push(d.prepare(`DELETE FROM stabs WHERE sid IN (SELECT id FROM sess WHERE last<?1)`).bind(old));
    st.push(d.prepare(`DELETE FROM sess WHERE last<?1`).bind(old));
  }
  if (st.length) await d.batch(st);
  return new Response('ok', { headers: CORS });
}

// Отзыв из приложения: {init: Telegram.WebApp.initData, u: id браузера, r: 1-5, tags: [...], t: текст}
async function onAppFeedback(request, env, ctx) {
  if (limited(request, 'fb', 5)) return new Response(JSON.stringify({ ok: false, error: 'limit' }), { status: 429, headers: { ...CORS, 'Content-Type': 'application/json' } });
  const d = await db(env).catch(() => null);
  const out = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
  if (!d) return out({ ok: false, error: 'no db' }, 503);
  let j;
  try { j = JSON.parse(await request.text()); } catch { return out({ ok: false }, 400); }
  const text = String(j.t || '').trim().slice(0, 3000);
  const rating = [1, 2, 3, 4, 5].includes(Number(j.r)) ? Number(j.r) : null;
  const tags = (Array.isArray(j.tags) ? j.tags : []).map(x => String(x).slice(0, 40)).slice(0, 6).join(', ');
  if (!text && !rating && !tags) return out({ ok: false, error: 'empty' }, 400);

  let user = null;
  if (j.init && env.BOT_TOKEN) user = await checkInit(String(j.init), env.BOT_TOKEN);
  let uid, chat = null, name;
  if (user && user.id) {
    uid = String(user.id); chat = user.id; name = who(user);
  } else {
    if (j.init && env.BOT_TOKEN) return out({ ok: false }, 400); // подпись не сошлась
    uid = String(j.u || '');
    if (!/^w[a-z0-9]{8,24}$/.test(uid)) return out({ ok: false }, 400);
    name = 'без Telegram (браузер)';
  }
  if (await tooMany(d, uid)) return out({ ok: false, error: 'limit' }, 429);
  let notify = true;
  if (!chat) {
    const n = await dayCount(d, 'wfb');
    if (n >= CAP.wfb) return out({ ok: false, error: 'limit' }, 429);
    await dayInc(d, 'wfb');
    notify = n < CAP.wfbNotify;
  }
  const f = { uid, chat, name, src: 'app', rating, tags, text };
  const id = await saveFeedback(d, f);
  if (notify) ctx.waitUntil(notifyOwner(env, d, id, f));
  return out({ ok: true });
}

// ---------- итоги после каждой игры ----------
// Ключ для GitHub Actions, который опрашивает OpenDota и присылает сюда готовые итоги
async function ghKey(env) { return (await sha256hex('gh:' + env.BOT_TOKEN)).slice(0, 40); }
const J = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// Подписка из приложения: {init, acc, on, soft}
async function onSub(request, env) {
  if (limited(request, 'sub', 10)) return J({ ok: false }, 429);
  const d = await db(env).catch(() => null);
  if (!d || !env.BOT_TOKEN) return J({ ok: false, error: 'off' }, 503);
  let j;
  try { j = JSON.parse(await request.text()); } catch { return J({ ok: false }, 400); }
  const user = await checkInit(String(j.init || ''), env.BOT_TOKEN);
  if (!user || !user.id) return J({ ok: false, error: 'tg' }, 403);
  if (j.on === false) {
    await d.prepare(`UPDATE subs SET on_=0 WHERE uid=?1`).bind(user.id).run();
    return J({ ok: true, on: false });
  }
  const acc = String(j.acc || '');
  if (!/^\d{3,12}$/.test(acc)) return J({ ok: false }, 400);
  await d.prepare(`INSERT INTO subs (uid, acc, last, on_, soft, ts) VALUES (?1, ?2, 0, 1, ?3, ?4)
    ON CONFLICT(uid) DO UPDATE SET acc=?2, on_=1, soft=?3, ts=?4, last=CASE WHEN acc=?2 THEN last ELSE 0 END`).bind(user.id, acc, j.soft ? 1 : 0, Date.now()).run();
  return J({ ok: true, on: true });
}
async function onSubState(request, env) {
  const d = await db(env).catch(() => null);
  if (!d || !env.BOT_TOKEN) return J({ on: false });
  let j;
  try { j = JSON.parse(await request.text()); } catch { return J({ on: false }); }
  const user = await checkInit(String(j.init || ''), env.BOT_TOKEN);
  if (!user || !user.id) return J({ on: false });
  const s = await d.prepare(`SELECT acc, on_ FROM subs WHERE uid=?1`).bind(user.id).first();
  return J({ on: !!(s && s.on_), acc: s && s.acc });
}
// GitHub сам подтверждает, что запрос пришёл из нашего репозитория (подписанный токен
// GitHub Actions, OIDC). Поэтому никакой ключ в настройки GitHub добавлять не нужно.
const GH_REPO = 's2jtd6pbpj-tech/Dota-intellect-', GH_ISS = 'https://token.actions.githubusercontent.com';
let ghJwks = null, ghJwksAt = 0;
function b64u(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); }
async function ghOidc(tok) {
  try {
    if (!tok) return false;
    const [h, p, sig] = tok.split('.');
    const H = JSON.parse(new TextDecoder().decode(b64u(h))), P = JSON.parse(new TextDecoder().decode(b64u(p)));
    const now = Date.now() / 1000;
    if (H.alg !== 'RS256' || P.iss !== GH_ISS || P.aud !== 'dota-intellect' || P.repository !== GH_REPO
      || P.ref !== 'refs/heads/main' || !(P.exp > now) || !(P.iat < now + 60)) return false;
    if (!ghJwks || Date.now() - ghJwksAt > 36e5) {
      ghJwks = (await (await fetch(GH_ISS + '/.well-known/jwks')).json()).keys; ghJwksAt = Date.now();
    }
    const jwk = ghJwks.find(k => k.kid === H.kid);
    if (!jwk) { ghJwks = null; return false; }
    const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(sig), new TextEncoder().encode(h + '.' + p));
  } catch { return false; }
}
// Для GitHub Actions: список подписок и отправка итогов
async function onGH(request, url, env) {
  const d = await db(env).catch(() => null);
  if (!d || !env.BOT_TOKEN) return J({ ok: false }, 503);
  const key = request.headers.get('X-Key');
  if (!(key && key === await ghKey(env)) && !(await ghOidc(request.headers.get('X-GH-OIDC')))) return J({ ok: false }, 403);
  if (url.pathname === '/gh/subs') {
    const r = await d.prepare(`SELECT uid, acc, last, soft FROM subs WHERE on_=1 ORDER BY ts DESC LIMIT 2000`).all();
    return J({ ok: true, subs: r.results });
  }
  if (url.pathname === '/gh/notify' && request.method === 'POST') {
    const j = await request.json();
    let sent = 0, failed = 0;
    for (const it of (j.items || []).slice(0, 40)) {
      const uid = Number(it.uid), last = Number(it.last) || 0;
      if (!uid) continue;
      if (it.text) {
        const kb = { inline_keyboard: [
          [{ text: '🔍 Открыть разбор', web_app: { url: APP + '#m=' + last } }],
          [{ text: '🔕 Отключить итоги', callback_data: 'unsub' }]
        ] };
        let res = { ok: false };
        // Картинка-итог (рисует GitHub): если не ушла — отправляем просто текст
        if (typeof it.photo === 'string' && it.photo.length < 1400000 && /^[A-Za-z0-9+/=]+$/.test(it.photo)) {
          const fd = new FormData();
          fd.append('chat_id', String(uid));
          fd.append('photo', new Blob([Uint8Array.from(atob(it.photo), c => c.charCodeAt(0))], { type: 'image/jpeg' }), 'itog.jpg');
          fd.append('caption', String(it.text).slice(0, 1000));
          fd.append('reply_markup', JSON.stringify(kb));
          res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendPhoto`, { method: 'POST', body: fd }).then(x => x.json()).catch(e => ({ ok: false, description: String(e) }));
        }
        if (!res.ok && !/blocked|deactivated|not found/i.test(res.description || ''))
          res = await tg(env, 'sendMessage', { chat_id: uid, text: String(it.text).slice(0, 1500), reply_markup: kb });
        if (res.ok) sent++;
        else { failed++; if (/blocked|deactivated|not found/i.test(res.description || '')) await d.prepare(`UPDATE subs SET on_=0 WHERE uid=?1`).bind(uid).run(); }
      }
      if (last) await d.prepare(`UPDATE subs SET last=?2 WHERE uid=?1 AND last<?2`).bind(uid, last).run();
    }
    return J({ ok: true, sent, failed });
  }
  return J({ ok: false }, 404);
}

// Картинка-итог: приложение присылает картинку, бот кладёт её человеку в чат — оттуда её легко переслать друзьям
async function onCard(request, env) {
  if (limited(request, 'card', 6)) return J({ ok: false, error: 'limit' }, 429);
  if (!env.BOT_TOKEN) return J({ ok: false, error: 'off' }, 503);
  let j;
  try { j = JSON.parse(await request.text()); } catch { return J({ ok: false }, 400); }
  const user = await checkInit(String(j.init || ''), env.BOT_TOKEN);
  if (!user || !user.id) return J({ ok: false, error: 'tg' }, 403);
  const m = String(j.img || '').match(/^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/);
  if (!m || m[2].length > 1400000) return J({ ok: false }, 400);
  const bin = Uint8Array.from(atob(m[2]), c => c.charCodeAt(0));
  const fd = new FormData();
  fd.append('chat_id', String(user.id));
  fd.append('photo', new Blob([bin], { type: 'image/' + m[1] }), 'itog.' + (m[1] === 'png' ? 'png' : 'jpg'));
  fd.append('caption', (String(j.caption || '').slice(0, 600) + '\n\nКто ты в своей последней игре? 👉 t.me/DotaIntellectBot?startapp=card').trim());
  fd.append('reply_markup', JSON.stringify({ inline_keyboard: [[{ text: '⚔️ Узнать, кто ты', url: 'https://t.me/DotaIntellectBot?startapp=card' }]] }));
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendPhoto`, { method: 'POST', body: fd }).then(x => x.json()).catch(e => ({ ok: false, description: String(e) }));
  return J({ ok: !!r.ok, error: r.ok ? undefined : 'tg_send' }, r.ok ? 200 : 502);
}

// Ошибки JavaScript с телефонов: {m, src, l, ua, tab}
async function onErr(request, env) {
  if (limited(request, 'err', 10)) return new Response('slow', { status: 429, headers: CORS });
  const d = await db(env).catch(() => null);
  if (!d) return new Response('no db', { headers: CORS });
  let j;
  try { j = JSON.parse(await request.text()); } catch { return bad(); }
  const msg = String(j.m || '').slice(0, 300), src = String(j.src || '').slice(0, 80);
  if (!msg) return bad();
  if (await dayCount(d, 'err') >= CAP.err) return new Response('cap', { headers: CORS });
  const h = (await sha256hex(msg + '|' + src + '|' + (j.l || 0))).slice(0, 24), now = Date.now();
  await d.batch([
    d.prepare(`INSERT INTO errs (h, first, last, n, msg, src, ua, tab) VALUES (?1, ?2, ?2, 1, ?3, ?4, ?5, ?6)
      ON CONFLICT(h) DO UPDATE SET last=?2, n=n+1, ua=?5, tab=?6`).bind(h, now, msg, src + ':' + (Number(j.l) || 0), String(j.ua || '').slice(0, 160), String(j.tab || '').slice(0, 10)),
    d.prepare(`INSERT INTO meta (k, v) VALUES (?1, '1') ON CONFLICT(k) DO UPDATE SET v=CAST(v AS INTEGER)+1`).bind(dayKey('err'))
  ]);
  return new Response('ok', { headers: CORS });
}
async function errors(d) {
  const r = await d.prepare(`SELECT * FROM errs WHERE last>?1 ORDER BY n DESC, last DESC LIMIT 10`).bind(Date.now() - 7 * 86400e3).all();
  if (!r.results.length) return '✅ За 7 дней ошибок у пользователей не было.';
  return '🐞 Ошибки за 7 дней (частые сверху):\n\n' + r.results.map(e =>
    `×${e.n} · последняя ${msk(e.last)}${e.tab ? ' · вкладка ' + e.tab : ''}\n${e.msg}\n${e.src}\n${(e.ua.match(/(iPhone|Android[^;)]*|Windows|Mac OS X|Telegram[^ ]*)/) || [''])[0]}`
  ).join('\n\n').slice(0, 4000);
}

// Запасной путь к OpenDota (если у телефона не вышло напрямую). Ответы кэшируются в D1:
// разобранный матч — на сутки, остальное — на 5–10 минут.
async function onOD(request, url, env, ctx) {
  const path = url.pathname.slice(4);
  if (!/^(matches\/\d{6,12}|players\/\d{1,12}(\/recentMatches)?)$/.test(path)) return bad();
  const d = await db(env).catch(() => null), now = Date.now();
  const hdr = x => ({ ...CORS, 'Content-Type': 'application/json', 'X-Cache': x });
  if (d) {
    const c = await d.prepare(`SELECT body, exp FROM odc WHERE k=?1`).bind(path).first();
    if (c && c.exp > now) return new Response(c.body, { headers: hdr('hit') });
  }
  if (limited(request, 'od', 30)) return new Response('slow', { status: 429, headers: CORS });
  // Ключ OpenDota (секрет OD_KEY), если появится: без него у общих адресов Cloudflare
  // быстро кончается бесплатный дневной лимит
  const r = await fetch('https://api.opendota.com/api/' + path + (env.OD_KEY ? '?api_key=' + encodeURIComponent(env.OD_KEY) : ''), { headers: { 'User-Agent': 'dota-intellect' } });
  const body = await r.text();
  if (r.ok && d && body.length < 1500000) {
    let ttl = 300e3;
    if (path.startsWith('matches/')) ttl = body.includes('"obs_log"') ? 86400e3 : 600e3;
    ctx.waitUntil(d.batch([
      d.prepare(`INSERT INTO odc (k, exp, body) VALUES (?1, ?2, ?3) ON CONFLICT(k) DO UPDATE SET exp=?2, body=?3`).bind(path, now + ttl, body),
      d.prepare(`DELETE FROM odc WHERE exp<?1`).bind(now - 86400e3)
    ]).catch(() => {}));
  }
  return new Response(body, { status: r.status, headers: hdr('miss') });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/gh/')) return onGH(request, url, env).catch(() => J({ ok: false }, 500));
    if (url.pathname === '/sub' || url.pathname === '/substate' || url.pathname === '/card') {
      if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
      if (request.method === 'POST') {
        const h = url.pathname === '/sub' ? onSub(request, env) : url.pathname === '/card' ? onCard(request, env) : onSubState(request, env);
        return h.catch(() => J({ ok: false }, 500));
      }
    }
    if (url.pathname.startsWith('/od/')) {
      if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
      if (request.method === 'GET') return onOD(request, url, env, ctx).catch(() => new Response('err', { status: 502, headers: CORS }));
    }
    if (url.pathname === '/open' || url.pathname === '/fb' || url.pathname === '/ping' || url.pathname === '/err') {
      if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
      if (request.method === 'POST') {
        const h = url.pathname === '/open' ? onOpen(request, env)
          : url.pathname === '/ping' ? onPing(request, env)
          : url.pathname === '/err' ? onErr(request, env) : onAppFeedback(request, env, ctx);
        return h.catch(() => new Response('err', { status: 500, headers: CORS }));
      }
    }
    if (request.method !== 'POST') return new Response('ok');

    // С токеном принимаем только запросы Telegram с секретом вебхука.
    // Если секрета нет (первый запуск после добавления токена) — один раз
    // перерегистрируем вебхук с секретом, а этот запрос пропускаем.
    // Если токен неверный и вебхук не ставится — работаем как без токена.
    if (env.BOT_TOKEN) {
      const got = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
      if (got !== await hookSecret(env)) {
        if (await setup(env, url.origin)) return new Response('ok');
        env = { ...env, BOT_TOKEN: '' };
      }
    }

    let update;
    try { update = await request.json(); } catch { return new Response('ok'); }
    try {
      if (update.callback_query) return await onCallback(update.callback_query, env, ctx);
      const msg = update.message;
      if (!msg || !msg.chat || msg.chat.type !== 'private') return new Response('ok');
      return await onMessage(msg, env, ctx);
    } catch (e) {
      console.log('error', e && e.stack || e);
      return new Response('ok');
    }
  },

  // Необязательно: если добавить Cron Trigger, большие рассылки допишутся сами.
  async scheduled(event, env, ctx) {
    const d = await db(env).catch(() => null);
    if (!d) return;
    const bc = await d.prepare(`SELECT id FROM bcast WHERE status='sending' ORDER BY id LIMIT 1`).first('id');
    if (bc) await bcSend(env, d, bc, null);
  }
};
