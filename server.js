'use strict';
// Сервер Mini App записи на маникюр. Без внешних зависимостей, нужен Node 18+.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');

try { // .env
  for (const l of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {}
const BOT_TOKEN = process.env.BOT_TOKEN || '', OWNER_ID = String(process.env.OWNER_ID || '8332798713'),
  BASE_URL = (process.env.BASE_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, ''), PORT = +process.env.PORT || 3000,
  DEV_MODE = !!process.env.DEV_MODE, TZ_HOURS = 7; // Новосибирск UTC+7

const DATA = process.env.DATA_DIR || path.join(__dirname, 'data'), UP = path.join(DATA, 'uploads'), DBF = path.join(DATA, 'db.json');
fs.mkdirSync(UP, { recursive: true });
const DEFAULT_RULES = [
  'Важно\nнекоторые дизайны я не смогу повторить один в один, но очень постараюсь, либо мы найдём альтернативу\nдо 16 лет мне нужно согласие родителей, голосового сообщения достаточно',
  'Гигиена\nстерилизация строго по СанПиН, работаю в маске и перчатках',
  'Правила\nопоздание на 15 минут без предупреждения — отмена записи\nопоздание на 10 минут +100 ₽, на 20 минут +200 ₽ и так далее\nесли после вас у меня клиент и опоздание такое сильное, что мы не успеем сделать обычный однотон, мне придётся отменить запись\nпожалуйста, скидывайте исходник и дизайн заранее, мне важно, чтобы каждая из вас ушла довольной\nприходить по одному, мне будет дискомфортно работать при лишних людях',
  'Табу для разговоров\nмои финансы (вне зависимости от личных отношений)\nвсё, что связано с весом и калориями\nвиктимблейминг\nромантизация запрещённых веществ и любых психических расстройств\nнепрошеная критика всего, что связано со мной не как с мастером',
  'Состояние\nприходить только в трезвом состоянии (алко и нарко)',
  'Курение\nкурить на балконе, парить можно на месте. я устойчива к таким запахам, главное, чтобы это не мешало мне видеть ваши руки',
  'Атмосфера\nможем поговорить, помолчать, посмотреть что-нибудь, послушать любую музыку. напишите заранее, если хотите что-то глянуть, чтобы мне не бегать за компом',
  'Убедительная просьба\nприходите вовремя, не заранее. я тоже человек, которому нужен хотя бы минимальный отдых между клиентками 😭'
].join('\n\n');
// [ключ, группа, подпись в панели, текст по умолчанию, многострочное]
const TEXTS = [
  ['tabBook', 'Вкладки', 'Вкладка 1', 'Запись'], ['tabPrice', 'Вкладки', 'Вкладка 2', 'Прайс'], ['tabRules', 'Вкладки', 'Вкладка 3', 'Правила'],
  ['tabPhotos', 'Вкладки', 'Вкладка 4', 'Работы'], ['tabMine', 'Вкладки', 'Вкладка 5', 'Мои записи'],
  ['hLength', 'Запись', 'Заголовок: длина', 'Длина'], ['hDesign', 'Запись', 'Заголовок: дизайн', 'Дизайн'], ['hExtras', 'Запись', 'Заголовок: дополнительно', 'Дополнительно'],
  ['hDate', 'Запись', 'Заголовок: дата', 'Дата'], ['hTime', 'Запись', 'Заголовок: время', 'Время'], ['hComment', 'Запись', 'Заголовок: комментарий', 'Что хочешь на ногтях'],
  ['commentPh', 'Запись', 'Подсказка в поле комментария', 'Идея, цвета, форма. Исходник и дизайн лучше скинуть мне заранее.', 1],
  ['totalLabel', 'Запись', 'Слово «Итого»', 'Итого'], ['totalSplit', 'Запись', 'Под итогом ({sum}, {rest})', 'Предоплата после заявки — {sum} ₽. В день записи останется оплатить {rest} ₽.', 1],
  ['bookPayHint', 'Запись', 'Подсказка в начале записи ({sum})', 'Для подтверждения записи нужна предоплата {sum} ₽. Реквизиты появятся сразу после отправки заявки.', 1],
  ['bookPayPending', 'Запись', 'Подсказка о неоплаченной заявке', 'У тебя есть заявка, которая ждёт предоплату. Переведи её, чтобы мастер мог подтвердить запись.', 1],
  ['ctaBookPay', 'Запись', 'Кнопка отправки заявки с предоплатой ({sum})', 'К предоплате · {sum} ₽'],
  ['toastSentPay', 'Запись', 'Сообщение после заявки с предоплатой ({sum})', 'Заявка отправлена! Переведи {sum} ₽ по реквизитам, чтобы подтвердить запись.', 1],
  ['designHint', 'Запись', 'Под итогом про дизайн', 'Уровень дизайна окончательно определит Аня по исходнику.', 1],
  ['emptySlots', 'Запись', 'Когда нет окошек', 'Свободных окошек пока нет. Загляни позже.', 1],
  ['agree', 'Запись', 'Галочка без предоплаты ([слово] станет ссылкой)', 'Прочитала [правила] и согласна'],
  ['agreePay', 'Запись', 'Галочка с предоплатой', 'Прочитала [правила] и условия предоплаты и согласна'],
  ['ctaBook', 'Запись', 'Кнопка записи (и кнопка в меню бота)', 'Записаться'], ['ctaLen', 'Запись', 'Кнопка: выбери длину', 'Выбери длину'],
  ['ctaDes', 'Запись', 'Кнопка: выбери дизайн', 'Выбери дизайн'], ['ctaTime', 'Запись', 'Кнопка: выбери время', 'Выбери дату и время'],
  ['ctaRules', 'Запись', 'Кнопка: подтверди правила', 'Подтверди правила'], ['toastSent', 'Запись', 'Сообщение после записи', 'Заявка отправлена. Аня подтвердит запись.', 1],
  ['hDesignPrice', 'Прайс', 'Заголовок: дизайн (доплата)', 'Дизайн, доплата'], ['hPrepay', 'Прайс', 'Заголовок: предоплата', 'Предоплата'],
  ['priceHintPrepay', 'Прайс', 'Строка про предоплату ({hours})', 'Обязательна для подтверждения записи и входит в стоимость. Отмена меньше чем за {hours} ч: не возвращается', 1],
  ['hLate', 'Прайс', 'Заголовок: опоздание', 'Опоздание'], ['hQuestions', 'Прайс', 'Заголовок: вопросы', 'Вопросы'], ['questionsText', 'Прайс', 'Фраза перед контактом', 'по всем вопросам'],
  ['prepayTitle', 'Предоплата', 'Заголовок ({sum})', 'Предоплата {sum} ₽'],
  ['prepayText1', 'Предоплата', 'Условие 1 ({sum}, {hours})', 'Запись подтверждается только после предоплаты. После отправки заявки переведи {sum} ₽ по реквизитам в «Мои записи» и нажми «Я оплатил». Предоплата входит в стоимость.', 1],
  ['prepayText2', 'Предоплата', 'Условие 2 про отмену ({hours})', 'Если отменить запись меньше чем за {hours} ч до начала, предоплата не возвращается. Если раньше, она возвращается.', 1],
  ['payInstr', 'Предоплата', 'Инструкция по оплате', 'При переводе обязательно укажи свой Telegram username в комментарии к переводу. Если username нет, укажи имя и фамилию. После перевода нажми «Я оплатил» в «Моих записях».', 1],
  ['payWho', 'Предоплата', 'Что указать в комментарии ({who})', 'В комментарии к переводу укажи: {who}'],
  ['emptyMine', 'Мои записи', 'Нет записей', 'Записей пока нет.'], ['emptyPhotos', 'Мои записи', 'Нет фото', 'Работы скоро появятся.'],
  ['stNew', 'Мои записи', 'Статус: новая', 'Ждёт подтверждения'], ['stPendingPayment', 'Мои записи', 'Статус: ожидание предоплаты', 'Ожидает предоплату'],
  ['stPaymentSubmitted', 'Мои записи', 'Статус: проверка оплаты', 'Проверка оплаты'], ['stCancelRequested', 'Мои записи', 'Статус: запрос на отмену', 'Ожидает подтверждения отмены'],
  ['stConfirmed', 'Мои записи', 'Статус: подтверждена', 'Подтверждена'], ['stRejected', 'Мои записи', 'Статус: отклонена', 'Отклонена'], ['stCancelled', 'Мои записи', 'Статус: отменена', 'Отменена'],
  ['paySubmittedHint', 'Мои записи', 'Сообщение после отправки оплаты', 'Спасибо! Мастер проверяет перевод. Повторно переводить предоплату не нужно.', 1],
  ['cancelRequestedHint', 'Мои записи', 'Сообщение после запроса отмены', 'Запрос на отмену отправлен мастеру. Ожидай решения.', 1],
  ['payAfter', 'Мои записи', 'Про предоплату до подтверждения ({sum})', 'Запись пока не подтверждена. Переведи {sum} ₽ по реквизитам ниже, затем нажми «Я оплатил». Мастер проверит перевод и подтвердит запись.', 1],
  ['payNow', 'Мои записи', 'Просьба внести предоплату ({sum})', 'Осталось внести предоплату {sum} ₽'], ['payNoInfo', 'Мои записи', 'Если реквизитов нет', 'Реквизиты пришлёт мастер.'],
  ['paidOk', 'Мои записи', 'Предоплата внесена ({sum})', 'Предоплата {sum} ₽ внесена'],
  ['cancelWarn', 'Мои записи', 'Предупреждение об отмене ({hours})', 'Отмена меньше чем за {hours} ч до записи: предоплата не возвращается.', 1],
  ['keptNote', 'Мои записи', 'Предоплата осталась ({hours})', 'Предоплата осталась у мастера: отмена меньше чем за {hours} ч.', 1],
  ['refundNote', 'Мои записи', 'Предоплата вернётся', 'Предоплата будет возвращена.'], ['cancelBtn', 'Мои записи', 'Кнопка отмены', 'Отменить запись'],
  ['confirmCancel', 'Подтверждения', 'Вопрос при отмене', 'Отменить запись?'],
  ['confirmLate', 'Подтверждения', 'Поздняя отмена ({sum}, {hours})', 'До записи меньше {hours} ч, поэтому предоплата {sum} ₽ не вернётся. Отменить запись?', 1],
  ['confirmRefund', 'Подтверждения', 'Ранняя отмена', 'Предоплата будет возвращена. Отменить запись?', 1],
  ['botConfirmed', 'Сообщения в боте', 'Запись подтверждена ({when}, {service}, {price})', 'Запись подтверждена: {when}\n{service} — {price} ₽.', 1],
  ['botPrepay', 'Сообщения в боте', 'Про предоплату ({sum}, {hours})', 'Запись ещё не подтверждена. В Mini App открой «Мои записи», переведи предоплату {sum} ₽ по реквизитам и нажми «Я оплатил». После проверки перевода мастер подтвердит запись. Предоплата входит в стоимость.', 1],
  ['botBye', 'Сообщения в боте', 'Концовка', 'До встречи!'], ['botRejected', 'Сообщения в боте', 'Запись отклонена ({when})', 'К сожалению, запись на {when} не получится. Выбери другое время в приложении.', 1],
  ['botPaid', 'Сообщения в боте', 'Предоплата получена ({sum}, {when})', 'Предоплата {sum} ₽ получена. Жду тебя {when}!', 1],
  ['botCancelledMaster', 'Сообщения в боте', 'Мастер отменил ({when})', 'Запись на {when} отменена мастером. Выбери другое время в приложении.', 1],
  ['botRefund', 'Сообщения в боте', 'Предоплата вернётся', 'Предоплата будет возвращена.']
];
let db = {
  texts: {}, brand: 'аня', contact: '@b3nz0l', prepay: 500, payInfo: '', cancelHours: 24,
  late: 'Опоздание на 10 минут +100 ₽, на 20 минут +200 ₽ и так далее. Опоздание на 15 минут без предупреждения отменяет запись.',
  rules: DEFAULT_RULES,
  bio: 'Аня, люблю сложные исходники, мудборды и абстрактные дизайны',
  pricing: {
    lengths: [['XS', 1400], ['S', 1700], ['M', 2000], ['L', 2300], ['XL', 2600], ['XXL', 2900], ['3XL', 3200], ['4XL', 3500]]
      .map(([name, price]) => ({ id: 'l' + name.toLowerCase(), name, price })),
    designs: [
      { id: 'dmin', name: 'minimal', price: 0, desc: 'слайдеры до 5 шт, фольга на 5 или менее ногтей, до 5 фигурок, лёгкий аэропуффинг' },
      { id: 'dlite', name: 'lite', price: 150, desc: 'более 5 слайдеров, фольга более чем на 5 ногтях, более 5 фигурок' },
      { id: 'dmed', name: 'medium', price: 300, desc: 'более сложный аэропуффинг, лёгкая ручная роспись, в т.ч. френч, множество фигурок' },
      { id: 'dhard', name: 'hard', price: 500, desc: 'более сложная роспись, множество объёмных деталей' }
    ],
    extras: [
      { id: 'xclaw', name: 'Когти', price: 500 },
      { id: 'xrm', name: 'Снятие (без последующего покрытия)', price: 500 },
      { id: 'xrm2', name: 'Снятие от другого мастера', price: 300 }
    ]
  },
  slots: [], bookings: [], photos: [], reviews: [], address: 'Богаткова, 226/1'
};
try { db = { ...db, ...JSON.parse(fs.readFileSync(DBF, 'utf8')) }; } catch {}
// Хранилище: файлы на диске, а если заданы UPSTASH_* — бесплатная Redis-база (данные переживают перезапуски)
const RURL = process.env.UPSTASH_REDIS_REST_URL || '', RTOK = process.env.UPSTASH_REDIS_REST_TOKEN || '';
async function redis(cmd) {
  const x = await fetch(RURL, { method: 'POST', headers: { Authorization: 'Bearer ' + RTOK, 'content-type': 'application/json' }, body: JSON.stringify(cmd) });
  if (!x.ok) throw new Error(`Upstash HTTP ${x.status}`);
  const j = await x.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
let chain = Promise.resolve();
const save = () => {
  const snap = JSON.stringify(db);
  if (RURL) chain = chain.catch(() => {}).then(() => redis(['SET', 'anya:db', snap]));
  else {
    fs.writeFileSync(DBF + '.tmp', snap);
    fs.renameSync(DBF + '.tmp', DBF);
  }
};

const rid = () => crypto.randomBytes(5).toString('hex');
const nsk = () => new Date(Date.now() + TZ_HOURS * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const fmt = (d, t) => `${d.slice(8)}.${d.slice(5, 7)} (${DOW[new Date(d + 'T00:00:00Z').getUTCDay()]}) в ${t}`;
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const ACTIVE = ['new', 'confirmed', 'pending_payment', 'payment_submitted', 'cancel_requested'];
const texts = () => Object.fromEntries(TEXTS.map(([k, , , d]) => [k, db.texts[k] ?? d]));
const tx = (k, v = {}) => esc(texts()[k]).replace(/\{(\w+)\}/g, (_, n) => esc(v[n]));
const hoursLeft = bk => (Date.parse(bk.date + 'T' + bk.time + ':00Z') - Date.parse(nsk().replace(' ', 'T') + ':00Z')) / 3600e3;

// ---------- Telegram ----------
async function tg(method, body) {
  if (!BOT_TOKEN) return console.log(`[tg:${method}]`, body.text || '');
  try {
    const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
    });
    const j = await r.json();
    if (!j.ok) console.error('tg error', method, j.description);
    return j;
  } catch (e) { console.error('tg fail', e.message); }
}
const notify = (chat, text) => tg('sendMessage', { chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true });
const who = b => `${esc([b.firstName, b.lastName].filter(Boolean).join(' ') || b.userName)}${b.username ? ' (@' + esc(b.username) + ')' : ''}`;

function auth(req) {
  const raw = req.headers['x-init-data'] || '';
  if (!raw) {
    const d = req.headers['x-dev-user'];
    return DEV_MODE && d ? { id: String(d), name: 'Dev ' + d, username: '' } : null;
  }
  const p = new URLSearchParams(raw), hash = p.get('hash'); p.delete('hash');
  const check = [...p.entries()].sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => k + '=' + v).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const h = crypto.createHmac('sha256', secret).update(check).digest('hex');
  if (!hash || h.length !== hash.length || !crypto.timingSafeEqual(Buffer.from(h), Buffer.from(hash))) return null;
  const authDate = Number(p.get('auth_date'));
  if (!Number.isFinite(authDate) || authDate > Date.now() / 1000 + 60 || Date.now() / 1000 - authDate > 86400) return null;
  let u; try { u = JSON.parse(p.get('user')); } catch { return null; }
  return u ? { id: String(u.id), name: [u.first_name, u.last_name].filter(Boolean).join(' '), username: u.username || '' } : null;
}

// ---------- Данные для клиента ----------
const takenIds = () => new Set(db.bookings.filter(b => ACTIVE.includes(b.status)).map(b => b.slotId));
const bySlot = (a, b) => (a.date + a.time).localeCompare(b.date + b.time);
function view(u) {
  const owner = u.id === OWNER_ID, now = nsk(), taken = takenIds();
  const userReviews = (db.reviews || []).filter(r => r.userId === u.id);
  const reviewedBookings = new Set(userReviews.map(r => r.bookingId));
  const eligibleReviews = db.bookings.filter(b => b.userId === u.id && b.status === 'confirmed' && (b.date + ' ' + b.time < now) && !reviewedBookings.has(b.id)).map(b => ({ id: b.id, date: b.date, time: b.time, service: b.service }));
  const out = {
    owner, texts: texts(), bio: db.bio, brand: db.brand, contact: db.contact, address: db.address || 'Богаткова, 226/1', late: db.late, rules: db.rules, pricing: db.pricing,
    photos: db.photos.map(p => ({ id: p.id, url: '/uploads/' + p.file })),
    slots: db.slots.filter(s => s.date + ' ' + s.time >= now && !taken.has(s.id)),
    prepay: db.prepay, cancelHours: db.cancelHours,
    mine: db.bookings.filter(b => b.userId === u.id).sort((a, b) => bySlot(b, a)).map(b => ({ ...b, payInfo: ['pending_payment', 'payment_submitted', 'confirmed'].includes(b.status) && !b.paid ? db.payInfo : undefined, accessDetails: b.paid ? { entrance: '5', apartment: '181' } : undefined })),
    reviews: (db.reviews || []).filter(r => r.status === 'approved').sort((a,b) => b.createdAt-a.createdAt).map(r => ({ id:r.id, name:r.displayName, rating:r.rating, text:r.text, photos:(r.photos || []).map(file => '/uploads/' + file), createdAt:r.createdAt })),
    myReviews: userReviews.map(r => ({ id:r.id, bookingId:r.bookingId, rating:r.rating, text:r.text, photos:(r.photos || []).map(file => '/uploads/' + file), status:r.status, createdAt:r.createdAt })),
    eligibleReviews, now
  };
  if (owner) {
    out.allSlots = db.slots.filter(s => s.date + ' ' + s.time >= now).map(s => {
      const b = db.bookings.find(b => b.slotId === s.id && ACTIVE.includes(b.status));
      return { ...s, by: b ? ([b.firstName, b.lastName].filter(Boolean).join(' ') || b.userName) : null, status: b ? b.status : null };
    });
    out.bookings = db.bookings.map(b => ({ ...b })); out.adminReviews = (db.reviews || []).map(r => ({ ...r, photos: (r.photos || []).map(file => '/uploads/' + file) })); out.payInfo = db.payInfo; out.textDefs = TEXTS.map(([k, g, l, d, m]) => ({ k, g, l, d, m: !!m }));
  }
  return out;
}

const err = (code, msg) => Object.assign(new Error(msg), { code });
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/, TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const validDate = d => { if (!DATE_RE.test(String(d || ''))) return false; const x = new Date(d + 'T00:00:00Z'); return Number.isFinite(x.getTime()) && x.toISOString().slice(0, 10) === d; };

async function storeReviewImage(dataUrl) {
  const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(String(dataUrl || ''));
  if (!m || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(m[2])) throw err(400, 'Нужна корректная фотография JPG, PNG или WebP');
  const image = Buffer.from(m[2], 'base64');
  if (!image.length || image.length > 2 * 1024 * 1024) throw err(413, 'Каждая фотография должна быть меньше 2 МБ');
  const signatures = { jpeg: image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff, png: image.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])), webp: image.toString('ascii', 0, 4) === 'RIFF' && image.toString('ascii', 8, 12) === 'WEBP' };
  if (!signatures[m[1]]) throw err(400, 'Файл не соответствует формату изображения');
  const file = 'review-' + rid() + '.' + (m[1] === 'jpeg' ? 'jpg' : m[1]);
  if (RURL) await redis(['SET', 'anya:photo:' + file, dataUrl]); else fs.writeFileSync(path.join(UP, file), image);
  return file;
}

