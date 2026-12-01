const L = require('../config/limits');

// Разбор и проверка тела запроса для стоянок (по образцу postInput.js).
// Возвращает { value } или { error } (текст для ответа 400). Ничего не обрезает молча.
// Поле userId из тела запроса НЕ читается: владелец берётся из токена.
// PUT — полная замена: не переданные необязательные поля получают значения по умолчанию.

// Обязательная строка: trim, непустая, не длиннее max
function requiredString(value, label, max) {
  if (typeof value !== 'string' || !value.trim()) {
    return { error: `Поле ${label} обязательно` };
  }
  const clean = value.trim();
  if ([...clean].length > max) {
    return { error: `Поле ${label} слишком длинное: максимум ${max} символов` };
  }
  return { value: clean };
}

// Необязательная строка: undefined, null и пустая строка дают null
function optionalString(value, label, max) {
  if (value === undefined || value === null) return { value: null };
  if (typeof value !== 'string') return { error: `Поле ${label} должно быть строкой` };
  const clean = value.trim();
  if (!clean) return { value: null };
  if ([...clean].length > max) {
    return { error: `Поле ${label} слишком длинное: максимум ${max} символов` };
  }
  return { value: clean };
}

// Цена: число или строка вида "12.5" (не больше двух знаков после запятой)
function parsePrice(value) {
  if (value === undefined) return { value: 0 };
  const isNumber = typeof value === 'number' && Number.isFinite(value);
  const isString = typeof value === 'string' && /^\d{1,7}(\.\d{1,2})?$/.test(value.trim());
  if (!isNumber && !isString) {
    return { error: 'Поле pricePerNight должно быть числом (евро за ночь, 0 — бесплатно)' };
  }
  const n = Number(value);
  if (n < 0 || n > L.PARKING_PRICE_MAX) {
    return { error: `Цена за ночь: от 0 до ${L.PARKING_PRICE_MAX} евро` };
  }
  const cents = Math.round(n * 100);
  if (Math.abs(cents - n * 100) > 1e-6) {
    return { error: 'Цена за ночь: не более двух знаков после запятой' };
  }
  return { value: cents / 100 };
}

// Вместимость: целое число или null (не указана)
function parseCapacity(value) {
  if (value === undefined || value === null || value === '') return { value: null };
  if (!Number.isInteger(value)) {
    return { error: 'Поле capacity должно быть целым числом' };
  }
  if (value < L.PARKING_CAPACITY_MIN || value > L.PARKING_CAPACITY_MAX) {
    return { error: `Число мест: от ${L.PARKING_CAPACITY_MIN} до ${L.PARKING_CAPACITY_MAX}` };
  }
  return { value };
}

// Удобство: только true/false; не передано — false
function parseFlag(value, label) {
  if (value === undefined) return { value: false };
  if (typeof value !== 'boolean') return { error: `Поле ${label} должно быть true или false` };
  return { value };
}

function parseParkingInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Тело запроса должно быть JSON-объектом' };
  }

  const fields = {
    name: requiredString(body.name, 'name (название)', L.PARKING_NAME_MAX),
    country: requiredString(body.country, 'country (страна)', L.PARKING_COUNTRY_MAX),
    city: requiredString(body.city, 'city (город)', L.PARKING_CITY_MAX),
    address: optionalString(body.address, 'address (адрес)', L.PARKING_ADDRESS_MAX),
    description: optionalString(body.description, 'description (описание)', L.PARKING_DESCRIPTION_MAX),
    pricePerNight: parsePrice(body.pricePerNight),
    capacity: parseCapacity(body.capacity),
    hasShower: parseFlag(body.hasShower, 'hasShower'),
    hasSecurity: parseFlag(body.hasSecurity, 'hasSecurity'),
    hasCafe: parseFlag(body.hasCafe, 'hasCafe'),
  };

  const value = {};
  for (const [key, result] of Object.entries(fields)) {
    if (result.error) return { error: result.error };
    value[key] = result.value;
  }
  return { value };
}

module.exports = { parseParkingInput };
