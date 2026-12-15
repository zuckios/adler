// Сервер сайта ADLER (Cloudflare Worker): заявки в Telegram, заказы, приём оплат Payme и Click.
// База D1 подключается под именем DB. Таблицы создаются сами при первом входе менеджера.
//
// Секреты (Settings → Variables and Secrets → тип Secret):
//   ADMIN_KEY         пароль менеджера для manager.html, не короче 16 символов
//   PAYME_KEY         ключ кассы Payme (на время проверки в песочнице — TEST_KEY)
//   CLICK_SECRET_KEY  SECRET_KEY сервиса Click
//   BOT_TOKEN         токен Telegram-бота
// Обычные переменные (тип Text):
//   SITE_URL          https://adler-premium.uz
//   ALLOWED_ORIGIN    адреса сайта через запятую (если пусто — берётся SITE_URL)
//   CHAT_ID           id группы Telegram
//   PAYME_MERCHANT_ID id кассы Payme
//   PAYME_CHECKOUT    https://checkout.paycom.uz (песочница: https://test.paycom.uz)
//   PAYME_ACCOUNT     имя поля счёта в кассе Payme, по умолчанию order_id
//   CLICK_MERCHANT_ID, CLICK_SERVICE_ID
//   SELLER_BANK, SELLER_ACCOUNT, SELLER_MFO, SELLER_DIRECTOR  реквизиты для счёта
//
// Все суммы внутри — целые тийины (1 сум = 100 тийин).

