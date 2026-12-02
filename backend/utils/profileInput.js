const L = require('../config/limits');

// Разбор и проверка тела PUT /api/users/me/profile (по образцу postInput.js и parkingInput.js).
// Возвращает { value } или { error } (текст для ответа 400). Ничего не обрезает молча.
// Меняются только переданные поля (undefined — поле не трогаем); null и пустая строка
// сбрасывают поле в null. Поле username из тела НЕ читается: ник менять нельзя.

const DATA_URL_PREFIX_RE = /^data:(image\/(?:jpeg|png|webp));base64,/;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;

const isEmpty = (value) => value === null || (typeof value === 'string' && value.trim() === '');

// Полных лет на момент now по дате рождения «ГГГГ-ММ-ДД» (строка из DATEONLY).
// Возвращает null, если даты нет или она не разобралась.
function calcAge(birthDate, now = new Date()) {
  if (!birthDate) return null;
  const [year, month, day] = String(birthDate).slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return null;
  let age = now.getUTCFullYear() - year;
  const beforeBirthday =
    now.getUTCMonth() + 1 < month || (now.getUTCMonth() + 1 === month && now.getUTCDate() < day);
  if (beforeBirthday) age -= 1;
  return age;
}

// Первые байты файла должны соответствовать заявленному типу: так под видом картинки
// не сохранится произвольный текст или HTML.
function matchesImageSignature(mime, bytes) {
  if (mime === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === 'image/png') {
    return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b);
  }
  if (mime === 'image/webp') {
    return bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP';
  }
  return false;
}

// Аватар: data URL изображения (jpeg, png, webp) в base64; размер картинки — до 150 КБ
function parseAvatar(value) {
  if (isEmpty(value)) return { value: null };
  if (typeof value !== 'string') {
    return { error: 'Поле avatar должно быть строкой (data URL изображения)' };
  }
  const prefix = DATA_URL_PREFIX_RE.exec(value);
  if (!prefix) {
    return { error: 'Поле avatar: допустим только data URL изображения (image/jpeg, image/png или image/webp в base64)' };
  }
  const payload = value.slice(prefix[0].length);
  if (payload.length % 4 !== 0 || !BASE64_RE.test(payload)) {
    return { error: 'Поле avatar: некорректные данные base64' };
  }
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  const bytes = (payload.length / 4) * 3 - padding;
  if (bytes > L.PROFILE_AVATAR_MAX_BYTES) {
    return { error: `Поле avatar слишком большое: максимум ${L.PROFILE_AVATAR_MAX_BYTES / 1024} КБ` };
  }
  // 24 символа base64 — это первые 18 байт, для проверки сигнатуры достаточно
  if (bytes === 0 || !matchesImageSignature(prefix[1], Buffer.from(payload.slice(0, 24), 'base64'))) {
    return { error: 'Поле avatar: содержимое не похоже на изображение указанного формата' };
  }
  return { value };
}

function parseStatus(value) {
  if (isEmpty(value)) return { value: null };
  if (typeof value !== 'string') return { error: 'Поле status должно быть строкой' };
  const clean = value.trim();
  if (CONTROL_CHARS_RE.test(clean)) {
    return { error: 'Поле status не должно содержать управляющих символов' };
  }
  if ([...clean].length > L.PROFILE_STATUS_MAX) {
    return { error: `Поле status слишком длинное: максимум ${L.PROFILE_STATUS_MAX} символов` };
  }
  return { value: clean };
}

// Дата рождения «ГГГГ-ММ-ДД»; возраст по ней — от 18 до 90 лет
function parseBirthDate(value, now = new Date()) {
  if (isEmpty(value)) return { value: null };
  const match = typeof value === 'string' ? DATE_RE.exec(value.trim()) : null;
  if (!match) return { error: 'Поле birthDate: укажите дату в формате ГГГГ-ММ-ДД' };
  const [, year, month, day] = match.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  // Date молча переносит 31 февраля на март, поэтому сверяем части даты
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return { error: 'Поле birthDate: такой даты не существует' };
  }
  const age = calcAge(match[0], now);
  if (age < L.PROFILE_AGE_MIN || age > L.PROFILE_AGE_MAX) {
    return { error: `Возраст должен быть от ${L.PROFILE_AGE_MIN} до ${L.PROFILE_AGE_MAX} лет` };
  }
  return { value: match[0] };
}

// Водительский стаж: целое число лет от 0 до 60
function parseDrivingExperience(value) {
  if (isEmpty(value)) return { value: null };
  if (!Number.isInteger(value)) {
    return { error: 'Поле drivingExperience должно быть целым числом (лет)' };
  }
  if (value < L.PROFILE_EXPERIENCE_MIN || value > L.PROFILE_EXPERIENCE_MAX) {
    return { error: `Водительский стаж: от ${L.PROFILE_EXPERIENCE_MIN} до ${L.PROFILE_EXPERIENCE_MAX} лет` };
  }
  return { value };
}

const FIELDS = {
  avatar: parseAvatar,
  status: parseStatus,
  birthDate: parseBirthDate,
  drivingExperience: parseDrivingExperience,
};

function parseProfileInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Тело запроса должно быть JSON-объектом' };
  }
  const value = {};
  for (const [name, parse] of Object.entries(FIELDS)) {
    if (body[name] === undefined) continue;
    const result = parse(body[name]);
    if (result.error) return { error: result.error };
    value[name] = result.value;
  }
  if (Object.keys(value).length === 0) {
    return { error: `Передайте хотя бы одно поле: ${Object.keys(FIELDS).join(', ')}` };
  }
  return { value };
}

module.exports = { parseProfileInput, calcAge };
