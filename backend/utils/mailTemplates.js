// Тексты писем. Каждая функция возвращает { subject, text, html } для sendMail.

const APP_NAME = 'EuroTruck';

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

// «1 минута», «5 минут», «22 минуты»
function minutesLabel(n) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} минута`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} минуты`;
  return `${n} минут`;
}

// Письмо с кодом подтверждения входа (2FA)
function buildLoginCodeMail({ code, ttlMinutes }) {
  const ttl = minutesLabel(ttlMinutes);
  const subject = `Код подтверждения для входа — ${APP_NAME}`;

  const text = [
    `Ваш код подтверждения для входа в ${APP_NAME}: ${code}`,
    '',
    `Код действует ${ttl} и подходит только для одного входа. Никому его не сообщайте.`,
    '',
    'Если это были не вы — просто проигнорируйте это письмо.',
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="ru">
<body style="margin:0;padding:24px;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;color:#111827;">
  <div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:8px;padding:32px;">
    <h2 style="margin:0 0 16px;font-size:20px;">Код подтверждения для входа</h2>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.5;">Введите этот код, чтобы войти в ${escapeHtml(APP_NAME)}:</p>
    <p style="margin:0 0 16px;text-align:center;font-size:36px;font-weight:bold;letter-spacing:8px;">${escapeHtml(code)}</p>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.5;">Код действует ${escapeHtml(ttl)} и подходит только для одного входа. Никому его не сообщайте.</p>
    <p style="margin:0;font-size:13px;line-height:1.5;color:#6b7280;">Если это были не вы — просто проигнорируйте это письмо.</p>
  </div>
</body>
</html>`;

  return { subject, text, html };
}

module.exports = { buildLoginCodeMail, minutesLabel };
