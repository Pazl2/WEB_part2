// Общие константы и помощники для профилей. Числа лимитов совпадают с backend/config/limits.js
// (PROFILE_*).

export const PROFILE_LIMITS = {
  STATUS_MAX: 100,
  AGE_MIN: 18,
  AGE_MAX: 90,
  EXPERIENCE_MIN: 0,
  EXPERIENCE_MAX: 60,
  AVATAR_MAX_BYTES: 150 * 1024,
};

// Русское склонение по числу: plural(1, ['год', 'года', 'лет']) → «год», 2 → «года», 5 → «лет»
export function plural(n, forms) {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return forms[2];
  if (last === 1) return forms[0];
  if (last >= 2 && last <= 4) return forms[1];
  return forms[2];
}

// «N лет» для возраста и стажа
export const formatYears = (n) => `${n} ${plural(n, ['год', 'года', 'лет'])}`;

// Дата без времени: «5 марта 2025 г.»
export const formatDate = (value) =>
  new Date(value).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

// Дата и время для подсказки: «5 марта 2025 г., 14:30»
export const formatDateTime = (value) =>
  new Date(value).toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

// Относительное время по-русски без внешних библиотек: «только что», «5 минут назад»,
// «вчера», «3 дня назад», «2 месяца назад». now — текущий момент в мс (для проверки).
export function formatRelativeTime(value, now) {
  const seconds = Math.max(0, Math.round((now - new Date(value).getTime()) / 1000));
  if (seconds < 45) return 'только что';

  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} ${plural(minutes, ['минуту', 'минуты', 'минут'])} назад`;

  const hours = Math.round(seconds / 3600);
  if (hours < 24) return `${hours} ${plural(hours, ['час', 'часа', 'часов'])} назад`;

  const days = Math.round(seconds / 86400);
  if (days === 1) return 'вчера';
  if (days < 30) return `${days} ${plural(days, ['день', 'дня', 'дней'])} назад`;

  const months = Math.round(days / 30);
  if (months < 12) return `${months} ${plural(months, ['месяц', 'месяца', 'месяцев'])} назад`;

  const years = Math.round(days / 365);
  return `${years} ${plural(years, ['год', 'года', 'лет'])} назад`;
}

// Полных лет по дате «ГГГГ-ММ-ДД» (как backend/utils/profileInput.js: calcAge)
export function calcAge(birthDate, now = new Date()) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate || '');
  if (!match) return null;
  const [, year, month, day] = match.map(Number);
  let age = now.getFullYear() - year;
  if (now.getMonth() + 1 < month || (now.getMonth() + 1 === month && now.getDate() < day)) age -= 1;
  return age;
}

// Уровень кармы для значка и цвета. Карма — сумма лайков под комментариями пользователя
// (отрицательной не бывает).
export function karmaLevel(karma) {
  if (karma >= 50) return { key: 'top', label: 'Выдающаяся карма' };
  if (karma >= 10) return { key: 'high', label: 'Хорошая карма' };
  if (karma >= 1) return { key: 'low', label: 'Есть лайки' };
  return { key: 'none', label: 'Пока без лайков' };
}

// Размер картинки data URL в байтах (по длине base64 без служебного префикса)
export function dataUrlBytes(dataUrl) {
  const comma = dataUrl.indexOf(',');
  const payload = comma === -1 ? '' : dataUrl.slice(comma + 1);
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  return Math.floor((payload.length * 3) / 4) - padding;
}

// Инициалы для аватара без картинки: две буквы для «Иван Петров» или «ivan_petrov», иначе одна-две первые
export function getInitials(name) {
  const clean = String(name || '').trim();
  if (!clean) return '?';
  const parts = clean.split(/[\s._-]+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : [...clean].slice(0, 2).join('');
  return letters.toUpperCase();
}
