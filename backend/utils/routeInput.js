const L = require('../config/limits');
const { Parking } = require('../models');
const { simplifyPathToLimit } = require('./geo');

// Разбор и проверка тела запроса для маршрутов (по образцу postInput.js).
// Возвращает { value } или { error } (текст для ответа 400). Ничего не обрезает молча.
// Поля author и userId из тела запроса НЕ читаются: их ставит сервер.
// PUT — полная замена: не переданные difficulty и parkingIds получают значения по умолчанию.
// Исключение — поля карты fromPoint, toPoint, path и durationHours: при создании fromPoint и
// toPoint обязательны, а при изменении не переданные поля карты остаются как были (иначе правка
// текста старого маршрута стирала бы его ломаную); null в path или durationHours сбрасывает поле.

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

// Число или числовая строка вида "53.9" в диапазоне [-max, max]; округляется до 6 знаков
function parseCoord(value, label, max) {
  const isNumber = typeof value === 'number' && Number.isFinite(value);
  const isString = typeof value === 'string' && /^[+-]?\d{1,3}(\.\d{1,15})?$/.test(value.trim());
  if (!isNumber && !isString) return { error: `${label} должна быть числом` };
  const n = Number(value);
  if (n < -max || n > max) return { error: `${label}: от -${max} до ${max}` };
  // + 0 убирает отрицательный ноль (-0)
  return { value: Math.round(n * 1e6) / 1e6 + 0 };
}

// Точка маршрута { lat, lng } (начало или конец): key — имя поля, human — пояснение для ошибки
function parsePoint(value, key, human) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { error: `Поле ${key} (${human}) обязательно: объект { lat, lng }` };
  }
  const lat = parseCoord(value.lat, `Широта (${key}.lat)`, L.PARKING_LAT_MAX);
  if (lat.error) return lat;
  const lng = parseCoord(value.lng, `Долгота (${key}.lng)`, L.PARKING_LNG_MAX);
  if (lng.error) return lng;
  return { value: { lat: lat.value, lng: lng.value } };
}

// Ломаная маршрута: массив [широта, долгота] (только числа), от 2 точек. Больше
// ROUTE_PATH_MAX_POINTS точек сервер прореживает сам (Рамер — Дуглас — Пекер), концы сохраняются.
function parsePath(path) {
  if (!Array.isArray(path)) return { error: 'Поле path должно быть массивом точек [широта, долгота]' };
  if (path.length < 2) return { error: 'Поле path: нужно не менее 2 точек' };
  if (path.length > L.ROUTE_PATH_INPUT_MAX_POINTS) {
    return { error: `Поле path слишком длинное: максимум ${L.ROUTE_PATH_INPUT_MAX_POINTS} точек` };
  }
  const points = [];
  for (const pt of path) {
    if (
      !Array.isArray(pt) ||
      pt.length !== 2 ||
      !pt.every((n) => typeof n === 'number' && Number.isFinite(n))
    ) {
      return { error: 'Поле path: каждая точка — массив из двух чисел [широта, долгота]' };
    }
    if (Math.abs(pt[0]) > L.PARKING_LAT_MAX || Math.abs(pt[1]) > L.PARKING_LNG_MAX) {
      return { error: 'Поле path: широта от -90 до 90, долгота от -180 до 180' };
    }
    points.push([Math.round(pt[0] * 1e6) / 1e6 + 0, Math.round(pt[1] * 1e6) / 1e6 + 0]);
  }
  return { value: simplifyPathToLimit(points, L.ROUTE_PATH_MAX_POINTS) };
}

// Время в пути, часов: число больше 0 и не больше ROUTE_DURATION_MAX
function parseDuration(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { error: 'Поле durationHours должно быть числом (часы)' };
  }
  if (value <= 0 || value > L.ROUTE_DURATION_MAX) {
    return { error: `Время в пути: больше 0 и не более ${L.ROUTE_DURATION_MAX} часов` };
  }
  return { value: Math.round(value * 100) / 100 };
}

// Поля карты. isCreate — fromPoint и toPoint обязательны. Не переданные (undefined)
// поля в результат не попадают; null в path и durationHours означает «сбросить».
function parseMapFields(body, isCreate) {
  const value = {};
  for (const [key, parse, nullable] of [
    ['fromPoint', (v) => parsePoint(v, 'fromPoint', 'начало маршрута'), false],
    ['toPoint', (v) => parsePoint(v, 'toPoint', 'конец маршрута'), false],
    ['path', parsePath, true],
    ['durationHours', parseDuration, true],
  ]) {
    const raw = body[key];
    if (raw === undefined) {
      if (isCreate && (key === 'fromPoint' || key === 'toPoint')) {
        return { error: `Поле ${key} обязательно: объект { lat, lng }` };
      }
      continue;
    }
    if (raw === null && nullable) {
      value[key] = null;
      continue;
    }
    const result = parse(raw);
    if (result.error) return { error: result.error };
    value[key] = result.value;
  }
  return { value };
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
async function parseRouteInput(body, { isCreate = false } = {}) {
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

  const map = parseMapFields(body, isCreate);
  if (map.error) return { error: map.error };
  Object.assign(value, map.value);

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