const PAYME_TTL = 43200000;      // 12 часов, требование Payme
const CLICK_STALE = 15 * 60000;  // через сколько брошенный платёж Click можно сменить другим
const VAT = 12;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS orders(
    id INTEGER PRIMARY KEY, token TEXT NOT NULL UNIQUE, created INTEGER NOT NULL,
    buyer_type TEXT NOT NULL, buyer TEXT NOT NULL, inn TEXT NOT NULL, phone TEXT NOT NULL,
    items TEXT NOT NULL, total INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'new', lock TEXT, provider TEXT, paid_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS payme_tx(
    id TEXT PRIMARY KEY, order_id INTEGER NOT NULL, amount INTEGER NOT NULL, time INTEGER NOT NULL,
    create_time INTEGER NOT NULL, perform_time INTEGER NOT NULL DEFAULT 0, cancel_time INTEGER NOT NULL DEFAULT 0,
    state INTEGER NOT NULL DEFAULT 1, reason INTEGER, fiscal TEXT)`,
  `CREATE TABLE IF NOT EXISTS click_tx(
    id INTEGER PRIMARY KEY, trans_id TEXT NOT NULL UNIQUE, order_id INTEGER NOT NULL,
    created INTEGER NOT NULL, state INTEGER NOT NULL DEFAULT 0)`,
];

export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname.replace(/\/+$/, '');
    if (path === '/payme') return payme(request, env, ctx);
    if (path === '/click') return click(request, env, ctx);

    const origin = request.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGIN || env.SITE_URL || '').split(',').map(s => s.trim().replace(/\/$/, '')).filter(Boolean);
    const ok = allowed.includes(origin);
    const cors = {
      'Access-Control-Allow-Origin': ok ? origin : 'null',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Vary': 'Origin', 'Cache-Control': 'no-store',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const reply = (data, status = 200) => Response.json(data, { status, headers: cors });
    if (!ok) return reply({ error: 'Запрос не с сайта' }, 403);
    try {
      if (path === '/lead' && request.method === 'POST') return await lead(request, env, reply);
      if (path === '/order' && request.method === 'GET') return await publicOrder(request, env, reply);
      if (path.startsWith('/admin/')) return await admin(path, request, env, ctx, reply);
      return reply({ error: 'Не найдено' }, 404);
    } catch (e) {
      console.error(e);
      return reply({ error: 'Ошибка сервера' }, 500);
    }
  },
};

/* ---------- заявки ---------- */
async function lead(request, env, reply) {
  let d;
  try { d = await request.json(); } catch { return reply({ error: 'Неверный запрос' }, 400); }
  const text = String(d?.text || '').slice(0, 3500).trim();
  if (text.length < 5) return reply({ error: 'Пустая заявка' }, 400);
  const sent = await telegram(env, `🟡 ${text}\n\nОформить заказ: ${site(env)}/manager.html`);
  return sent ? reply({ ok: true }) : reply({ error: 'Telegram недоступен' }, 502);
}

async function telegram(env, text) {
  if (!env.BOT_TOKEN || !env.CHAT_ID) return false;
  try {
    const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: env.CHAT_ID, text, disable_web_page_preview: true }),
    });
    return r.ok;
  } catch { return false; }
}
const site = env => (env.SITE_URL || '').replace(/\/$/, '');
const sum = t => (t / 100).toLocaleString('ru-RU') + ' сум';
const notify = (env, ctx, text) => ctx.waitUntil(telegram(env, text));

/* ---------- заказы ---------- */
const getOrder = (env, id) => env.DB.prepare('SELECT * FROM orders WHERE id=?').bind(id).first();
const orderId = v => (/^\d{1,12}$/.test(String(v ?? '')) ? Number(v) : 0);

async function publicOrder(request, env, reply) {
  const token = new URL(request.url).searchParams.get('t') || '';
  if (!/^[0-9a-f]{32}$/.test(token)) return reply({ error: 'Заказ не найден' }, 404);
  const o = await env.DB.prepare('SELECT * FROM orders WHERE token=?').bind(token).first();
  if (!o) return reply({ error: 'Заказ не найден' }, 404);
  const out = {
    id: o.id, created: o.created, buyer_type: o.buyer_type, buyer: o.buyer, inn: o.inn,
    items: JSON.parse(o.items).map(({ title, qty, price }) => ({ title, qty, price })),
    total: o.total, vat: Math.round(o.total * VAT / (100 + VAT)), status: o.status,
  };
  if (o.buyer_type === 'company') {
    if (env.SELLER_BANK && env.SELLER_ACCOUNT && env.SELLER_MFO)
      out.seller = { bank: env.SELLER_BANK, account: env.SELLER_ACCOUNT, mfo: env.SELLER_MFO, director: env.SELLER_DIRECTOR || '' };
  } else if (o.status === 'new' || o.status === 'locked') {
    const back = `${site(env)}/pay.html?o=${token}`;
    if (env.PAYME_MERCHANT_ID && env.PAYME_KEY)
      out.payme = `${(env.PAYME_CHECKOUT || 'https://checkout.paycom.uz').replace(/\/$/, '')}/` +
        btoa(`m=${env.PAYME_MERCHANT_ID};ac.${env.PAYME_ACCOUNT || 'order_id'}=${o.id};a=${o.total};l=ru;c=${back}`);
    if (env.CLICK_MERCHANT_ID && env.CLICK_SERVICE_ID && env.CLICK_SECRET_KEY)
      out.click = 'https://my.click.uz/services/pay/?' + new URLSearchParams({
        service_id: env.CLICK_SERVICE_ID, merchant_id: env.CLICK_MERCHANT_ID,
        amount: (o.total / 100).toFixed(2), transaction_param: String(o.id), return_url: back,
      });
  }
  return reply(out);
}

async function same(a, b) {
  const h = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([h(a), h(b)]);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

async function admin(path, request, env, ctx, reply) {
  const key = (request.headers.get('Authorization') || '').replace(/^Bearer /, '');
  if (!env.ADMIN_KEY || env.ADMIN_KEY.length < 16) return reply({ error: 'На сервере не задан ADMIN_KEY (от 16 символов)' }, 503);
  if (!await same(key, env.ADMIN_KEY)) return reply({ error: 'Неверный пароль' }, 401);
  await env.DB.batch(SCHEMA.map(s => env.DB.prepare(s)));

  if (path === '/admin/orders' && request.method === 'GET') {
    const { results } = await env.DB.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 100').all();
    return reply({ orders: results.map(o => ({ ...o, items: JSON.parse(o.items), url: `${site(env)}/pay.html?o=${o.token}` })) });
  }
  if (path === '/admin/orders' && request.method === 'POST') {
    let d;
    try { d = await request.json(); } catch { return reply({ error: 'Неверный запрос' }, 400); }
    const s = (v, n) => String(v ?? '').trim().slice(0, n);
    const type = d?.buyer_type === 'company' ? 'company' : 'person';
    const buyer = s(d?.buyer, 200), phone = s(d?.phone, 40), inn = s(d?.inn, 20);
    if (!buyer) return reply({ error: 'Укажите покупателя' }, 400);
    if (type === 'company' && !/^\d{9}$/.test(inn)) return reply({ error: 'ИНН компании — 9 цифр' }, 400);
    const items = (Array.isArray(d.items) ? d.items : []).slice(0, 50).map(i => ({
      title: s(i?.title, 300), qty: Number(i?.qty), price: Math.round(Number(i?.price) * 100),
      ikpu: s(i?.ikpu, 30), pack: s(i?.pack, 30),
    }));
    if (!items.length || items.some(i => !i.title || !Number.isInteger(i.qty) || i.qty < 1 || i.qty > 10000 || !Number.isSafeInteger(i.price) || i.price < 1))
      return reply({ error: 'Проверьте товары: название, количество и цена обязательны' }, 400);
    const total = items.reduce((a, i) => a + i.qty * i.price, 0);
    if (!Number.isSafeInteger(total)) return reply({ error: 'Слишком большая сумма' }, 400);
    const token = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
    const r = await env.DB.prepare(
      `INSERT INTO orders(id,token,created,buyer_type,buyer,inn,phone,items,total)
       SELECT COALESCE(MAX(id),1000)+1,?,?,?,?,?,?,?,? FROM orders RETURNING id`)
      .bind(token, Date.now(), type, buyer, inn, phone, JSON.stringify(items), total).first();
    return reply({ id: r.id, url: `${site(env)}/pay.html?o=${token}` });
  }
  const m = path.match(/^\/admin\/orders\/(\d{1,12})\/(paid|cancel|refund)$/);
  if (m && request.method === 'POST') {
    const id = Number(m[1]);
    const q = {
      paid: env.DB.prepare(`UPDATE orders SET status='paid',provider='bank',paid_at=? WHERE id=? AND status='new'`).bind(Date.now(), id),
      cancel: env.DB.prepare(`UPDATE orders SET status='cancelled' WHERE id=? AND status='new'`).bind(id),
      // Возврат Payme приходит от самой Payme (CancelTransaction), вручную отмечаются только банк и Click.
      refund: env.DB.prepare(`UPDATE orders SET status='refunded' WHERE id=? AND status='paid' AND provider<>'payme'`).bind(id),
    }[m[2]];
    const r = await q.run();
    if (!r.meta.changes) return reply({ error: 'Статус заказа уже изменился или действие недоступно. Обновите список.' }, 409);
    return reply({ ok: true });
  }
  return reply({ error: 'Не найдено' }, 404);
}

/* ---------- резерв заказа: один заказ одновременно оплачивает только один платёж ---------- */
async function freeStale(env, o) {
  if (!o || o.status !== 'locked') return o;
  const i = o.lock.indexOf(':'), kind = o.lock.slice(0, i), ref = o.lock.slice(i + 1), now = Date.now();
  const free = env.DB.prepare(`UPDATE orders SET status='new',lock=NULL WHERE id=? AND lock=? AND status='locked'`).bind(o.id, o.lock);
  if (kind === 'payme') {
    const tx = await env.DB.prepare('SELECT * FROM payme_tx WHERE id=?').bind(ref).first();
    if (tx && !(tx.state === 1 && now - tx.time > PAYME_TTL)) return o;
    await env.DB.batch([
      env.DB.prepare('UPDATE payme_tx SET state=-1,reason=4,cancel_time=? WHERE id=? AND state=1').bind(now, ref), free]);
  } else {
    const tx = await env.DB.prepare('SELECT * FROM click_tx WHERE trans_id=?').bind(ref).first();
    if (tx && now - tx.created < CLICK_STALE) return o;
    await env.DB.batch([
      env.DB.prepare('UPDATE click_tx SET state=-1 WHERE trans_id=? AND state=0').bind(ref), free]);
  }
  return getOrder(env, o.id);
}
const claim = (env, id, lock) =>
  env.DB.prepare(`UPDATE orders SET status='locked',lock=? WHERE id=? AND status='new'`).bind(lock, id);
const markPaid = (env, id, lock, provider, at) =>
  env.DB.prepare(`UPDATE orders SET status='paid',provider=?,paid_at=? WHERE id=? AND lock=? AND status='locked'`).bind(provider, at, id, lock);

/* ---------- Payme Merchant API (JSON-RPC) ---------- */
class RpcError extends Error { constructor(code, msg, data) { super(msg[0]); this.code = code; this.msg = msg; this.data = data; } }
const E = {
  auth: ['Недостаточно привилегий', 'Huquqlar yetarli emas', 'Insufficient privileges'],
  amount: ['Неверная сумма', "Noto'g'ri summa", 'Invalid amount'],
  order: ['Заказ не найден', 'Buyurtma topilmadi', 'Order not found'],
  busy: ['Заказ уже оплачен, отменён или оплачивается', "Buyurtma to'langan, bekor qilingan yoki to'lanmoqda", 'Order is paid, cancelled or being paid'],
  tx: ['Транзакция не найдена', 'Tranzaksiya topilmadi', 'Transaction not found'],
  state: ['Невозможно выполнить операцию', "Amalni bajarib bo'lmaydi", 'Operation is not possible'],
  sys: ['Системная ошибка', 'Tizim xatosi', 'System error'],
  method: ['Метод не найден', 'Metod topilmadi', 'Method not found'],
  parse: ['Неверный запрос', "Noto'g'ri so'rov", 'Invalid request'],
};

async function payme(request, env, ctx) {
  let id = null;
  const fail = (code, msg, data) => Response.json({ jsonrpc: '2.0', id, error: { code, message: { ru: msg[0], uz: msg[1], en: msg[2] }, data: data ?? null } });
  try {
    if (request.method !== 'POST') return fail(-32300, E.parse);
    let req, parsed = true;
    try { req = await request.json(); } catch { parsed = false; }
    id = req?.id ?? null;
    let pass = '';
    try { pass = atob((request.headers.get('Authorization') || '').replace(/^Basic /i, '')).replace(/^[^:]*:/, ''); } catch { /* неверный заголовок */ }
    if (!env.PAYME_KEY || !await same(pass, env.PAYME_KEY)) return fail(-32504, E.auth);
    if (!parsed) return fail(-32700, E.parse);
    if (typeof req?.method !== 'string' || !req.params || typeof req.params !== 'object') return fail(-32600, E.parse);
    if (!Object.hasOwn(PAYME, req.method)) return fail(-32601, E.method, req.method);
    const result = await PAYME[req.method](req.params, env, ctx);
    return Response.json({ jsonrpc: '2.0', id, result });
  } catch (e) {
    if (e instanceof RpcError) return fail(e.code, e.msg, e.data);
    console.error(e);
    return fail(-32400, E.sys);
  }
}

async function paymeOrder(p, env) {
  const field = env.PAYME_ACCOUNT || 'order_id';
  const o = await freeStale(env, await getOrder(env, orderId(p.account?.[field])));
  // Юрлица платят по счёту, карточные платежи для их заказов не принимаем.
  if (!o || o.buyer_type !== 'person') throw new RpcError(-31050, E.order, field);
  if (p.amount !== o.total) throw new RpcError(-31001, E.amount);
  return { o, field };
}
async function paymeTx(p, env) {
  const get = () => env.DB.prepare('SELECT * FROM payme_tx WHERE id=?').bind(String(p.id ?? '')).first();
  let tx = await get();
  if (tx && tx.state === 1 && Date.now() - tx.time > PAYME_TTL) {
    await freeStale(env, await getOrder(env, tx.order_id));
    tx = await get();
  }
  return tx;
}

const PAYME = {
  async CheckPerformTransaction(p, env) {
    const { o, field } = await paymeOrder(p, env);
    if (o.status !== 'new') throw new RpcError(-31051, E.busy, field);
    const items = JSON.parse(o.items), result = { allow: true };
    // Данные для фискального чека отправляются, только если у всех товаров указаны ИКПУ и код упаковки.
    if (items.every(i => i.ikpu && i.pack))
      result.detail = { receipt_type: 0, items: items.map(i => ({ title: i.title, price: i.price, count: i.qty, code: i.ikpu, package_code: i.pack, vat_percent: VAT })) };
    return result;
  },
  async CreateTransaction(p, env) {
    if (typeof p.id !== 'string' || !p.id || !Number.isSafeInteger(p.time)) throw new RpcError(-32600, E.parse);
    const view = t => ({ create_time: t.create_time, transaction: t.id, state: t.state });
    let tx = await paymeTx(p, env);
    if (tx) {
      if (tx.state !== 1) throw new RpcError(-31008, E.state);
      return view(tx);
    }
    const { o, field } = await paymeOrder(p, env);
    if (o.status === 'locked') throw new RpcError(-31008, E.state);
    if (o.status !== 'new') throw new RpcError(-31051, E.busy, field);
    if (Date.now() - p.time > PAYME_TTL) throw new RpcError(-31008, E.state);
    const lock = 'payme:' + p.id;
    await env.DB.batch([
      claim(env, o.id, lock),
      env.DB.prepare(`INSERT OR IGNORE INTO payme_tx(id,order_id,amount,time,create_time)
        SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM orders WHERE id=? AND lock=? AND status='locked')`)
        .bind(p.id, o.id, p.amount, p.time, Date.now(), o.id, lock)]);
    tx = await paymeTx(p, env);
    if (!tx || tx.state !== 1) throw new RpcError(-31008, E.state);
    return view(tx);
  },
  async PerformTransaction(p, env, ctx) {
    let tx = await paymeTx(p, env);
    if (!tx) throw new RpcError(-31003, E.tx);
    if (tx.state === 1) {
      const now = Date.now();
      const [done] = await env.DB.batch([
        env.DB.prepare('UPDATE payme_tx SET state=2,perform_time=? WHERE id=? AND state=1').bind(now, tx.id),
        markPaid(env, tx.order_id, 'payme:' + tx.id, 'payme', now)]);
      if (done.meta.changes) {
        const o = await getOrder(env, tx.order_id);
        notify(env, ctx, `✅ Оплачено через Payme\nЗаказ № ${o.id}: ${sum(o.total)}\n${o.buyer}, ${o.phone}`);
      }
      tx = await paymeTx(p, env);
    }
    if (tx.state !== 2) throw new RpcError(-31008, E.state);
    return { transaction: tx.id, perform_time: tx.perform_time, state: tx.state };
  },
  async CancelTransaction(p, env, ctx) {
    let tx = await paymeTx(p, env);
    if (!tx) throw new RpcError(-31003, E.tx);
    if (tx.state > 0) {
      const now = Date.now(), was = tx.state, lock = 'payme:' + tx.id;
      const [done] = await env.DB.batch([
        env.DB.prepare('UPDATE payme_tx SET state=?,reason=?,cancel_time=? WHERE id=? AND state=?').bind(-was, Number.isInteger(p.reason) ? p.reason : null, now, tx.id, was),
        was === 1
          ? env.DB.prepare(`UPDATE orders SET status='new',lock=NULL WHERE id=? AND lock=? AND status='locked' AND EXISTS(SELECT 1 FROM payme_tx WHERE id=? AND state=-1)`).bind(tx.order_id, lock, tx.id)
          : env.DB.prepare(`UPDATE orders SET status='refunded' WHERE id=? AND lock=? AND status='paid'`).bind(tx.order_id, lock)]);
      if (!done.meta.changes) throw new Error('payme cancel race'); // Payme повторит запрос
      if (was === 2) notify(env, ctx, `↩️ Возврат через Payme\nЗаказ № ${tx.order_id}: ${sum(tx.amount)}`);
      tx = await paymeTx(p, env);
    }
    return { transaction: tx.id, cancel_time: tx.cancel_time, state: tx.state };
  },
  async CheckTransaction(p, env) {
    const t = await paymeTx(p, env);
    if (!t) throw new RpcError(-31003, E.tx);
    return { create_time: t.create_time, perform_time: t.perform_time, cancel_time: t.cancel_time, transaction: t.id, state: t.state, reason: t.reason };
  },
  async GetStatement(p, env) {
    if (!Number.isSafeInteger(p.from) || !Number.isSafeInteger(p.to)) throw new RpcError(-32600, E.parse);
    const { results } = await env.DB.prepare('SELECT * FROM payme_tx WHERE time BETWEEN ? AND ? ORDER BY time').bind(p.from, p.to).all();
    return { transactions: results.map(t => ({
      id: t.id, time: t.time, amount: t.amount, account: { [env.PAYME_ACCOUNT || 'order_id']: String(t.order_id) },
      create_time: t.create_time, perform_time: t.perform_time, cancel_time: t.cancel_time, transaction: t.id, state: t.state, reason: t.reason })) };
  },
  async SetFiscalData(p, env) {
    const t = await paymeTx(p, env);
    if (!t) throw new RpcError(-32001, E.tx);
    if (p.type !== 'PERFORM' && p.type !== 'CANCEL') throw new RpcError(-32602, E.parse, 'type');
    const f = { ...JSON.parse(t.fiscal || '{}'), [p.type]: p.fiscal_data };
    await env.DB.prepare('UPDATE payme_tx SET fiscal=? WHERE id=?').bind(JSON.stringify(f), t.id).run();
    return { success: true };
  },
};

/* ---------- Click SHOP API ---------- */
async function click(request, env, ctx) {
  let p = {};
  const answer = (error, note, extra) => Response.json({
    click_trans_id: Number(p.click_trans_id) || 0, merchant_trans_id: p.merchant_trans_id || '', ...extra, error, error_note: note });
  try {
    if (request.method !== 'POST') return answer(-8, 'Error in request from click');
    p = Object.fromEntries(new URLSearchParams(await request.text()));
    const done = p.action === '1';
    if (!env.CLICK_SECRET_KEY) return answer(-1, 'SIGN CHECK FAILED!');
    const sign = md5([p.click_trans_id, p.service_id, env.CLICK_SECRET_KEY, p.merchant_trans_id, done ? p.merchant_prepare_id : '', p.amount, p.action, p.sign_time].map(v => v ?? '').join(''));
    if (!await same(sign, String(p.sign_string || '').toLowerCase()) || p.service_id !== String(env.CLICK_SERVICE_ID)) return answer(-1, 'SIGN CHECK FAILED!');
    if (!/^\d+$/.test(p.click_trans_id || '')) return answer(-8, 'Error in request from click');
    if (p.action !== '0' && p.action !== '1') return answer(-3, 'Action not found');

    let o = await getOrder(env, orderId(p.merchant_trans_id));
    if (!o || o.buyer_type !== 'person') return answer(-5, 'User does not exist');
    if (Math.round(Number(p.amount) * 100) !== o.total) return answer(-2, 'Incorrect parameter amount');
    const lock = 'click:' + p.click_trans_id;
    const find = () => env.DB.prepare('SELECT * FROM click_tx WHERE trans_id=?').bind(p.click_trans_id).first();
    let tx = await find();

    if (!done) {
      if (Number(p.error) < 0) return answer(-9, 'Transaction cancelled');
      if (!tx) {
        o = await freeStale(env, o);
        if (o.status === 'paid') return answer(-4, 'Already paid');
        if (o.status !== 'new') return answer(-9, 'Transaction cancelled');
        await env.DB.batch([
          claim(env, o.id, lock),
          env.DB.prepare(`INSERT OR IGNORE INTO click_tx(trans_id,order_id,created)
            SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM orders WHERE id=? AND lock=? AND status='locked')`)
            .bind(p.click_trans_id, o.id, Date.now(), o.id, lock)]);
        tx = await find();
      }
      if (!tx || tx.state === -1) return answer(-9, 'Transaction cancelled');
      if (tx.state === 1) return answer(-4, 'Already paid');
      return answer(0, 'Success', { merchant_prepare_id: tx.id });
    }

    if (!tx || String(tx.id) !== p.merchant_prepare_id || tx.order_id !== o.id) return answer(-6, 'Transaction does not exist');
    const ids = { merchant_confirm_id: tx.id };
    if (tx.state === 1) return answer(-4, 'Already paid', ids);
    if (Number(p.error) < 0) {
      await env.DB.batch([
        env.DB.prepare('UPDATE click_tx SET state=-1 WHERE id=? AND state=0').bind(tx.id),
        env.DB.prepare(`UPDATE orders SET status='new',lock=NULL WHERE id=? AND lock=? AND status='locked'`).bind(o.id, lock)]);
      return answer(-9, 'Transaction cancelled', ids);
    }
    if (tx.state === -1) {
      notify(env, ctx, `⚠️ Click прислал оплату по отменённому платежу\nЗаказ № ${o.id}: ${sum(o.total)}\nПлатёж Click ${p.click_paydoc_id || p.click_trans_id}. Проверьте в кабинете Click, вернулись ли деньги покупателю.`);
      return answer(-9, 'Transaction cancelled', ids);
    }
    const [upd] = await env.DB.batch([
      env.DB.prepare('UPDATE click_tx SET state=1 WHERE id=? AND state=0').bind(tx.id),
      markPaid(env, o.id, lock, 'click', Date.now())]);
    if (!upd.meta.changes) {
      tx = await find();
      return tx.state === 1 ? answer(-4, 'Already paid', ids) : answer(-9, 'Transaction cancelled', ids);
    }
    notify(env, ctx, `✅ Оплачено через Click\nЗаказ № ${o.id}: ${sum(o.total)}\n${o.buyer}, ${o.phone}`);
    return answer(0, 'Success', ids);
  } catch (e) {
    console.error(e);
    return answer(-7, 'Failed to update user');
  }
}

/* MD5 нужен только для подписи Click */
export function md5(str) {
  const b = [...new TextEncoder().encode(str)], len = b.length * 8;
  b.push(128);
  while (b.length % 64 !== 56) b.push(0);
  for (let i = 0; i < 8; i++) b.push(Math.floor(len / 2 ** (8 * i)) & 255);
  const R = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  let h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  for (let o = 0; o < b.length; o += 64) {
    const w = Array.from({ length: 16 }, (_, i) => b[o + i * 4] | b[o + i * 4 + 1] << 8 | b[o + i * 4 + 2] << 16 | b[o + i * 4 + 3] << 24);
    let [A, B, C, D] = h;
    for (let i = 0; i < 64; i++) {
      const q = i >> 4;
      const f = q === 0 ? (B & C) | (~B & D) : q === 1 ? (D & B) | (~D & C) : q === 2 ? B ^ C ^ D : C ^ (B | ~D);
      const g = [i, 5 * i + 1, 3 * i + 5, 7 * i][q] % 16;
      const x = (A + f + Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) + w[g]) | 0, r = R[q * 4 + i % 4];
      [A, D, C, B] = [D, C, B, (B + (x << r | x >>> (32 - r))) | 0];
    }
    h = [h[0] + A | 0, h[1] + B | 0, h[2] + C | 0, h[3] + D | 0];
  }
  return h.map(n => [0, 8, 16, 24].map(s => (n >>> s & 255).toString(16).padStart(2, '0')).join('')).join('');
}
