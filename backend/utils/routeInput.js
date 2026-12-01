const L = require('../config/limits');
const { Parking } = require('../models');

// Разбор и проверка тела запроса для маршрутов (по образцу postInput.js).
// Возвращает { value } или { error } (текст для ответа 400). Ничего не обрезает молча.
// Поля author и userId из тела запроса НЕ читаются: их ставит сервер.
// PUT — полная замена: не переданные difficulty и parkingIds получают значения по умолчанию.

const INT32_MAX = 2147483647; // id в PostgreSQL — INTEGER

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

// countries может прийти массивом или строкой "Беларусь, Польша"
function parseCountries(countries) {
  const list = Array.isArray(countries) ? countries : typeof countries === 'string' ? countries.split(',') : null;
  if (!list || list.some((c) => typeof c !== 'string')) {
    return { error: 'Поле countries должно быть массивом строк или строкой через запятую' };
  }
  const unique = [...new Set(list.map((c) => c.trim()).filter(Boolean))];
  if (unique.length < 1 || unique.length > L.ROUTE_COUNTRIES_MAX_COUNT) {
    return { error: `Укажите от 1 до ${L.ROUTE_COUNTRIES_MAX_COUNT} стран маршрута` };
  }
  if (unique.some((c) => [...c].length > L.ROUTE_COUNTRY_MAX)) {
    return { error: `Название страны слишком длинное: максимум ${L.ROUTE_COUNTRY_MAX} символов` };
  }
  return { value: unique };
}

// Расстояние: число или числовая строка, в пределах от ROUTE_DISTANCE_MIN до ROUTE_DISTANCE_MAX
function parseDistance(value) {
  if (value === undefined || value === null || value === '') {
    return { error: 'Поле distanceKm обязательно' };
  }
  const isNumber = typeof value === 'number' && Number.isFinite(value);
  const isString = typeof value === 'string' && /^\d{1,6}(\.\d{1,2})?$/.test(value.trim());
  if (!isNumber && !isString) {
    return { error: 'Поле distanceKm должно быть числом (километры)' };
  }
  const n = Number(value);
  if (n < L.ROUTE_DISTANCE_MIN || n > L.ROUTE_DISTANCE_MAX) {
    return { error: `Расстояние: от ${L.ROUTE_DISTANCE_MIN} до ${L.ROUTE_DISTANCE_MAX} км` };
  }
  return { value: n };
}

// Формат parkingIds: целые положительные числа, без повторов, не более ROUTE_PARKINGS_MAX_COUNT
function parseParkingIdsFormat(parkingIds) {
  if (parkingIds === undefined || parkingIds === null) return { value: [] };
  if (!Array.isArray(parkingIds)) {
    return { error: 'Поле parkingIds должно быть массивом чисел' };
  }
  if (parkingIds.some((id) => !Number.isInteger(id) || id < 1 || id > INT32_MAX)) {
    return { error: 'Поле parkingIds: только целые положительные числа (id стоянок)' };
  }
  if (new Set(parkingIds).size !== parkingIds.length) {
    return { error: 'Поле parkingIds: стоянки не должны повторяться' };
  }
  if (parkingIds.length > L.ROUTE_PARKINGS_MAX_COUNT) {
    return { error: `Слишком много стоянок: максимум ${L.ROUTE_PARKINGS_MAX_COUNT}` };
  }
  return { value: parkingIds };
}

// Асинхронная функция: все id из parkingIds должны существовать в PostgreSQL (Parkings)
async function parseRouteInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Тело запроса должно быть JSON-объектом' };
  }

  const fields = {
    title: requiredString(body.title, 'title (название)', L.ROUTE_TITLE_MAX),
    description: requiredString(body.description, 'description (описание)', L.ROUTE_DESCRIPTION_MAX),
    fromCity: requiredString(body.fromCity, 'fromCity (город отправления)', L.ROUTE_CITY_MAX),
    toCity: requiredString(body.toCity, 'toCity (город назначения)', L.ROUTE_CITY_MAX),
    countries: parseCountries(body.countries),
    distanceKm: parseDistance(body.distanceKm),
    parkingIds: parseParkingIdsFormat(body.parkingIds),
  };

  const value = {};
  for (const [key, result] of Object.entries(fields)) {
    if (result.error) return { error: result.error };
    value[key] = result.value;
  }

  // Сложность необязательна: не передана — значение по умолчанию
  const { difficulty } = body;
  if (difficulty !== undefined && !L.ROUTE_DIFFICULTIES.includes(difficulty)) {
    return { error: `Сложность должна быть одной из: ${L.ROUTE_DIFFICULTIES.join(', ')}` };
  }
  value.difficulty = difficulty === undefined ? L.ROUTE_DEFAULT_DIFFICULTY : difficulty;

  // Проверка существования стоянок одним запросом
  if (value.parkingIds.length) {
    const found = await Parking.findAll({ where: { id: value.parkingIds }, attributes: ['id'], raw: true });
    const foundIds = new Set(found.map((p) => p.id));
    const missing = value.parkingIds.filter((id) => !foundIds.has(id));
    if (missing.length) {
      return { error: `Стоянки с id ${missing.join(', ')} не найдены` };
    }
  }

  return { value };
}

module.exports = { parseRouteInput };
