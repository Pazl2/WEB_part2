'use strict';

// Отправка писем. Провайдер выбирается переменной MAIL_PROVIDER:
//   smtp    — nodemailer и SMTP-сервер (Gmail, Mail.ru и т.п.), основной режим;
//   brevo   — HTTPS-запрос к API Brevo, запасной вариант для хостингов, где закрыты
//             SMTP-порты (бесплатный Render блокирует 25, 465 и 587);
//   console — письмо печатается в консоль сервера (по умолчанию, если провайдер не задан,
//             и всегда при NODE_ENV=test, чтобы тесты не слали настоящую почту).
// Общие переменные: MAIL_FROM (адрес отправителя), MAIL_FROM_NAME (имя отправителя).
// Таймаут отправки — 10 секунд. Секреты (SMTP_PASS, BREVO_API_KEY) и текст письма
// в логи не попадают; исключение — режим console, где письмо с кодом печатается намеренно.

const MAIL_TIMEOUT_MS = 10 * 1000;
const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
const DEFAULT_FROM_NAME = 'EuroTruck';

// Ошибка отправки. status — код HTTP-ответа пользователю: 503, если почта не настроена,
// 502, если провайдер отказал или не ответил. Подробности провайдера в message не попадают.
class MailError extends Error {
  constructor(reason, status, message) {
    super(message);
    this.name = 'MailError';
    this.reason = reason; // not_configured | timeout | failed
    this.status = status;
  }
}

const notConfigured = (what) => new MailError('not_configured', 503, `Почта не настроена: ${what}`);

function resolveProvider(env = process.env) {
  if (env.NODE_ENV === 'test') return 'console';
  return (env.MAIL_PROVIDER || '').trim().toLowerCase() || 'console';
}

function parseBool(value, fallback) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

// Адрес и тема не должны содержать переводов строк (защита от подмены заголовков письма)
function assertMessage({ to, subject, text }) {
  const bad = (value) => typeof value !== 'string' || !value.trim() || /[\r\n]/.test(value);
  if (bad(to) || !to.includes('@') || bad(subject) || typeof text !== 'string' || !text) {
    throw new TypeError('sendMail: нужны корректные to, subject и text');
  }
}

function sender(env, fallbackAddress) {
  return {
    name: (env.MAIL_FROM_NAME || '').trim() || DEFAULT_FROM_NAME,
    address: (env.MAIL_FROM || '').trim() || fallbackAddress || '',
  };
}

function withTimeout(promise) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new MailError('timeout', 502, 'Превышено время отправки письма')), MAIL_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// --- console ---------------------------------------------------------------

function sendViaConsole({ to, subject, text }) {
  console.log(`[MAIL:console] Письмо не отправляется, а выводится в консоль\nКому: ${to}\nТема: ${subject}\n${text}\n`);
}

// --- smtp ------------------------------------------------------------------

let cachedTransport = null;
let cachedKey = '';

function getTransport(env) {
  const host = (env.SMTP_HOST || '').trim();
  const user = (env.SMTP_USER || '').trim();
  const pass = env.SMTP_PASS || '';
  if (!host || !user || !pass) throw notConfigured('задайте SMTP_HOST, SMTP_USER и SMTP_PASS');

  const port = Number(env.SMTP_PORT) || 465;
  const secure = parseBool(env.SMTP_SECURE, port === 465);
  const key = [host, port, secure, user, pass].join('|');
  if (cachedTransport && key === cachedKey) return cachedTransport;

  let nodemailer;
  try {
    // Подключаем только в режиме smtp: в console и brevo пакет не нужен
    nodemailer = require('nodemailer');
  } catch {
    throw notConfigured('не установлен пакет nodemailer (npm install)');
  }
  cachedTransport = nodemailer.createTransport({
    host,
    port,
    secure, // true — сразу TLS (порт 465); false — STARTTLS (порт 587)
    requireTLS: !secure, // без шифрования пароль не отправляем
    auth: { user, pass },
    connectionTimeout: MAIL_TIMEOUT_MS,
    greetingTimeout: MAIL_TIMEOUT_MS,
    socketTimeout: MAIL_TIMEOUT_MS,
  });
  cachedKey = key;
  return cachedTransport;
}

async function sendViaSmtp({ to, subject, text, html }, env) {
  const transport = getTransport(env);
  const from = sender(env, (env.SMTP_USER || '').trim());
  await withTimeout(transport.sendMail({ from, to, subject, text, html }));
}

// --- brevo -----------------------------------------------------------------

async function sendViaBrevo({ to, subject, text, html }, env) {
  const apiKey = (env.BREVO_API_KEY || '').trim();
  const from = sender(env);
  if (!apiKey || !from.address) throw notConfigured('задайте BREVO_API_KEY и MAIL_FROM');

  const payload = {
    sender: { name: from.name, email: from.address },
    to: [{ email: to }],
    subject,
    textContent: text,
  };
  if (html) payload.htmlContent = html;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MAIL_TIMEOUT_MS);
  try {
    let response;
    try {
      response = await fetch(BREVO_URL, {
        method: 'POST',
        headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (err) {
      if (err.name === 'AbortError') throw new MailError('timeout', 502, 'Превышено время отправки письма');
      throw new MailError('failed', 502, `Brevo недоступен (${err.cause?.code || err.name})`);
    }
    if (!response.ok) {
      // В лог идёт только код ответа и короткое сообщение Brevo, ключ и тело письма — нет
      const body = await response.json().catch(() => ({}));
      const reason = typeof body.message === 'string' ? `: ${body.message.slice(0, 200)}` : '';
      throw new MailError('failed', 502, `Brevo ответил HTTP ${response.status}${reason}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

// --- общий вход ------------------------------------------------------------

// sendMail({ to, subject, text, html }) — отправляет письмо выбранным провайдером.
// При сбое пишет в лог короткую причину и бросает MailError (с кодом status для ответа
// клиенту). Тексту ошибки для пользователя подробности провайдера не передаются.
async function sendMail(message, env = process.env) {
  assertMessage(message);
  const provider = resolveProvider(env);
  try {
    if (provider === 'console') {
      sendViaConsole(message);
    } else if (provider === 'smtp') {
      await sendViaSmtp(message, env);
    } else if (provider === 'brevo') {
      await sendViaBrevo(message, env);
    } else {
      throw notConfigured(`неизвестный MAIL_PROVIDER «${provider}» (допустимо: smtp, brevo, console)`);
    }
    return { provider };
  } catch (err) {
    const known = err instanceof MailError;
    const detail = known ? err.message : `${err.code ? `${err.code}: ` : ''}${String(err.message).slice(0, 200)}`;
    console.error(`[mail] Не удалось отправить письмо (${provider}): ${detail}`);
    if (known) throw err;
    throw new MailError('failed', 502, 'Не удалось отправить письмо');
  }
}

module.exports = { sendMail, MailError, resolveProvider, MAIL_TIMEOUT_MS };