const routes = {
  book(u, b) {
    const P = db.pricing, slot = db.slots.find(s => s.id === b.slotId);
    const firstName = String(b.firstName || '').trim().replace(/\s+/g, ' ');
    const lastName = String(b.lastName || '').trim().replace(/\s+/g, ' ');
    const phone = String(b.phone || '').trim().replace(/[().\s-]/g, '');
    const phoneDigits = phone.replace(/\D/g, '');
    const validPersonName = value => value.length >= 2 && value.length <= 50 && /^[\p{L}][\p{L}\p{M} .’'\-]*$/u.test(value) && /\p{L}/u.test(value);
    if (!validPersonName(firstName) || !validPersonName(lastName)) throw err(400, 'Укажи корректные имя и фамилию (от 2 до 50 символов каждое)');
    if (!/^\+?[0-9]{7,15}$/.test(phone) || phoneDigits.length < 7 || phoneDigits.length > 15) throw err(400, 'Укажи корректный номер телефона с кодом страны (7–15 цифр)');
    const len = P.lengths.find(x => x.id === b.lengthId), des = P.designs.find(x => x.id === b.designId);
    const extraIds = Array.isArray(b.extraIds) ? [...new Set(b.extraIds)] : [];
    const ex = extraIds.map(id => P.extras.find(x => x.id === id));
    if (!slot || !len || !des) throw err(404, 'Выбери длину, дизайн и время');
    if ((db.prepay || 0) > 0 && !String(db.payInfo || '').trim()) throw err(503, 'Мастер ещё не добавил реквизиты для предоплаты. Попробуй позже.');
    if (ex.some(x => !x)) throw err(400, 'Одна из дополнительных услуг больше недоступна. Обнови страницу.');
    if (slot.date + ' ' + slot.time < nsk()) throw err(410, 'Это время уже прошло');
    const totalPrice = len.price + des.price + ex.reduce((n, x) => n + x.price, 0);
    if ((db.prepay || 0) > totalPrice) throw err(400, `Предоплата ${db.prepay} ₽ больше стоимости услуги ${totalPrice} ₽. Свяжись с мастером.`);
    if (takenIds().has(slot.id)) throw err(409, 'Это окошко только что заняли — выбери другое');
    const mineActive = db.bookings.filter(x => x.userId === u.id && ACTIVE.includes(x.status) && x.date + ' ' + x.time >= nsk());
    if (u.id !== OWNER_ID && mineActive.length >= 3) throw err(429, 'Можно держать не больше трёх активных записей');
    const bk = {
      id: rid(), userId: u.id, userName: u.name, firstName, lastName, phone, username: u.username,
      service: `${len.name} · ${des.name}` + (ex.length ? ' + ' + ex.map(x => x.name).join(', ') : ''),
      price: totalPrice, slotId: slot.id, date: slot.date, time: slot.time,
      comment: String(b.comment || '').slice(0, 400), status: (db.prepay || 0) > 0 ? 'pending_payment' : 'new', prepay: db.prepay || 0, paid: false, paymentSubmitted: false, createdAt: Date.now()
    };
    db.bookings.push(bk); save();
    notify(OWNER_ID, `🆕 <b>Новая заявка</b>\n${who(bk)}\n📞 ${esc(bk.phone)}\n${fmt(bk.date, bk.time)}\n${esc(bk.service)} — ${bk.price} ₽` +
      (bk.comment ? `\n«${esc(bk.comment)}»` : '') + '\n\nПроверь заявку в приложении (⚙).');
    if (bk.prepay > 0) {
      notify(bk.userId, '💜 <b>Заявка принята — ожидаю предоплату</b>\n' + fmt(bk.date, bk.time) + '\n' +
        tx('botPrepay', { sum: bk.prepay, hours: db.cancelHours, when: fmt(bk.date, bk.time), service: bk.service, price: bk.price }));
    }
    return { ok: true };
  },
  async 'review/create'(u, b) {
    const booking = db.bookings.find(x => x.id === b.bookingId && x.userId === u.id);
    if (!booking || booking.status !== 'confirmed' || booking.date + ' ' + booking.time >= nsk()) throw err(403, 'Отзыв можно оставить после состоявшейся записи');
    if ((db.reviews || []).some(r => r.bookingId === booking.id)) throw err(409, 'Отзыв по этой записи уже отправлен');
    const rating = Number(b.rating), text = String(b.text || '').trim().replace(/\s+/g, ' ');
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw err(400, 'Выбери оценку от 1 до 5');
    if (text.length < 5 || text.length > 1000) throw err(400, 'Отзыв должен содержать от 5 до 1000 символов');
    const displayName = [booking.firstName, booking.lastName].filter(Boolean).join(' ') || booking.userName || 'Клиент';
    const inputs = Array.isArray(b.photos) ? b.photos : [];
    if (inputs.length > 3) throw err(400, 'Можно прикрепить не более 3 фотографий');
    const photos = [];
    for (const dataUrl of inputs) photos.push(await storeReviewImage(dataUrl));
    const review = { id: rid(), bookingId: booking.id, userId: u.id, displayName, rating, text, photos, status: 'pending', createdAt: Date.now() };
    db.reviews ||= []; db.reviews.push(review); save();
    notify(OWNER_ID, `⭐ <b>Новый отзыв ожидает проверки</b>\n${esc(displayName)} · ${rating}/5\n${esc(text)}\nФото: ${photos.length}\nОдобри или отклони отзыв в панели → Отзывы.`);
    return { ok: true };
  },
  'review/moderate'(u, b) {
    const review = (db.reviews || []).find(r => r.id === b.id);
    if (!review || review.status !== 'pending') throw err(404, 'Ожидающий отзыв не найден');
    if (b.approve === true) { review.status = 'approved'; notify(review.userId, 'Спасибо за отзыв! Он опубликован в приложении 💜'); }
    else { review.status = 'rejected'; notify(review.userId, 'Спасибо, что поделились впечатлением. Отзыв не был опубликован.'); }
    review.moderatedAt = Date.now(); save(); return { ok: true };
  },
  'review/delete'(u, b) {
    const before = (db.reviews || []).length; db.reviews = (db.reviews || []).filter(r => r.id !== b.id);
    if (db.reviews.length === before) throw err(404, 'Отзыв не найден');
    save(); return { ok: true };
  },
  'payment-submit'(u, b) {
    const bk = db.bookings.find(x => x.id === b.id && x.userId === u.id);
    if (!bk || bk.status !== 'pending_payment' || !(bk.prepay > 0)) throw err(409, 'Эта заявка уже обработана');
    if (bk.date + ' ' + bk.time < nsk()) throw err(410, 'Время записи уже прошло');
    bk.status = 'payment_submitted'; bk.paymentSubmitted = true; save();
    notify(OWNER_ID, `💳 <b>Клиент сообщил об оплате предоплаты</b>\n${who(bk)}\n${fmt(bk.date, bk.time)}\nСумма: ${bk.prepay} ₽. Проверь перевод и подтверди в панели.`);
    return { ok: true };
  },
  'cancel-request'(u, b) {
    // В «Моих записях» мастер тоже выступает клиентом только для своих записей.
    const bk = db.bookings.find(x => x.id === b.id && x.userId === u.id);
    if (!bk || !ACTIVE.includes(bk.status) || bk.status === 'cancel_requested') throw err(409, 'Запись уже закрывается или обработана');
    if (bk.date + ' ' + bk.time < nsk()) throw err(410, 'Нельзя отправить запрос на отмену после времени записи');
    bk.statusBeforeCancel = bk.status; bk.status = 'cancel_requested'; save();
    notify(OWNER_ID, `⚠️ <b>Запрос на отмену записи</b>\n${who(bk)}\n${fmt(bk.date, bk.time)} · ${esc(bk.service)}\nОткрой панель → Заявки → На отмену. Подтверди отмену или оставь запись.`);
    return { ok: true };
  },
  'cancel-review'(u, b) {
    const bk = db.bookings.find(x => x.id === b.id);
    if (!bk || bk.status !== 'cancel_requested') throw err(409, 'Запрос на отмену уже обработан');
    if (b.approve) {
      const late = hoursLeft(bk) < db.cancelHours;
      bk.status = 'cancelled'; bk.cancelledBy = 'client';
      if (bk.paid) { bk.prepayKept = late; bk.prepayRefund = !late; }
      else if (bk.paymentSubmitted) bk.prepayRefund = true;
      const msg = bk.paid ? (bk.prepayKept
        ? `\n💰 Предоплата ${bk.prepay} ₽ остаётся у мастера: до записи меньше ${db.cancelHours} ч.`
        : `\n↩️ Нужно вернуть клиенту предоплату ${bk.prepay} ₽.`)
        : bk.paymentSubmitted ? `\n↩️ Если перевод уже поступил, верни клиенту ${bk.prepay} ₽.` : '';
      notify(bk.userId, `❌ Запрос на отмену записи одобрен. Запись отменена.${msg}`);
    } else {
      bk.status = bk.statusBeforeCancel || (bk.paid ? 'confirmed' : (bk.prepay ? (bk.paymentSubmitted ? 'payment_submitted' : 'pending_payment') : 'new'));
      notify(bk.userId, 'Запрос на отмену отклонён мастером. Запись остаётся активной.');
    }
    delete bk.statusBeforeCancel; save(); return { ok: true };
  },
  cancel(u, b) {
    const bk = db.bookings.find(x => x.id === b.id);
    if (u.id !== OWNER_ID) throw err(403, 'Клиент может только отправить запрос на отмену');
    if (!bk) throw err(404, 'Запись не найдена');
    if (!ACTIVE.includes(bk.status)) throw err(409, 'Запись уже закрыта');
    const byOwner = true, late = hoursLeft(bk) < db.cancelHours;
    bk.status = 'cancelled'; bk.cancelledBy = byOwner ? 'owner' : 'client';
    if (bk.paid) { bk.prepayKept = !byOwner && late; bk.prepayRefund = !bk.prepayKept; }
    save();
    if (!byOwner) notify(OWNER_ID, `❌ <b>Клиент отменил запись</b>\n${who(bk)}\n${fmt(bk.date, bk.time)} · ${esc(bk.service)}` +
      (bk.paid ? (bk.prepayKept ? `\n💰 Отмена меньше чем за ${db.cancelHours} ч — предоплата ${bk.prepay} ₽ остаётся у тебя.` : `\n↩️ Отмена заранее — нужно вернуть предоплату ${bk.prepay} ₽.`) : ''));
    else { const v = { when: fmt(bk.date, bk.time) }; notify(bk.userId, tx('botCancelledMaster', v) + (bk.paid ? ' ' + tx('botRefund') : '')); }
    return { ok: true, kept: !!bk.prepayKept };
  },
  // ---- только владелец ----
  status(u, b) {
    const bk = db.bookings.find(x => x.id === b.id);
    if (!bk || !['confirmed', 'rejected'].includes(b.status)) throw err(400, 'Неверный запрос');
    if (b.status === 'confirmed' && bk.prepay > 0) throw err(409, 'Проверь поступление предоплаты и подтверди её в карточке записи');
    if (!['new', 'pending_payment', 'payment_submitted'].includes(bk.status) && !(bk.status === 'confirmed' && b.status === 'rejected')) throw err(409, 'Заявка уже обработана');
    bk.status = b.status; if (b.status === 'rejected' && (bk.paid || bk.paymentSubmitted)) bk.prepayRefund = true; save();
    const v = { when: fmt(bk.date, bk.time), service: bk.service, price: bk.price, sum: bk.prepay, hours: db.cancelHours };
    notify(bk.userId, b.status === 'confirmed'
      ? '✅ ' + tx('botConfirmed', v) + (bk.prepay > 0 ? '\n\n' + tx('botPrepay', v) + '\n\n' + tx('payInstr', v) : '') + '\n\n' + tx('botBye', v)
      : tx('botRejected', v) + ((bk.paid || bk.paymentSubmitted) ? ' ' + tx('botRefund') : ''));
    notify(OWNER_ID, `${b.status === 'confirmed' ? '✅ Подтверждено' : '🚫 Отклонено'}: ${who(bk)} — ${fmt(bk.date, bk.time)}`);
    return { ok: true };
  },
  paid(u, b) {
    const bk = db.bookings.find(x => x.id === b.id);
    if (!bk || !['pending_payment', 'payment_submitted'].includes(bk.status) || bk.paid || !(bk.prepay > 0)) throw err(409, 'Запись уже обработана или не требует предоплаты');
    bk.paid = true; bk.status = 'confirmed'; save();
    const when = fmt(bk.date, bk.time);
    notify(bk.userId, '✅ Предоплата получена, запись подтверждена!\n' + tx('botConfirmed', { when, service: bk.service, price: bk.price }) + '\n' + tx('botPaid', { sum: bk.prepay, when }));
    notify(OWNER_ID, `✅ Предоплата проверена и запись подтверждена: ${who(bk)} — ${when}`);
    return { ok: true };
  },
  texts(u, b) {
    for (const [k] of TEXTS) if (k in b) { const v = String(b[k] ?? '').trim().slice(0, 600); if (v) db.texts[k] = v; else delete db.texts[k]; }
    save();
    if (BOT_TOKEN && BASE_URL) tg('setChatMenuButton', { menu_button: { type: 'web_app', text: texts().ctaBook.slice(0, 40), web_app: { url: BASE_URL } } });
    return { ok: true };
  },
  'booking/edit'(u, b) {
    const bk = db.bookings.find(x => x.id === b.id);
    if (!bk || !ACTIVE.includes(bk.status)) throw err(409, 'Запись уже закрыта');
    const was = fmt(bk.date, bk.time), wasPrice = bk.price, wasSvc = bk.service;
    if (b.slotId && b.slotId !== bk.slotId) {
      const sl = db.slots.find(x => x.id === b.slotId);
      if (!sl) throw err(404, 'Окошко не найдено');
      if (sl.date + ' ' + sl.time < nsk()) throw err(410, 'Нельзя перенести запись в прошедшее время');
      if (takenIds().has(sl.id)) throw err(409, 'Это окошко уже занято');
      Object.assign(bk, { slotId: sl.id, date: sl.date, time: sl.time });
    }
    const sv = String(b.service ?? '').trim().slice(0, 200); if (sv) bk.service = sv;
    if (b.price !== '' && b.price != null) { const raw = Number(b.price); if (!Number.isFinite(raw) || raw < 0 || raw > 1000000) throw err(400, 'Укажи корректную сумму от 0 до 1 000 000 ₽'); bk.price = Math.round(raw); }
    save();
    if (fmt(bk.date, bk.time) !== was || bk.price !== wasPrice || bk.service !== wasSvc)
      notify(bk.userId, `✏️ Запись изменена: ${fmt(bk.date, bk.time)}\n${esc(bk.service)} — ${bk.price} ₽`);
    return { ok: true };
  },
  'slots/add'(u, b) {
    if (!validDate(b.date) || !Array.isArray(b.times)) throw err(400, 'Выбери корректную дату и время');
    if (b.date < nsk().slice(0, 10)) throw err(400, 'Нельзя добавлять окошки в прошлом');
    let n = 0;
    for (const t of b.times) {
      if (!TIME_RE.test(t) || b.date + ' ' + t < nsk() || db.slots.some(s => s.date === b.date && s.time === t)) continue;
      db.slots.push({ id: rid(), date: b.date, time: t }); n++;
    }
    save(); return { ok: true, added: n };
  },
  'slots/delete'(u, b) {
    if (takenIds().has(b.id)) throw err(409, 'На это окошко есть запись — сначала отмени её');
    const before = db.slots.length; db.slots = db.slots.filter(s => s.id !== b.id);
    if (db.slots.length === before) throw err(404, 'Окошко не найдено');
    save(); return { ok: true };
  },
  'price/save'(u, b) {
    const g = ['lengths', 'designs', 'extras'].includes(b.group) && db.pricing[b.group];
    const name = String(b.name || '').trim().slice(0, 60), rawPrice = Number(b.price), price = Math.round(rawPrice);
    if (!g || !name || b.price === '' || !Number.isFinite(rawPrice) || rawPrice < 0 || rawPrice > 1000000) throw err(400, 'Укажи корректное название и цену от 0 до 1 000 000 ₽');
    const desc = String(b.desc || '').trim().slice(0, 200), it = b.id && g.find(x => x.id === b.id);
    if (it) Object.assign(it, { name, price, desc }); else g.push({ id: rid(), name, price, desc });
    save(); return { ok: true };
  },
  'price/delete'(u, b) {
    if (!['lengths', 'designs', 'extras'].includes(b.group)) throw err(400, 'Неверная группа');
    const items = db.pricing[b.group];
    if (!items.some(x => x.id === b.id)) throw err(404, 'Позиция не найдена');
    if (b.group !== 'extras' && items.length <= 1) throw err(409, 'Нельзя удалить последнюю обязательную позицию');
    db.pricing[b.group] = items.filter(x => x.id !== b.id); save(); return { ok: true };
  },
  async 'photo/add'(u, b) {
    const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(b.dataUrl || '');
    if (!m || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(m[2])) throw err(400, 'Нужна корректная картинка jpg, png или webp');
    const image = Buffer.from(m[2], 'base64');
    if (!image.length || image.length > 4 * 1024 * 1024) throw err(413, 'Фото должно быть меньше 4 МБ');
    const signatures = { jpeg: image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff, png: image.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])), webp: image.toString('ascii', 0, 4) === 'RIFF' && image.toString('ascii', 8, 12) === 'WEBP' };
    if (!signatures[m[1]]) throw err(400, 'Файл не соответствует формату изображения');
    const file = rid() + '.' + (m[1] === 'jpeg' ? 'jpg' : m[1]);
    if (RURL) await redis(['SET', 'anya:photo:' + file, b.dataUrl]); else fs.writeFileSync(path.join(UP, file), image);
    db.photos.unshift({ id: rid(), file }); save(); return { ok: true };
  },
  async 'photo/delete'(u, b) {
    const p = db.photos.find(x => x.id === b.id);
    if (!p) throw err(404, 'Фото не найдено');
    if (RURL) await redis(['DEL', 'anya:photo:' + p.file]);
    else try { fs.unlinkSync(path.join(UP, p.file)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    db.photos = db.photos.filter(x => x !== p); save();
    return { ok: true };
  },
  settings(u, b) {
    const t = (v, n) => String(v ?? '').trim().slice(0, n);
    if ('brand' in b) { const brand = t(b.brand, 30); if (!brand) throw err(400, 'Название не может быть пустым'); db.brand = brand; }
    if ('bio' in b) db.bio = t(b.bio, 300);
    if ('contact' in b) db.contact = t(b.contact, 40);
    if ('address' in b) db.address = t(b.address, 180);
    if ('late' in b) db.late = t(b.late, 300);
    if ('rules' in b) db.rules = String(b.rules ?? '').slice(0, 6000);
    if ('prepay' in b) { const v = Number(b.prepay); if (b.prepay === '' || b.prepay == null || !Number.isFinite(v) || v < 0 || v > 100000) throw err(400, 'Предоплата должна быть от 0 до 100 000 ₽'); db.prepay = Math.round(v); }
    if ('payInfo' in b) db.payInfo = t(b.payInfo, 300);
    if ('cancelHours' in b) { const v = Number(b.cancelHours); if (!Number.isFinite(v) || v < 1 || v > 168) throw err(400, 'Срок отмены должен быть от 1 до 168 часов'); db.cancelHours = Math.round(v); }
    save();
    if (BOT_TOKEN) { tg('setMyDescription', { description: db.bio }); tg('setMyShortDescription', { short_description: db.bio.slice(0, 120) }); }
    return { ok: true };
  }
};
const OWNER_ONLY = new Set(['cancel', 'cancel-review', 'status', 'paid', 'texts', 'booking/edit', 'slots/add', 'slots/delete', 'price/save', 'price/delete', 'photo/add', 'photo/delete', 'settings', 'review/moderate', 'review/delete']);

// ---------- HTTP ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.js': 'text/javascript', '.css': 'text/css' };
const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
function readBody(req) {
  return new Promise((ok, no) => {
    let size = 0; const parts = [];
    let rejected = false;
    req.on('data', c => { size += c.length; if (size > 8e6) { if (!rejected) no(err(413, 'Файл слишком большой')); rejected = true; } else if (!rejected) parts.push(c); });
    req.on('end', () => { if (rejected) return; try { const v = JSON.parse(Buffer.concat(parts).toString() || '{}'); if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(); ok(v); } catch { no(err(400, 'Плохой JSON')); } });
  });
}
function serve(res, dir, rel) {
  const base = path.resolve(dir), f = path.resolve(base, rel), relative = path.relative(base, f);
  if (relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': f.startsWith(UP) ? 'public, max-age=31536000, immutable' : 'no-cache' });
  fs.createReadStream(f).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x'), p = decodeURIComponent(url.pathname);
    if (p.startsWith('/api/')) {
      const u = auth(req);
      if (!u) return json(res, 401, { error: 'Открой приложение из Telegram' });
      const name = p.slice(5);
      if (req.method === 'GET' && name === 'state') return json(res, 200, view(u));
      const h = routes[name];
      if (req.method !== 'POST' || !h) return json(res, 404, { error: 'Нет такого метода' });
      if (OWNER_ONLY.has(name) && u.id !== OWNER_ID) return json(res, 403, { error: 'Только для мастера' });
      const out = await h(u, await readBody(req)); await chain;
      return json(res, 200, out);
    }
    if (p.startsWith('/uploads/') && RURL) {
      const v = await redis(['GET', 'anya:photo:' + p.slice(9).replace(/[^\w.]/g, '')]);
      const m = /^data:(image\/\w+);base64,(.+)$/.exec(v || '');
      if (!m) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'content-type': m[1], 'cache-control': 'public, max-age=31536000, immutable' });
      return res.end(Buffer.from(m[2], 'base64'));
    }
    if (p.startsWith('/uploads/')) return serve(res, UP, p.slice(9));
    serve(res, path.join(__dirname, 'public'), p === '/' ? 'index.html' : p.slice(1));
  } catch (e) { json(res, e.code || 500, { error: e.code ? e.message : 'Ошибка сервера' }); if (!e.code) console.error(e); }
});
async function start() {
  if (!!RURL !== !!RTOK) throw new Error('Для Upstash нужны оба параметра UPSTASH_REDIS_REST_URL и UPSTASH_REDIS_REST_TOKEN');
  if (RURL) { const v = await redis(['GET', 'anya:db']); if (v) db = { ...db, ...JSON.parse(v) }; }
  // Миграция старых заявок выполняется после загрузки любого хранилища.
  let migrated = false;
  for (const b of (db.bookings || [])) if (b.status === 'new' && (b.prepay || 0) > 0 && !b.paid) { b.status = b.paymentSubmitted ? 'payment_submitted' : 'pending_payment'; migrated = true; }
  if (migrated) console.log('Миграция старых заявок завершена');
  save(); await chain;
}
start().then(() => server.listen(PORT, async () => {
  console.log(`Mini App: http://localhost:${PORT}  (владелец ${OWNER_ID}${DEV_MODE ? ', DEV_MODE' : ''})`);
  if (BOT_TOKEN && BASE_URL) {
    await tg('setChatMenuButton', { menu_button: { type: 'web_app', text: texts().ctaBook.slice(0, 40), web_app: { url: BASE_URL } } });
    await tg('setMyDescription', { description: db.bio });
    await tg('setMyShortDescription', { short_description: db.bio.slice(0, 120) });
    console.log('Бот настроен: кнопка меню и описание обновлены');
  } else console.log('BOT_TOKEN/BASE_URL не заданы — уведомления только в консоль');
}));
