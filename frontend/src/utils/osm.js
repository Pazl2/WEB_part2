import { haversineKm } from './geo';

// Клиент бесплатных сервисов OpenStreetMap: поиск места и обратное геокодирование (Nominatim)
// и построение маршрута (публичный OSRM). Ключи не нужны.
// Соблюдаем политику использования сервисов:
//  - запросы к Nominatim идут через очередь с паузой не меньше 1 секунды;
//  - результаты кэшируются в памяти (повторный запрос сеть не трогает);
//  - у каждого запроса таймаут 10 секунд и поддержка отмены (AbortController);
//  - поиск запускается только по Enter или кнопке (это обеспечивает форма, не этот модуль).
// Ошибки — Error с понятным русским текстом; отмена запроса — AbortError (его надо игнорировать).

const NOMINATIM = 'https://nominatim.openstreetmap.org';
const OSRM = 'https://router.project-osrm.org';
const TIMEOUT_MS = 10000;
const MIN_INTERVAL_MS = 1000; // пауза между запросами к Nominatim
const CACHE_LIMIT = 200;
// Запасной вариант без OSRM: дорога длиннее прямой примерно на 20%, средняя скорость фуры 60 км/ч
const ROAD_FACTOR = 1.2;
const FALLBACK_SPEED_KMH = 60;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const abortError = () => new DOMException('Запрос отменён', 'AbortError');

// Запрос JSON с таймаутом и отменой. Внешняя отмена (signal) — AbortError,
// таймаут и сетевые сбои — Error с русским сообщением.
async function fetchJson(url, signal) {
  if (signal && signal.aborted) throw abortError();
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TIMEOUT_MS);
  const onAbort = () => controller.abort();
  if (signal) signal.addEventListener('abort', onAbort);

  try {
    const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!response.ok) {
      const error = new Error(
        response.status === 429
          ? 'Слишком много запросов к сервису карт. Подождите минуту и повторите'
          : `Сервис карт вернул ошибку (код ${response.status})`
      );
      error.status = response.status;
      throw error;
    }
    return await response.json();
  } catch (err) {
    if (err.status) throw err;
    if (timedOut) throw new Error('Сервис карт не ответил за 10 секунд. Повторите попытку позже', { cause: err });
    if (signal && signal.aborted) throw abortError();
    throw new Error('Нет связи с сервисом карт. Проверьте подключение к интернету', { cause: err });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

// ---------- Очередь запросов к Nominatim ----------

let queue = Promise.resolve();
let lastStart = 0;

// Выполняет task не раньше чем через MIN_INTERVAL_MS после начала предыдущего запроса.
// Если запрос отменили, пока он ждал очереди, он не отправляется вовсе.
function schedule(task, signal) {
  const run = queue.then(async () => {
    if (signal && signal.aborted) throw abortError();
    const wait = lastStart + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    if (signal && signal.aborted) throw abortError();
    lastStart = Date.now();
    return task();
  });
  queue = run.catch(() => {});
  return run;
}

// ---------- Кэш в памяти ----------

const cache = new Map();

function cacheGet(key) {
  return cache.get(key);
}

function cacheSet(key, value) {
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value); // вытесняем самую старую запись
  cache.set(key, value);
}

// ---------- Разбор адреса Nominatim ----------

// Населённый пункт: город, посёлок, деревня или ближайшее крупное административное образование
function pickCity(address) {
  return (
    address.city ||
    address.town ||
    address.village ||
    address.municipality ||
    address.hamlet ||
    address.suburb ||
    address.county ||
    address.state_district ||
    address.state ||
    ''
  );
}

// Улица с номером дома, если они есть
function pickStreet(address) {
  const road = address.road || address.pedestrian || address.footway || '';
  if (!road) return '';
  return address.house_number ? `${road}, ${address.house_number}` : road;
}

function parseAddress(item) {
  const address = item.address || {};
  return {
    displayName: item.display_name || '',
    city: pickCity(address),
    street: pickStreet(address),
    country: address.country || '',
    countryCode: (address.country_code || '').toUpperCase(),
  };
}

const roundKey = (n) => Number(n).toFixed(4);

// ---------- Публичные функции ----------

// Поиск места по названию: до 5 результатов [{ displayName, lat, lng, city, street, country, countryCode }]
export async function searchPlace(query, { signal } = {}) {
  const text = String(query || '').trim();
  if (text.length < 2) throw new Error('Введите название места (не короче 2 символов)');

  const key = `search:${text.toLowerCase()}`;
  const cached = cacheGet(key);
  if (cached) return cached;

  const url =
    `${NOMINATIM}/search?format=jsonv2&addressdetails=1&limit=5&accept-language=ru&q=${encodeURIComponent(text)}`;
  const data = await schedule(() => fetchJson(url, signal), signal);
  const results = (Array.isArray(data) ? data : [])
    .map((item) => ({ ...parseAddress(item), lat: Number(item.lat), lng: Number(item.lon) }))
    .filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));
  cacheSet(key, results);
  return results;
}

// Адрес по координатам: { displayName, city, street, country, countryCode }
export async function reverseGeocode(lat, lng, { signal } = {}) {
  const key = `reverse:${roundKey(lat)},${roundKey(lng)}`;
  const cached = cacheGet(key);
  if (cached) return cached;

  const url =
    `${NOMINATIM}/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}` +
    '&zoom=14&accept-language=ru';
  const data = await schedule(() => fetchJson(url, signal), signal);
  if (!data || data.error) {
    throw new Error('Для этой точки адрес не найден (возможно, это море или необитаемая местность). Выберите другую точку');
  }
  const result = parseAddress(data);
  cacheSet(key, result);
  return result;
}

// Прямая линия между точками и приблизительные расстояние и время (запасной вариант без OSRM)
function straightRoute(points) {
  const path = points.map((p) => [p.lat, p.lng]);
  let km = 0;
  for (let i = 1; i < path.length; i += 1) km += haversineKm(path[i - 1], path[i]);
  const distanceKm = Math.round(km * ROAD_FACTOR * 100) / 100;
  return {
    path,
    distanceKm,
    durationHours: Math.round((distanceKm / FALLBACK_SPEED_KMH) * 100) / 100,
    approximate: true,
  };
}

// Маршрут по дорогам между точками [{ lat, lng }, ...] (минимум две).
// Возвращает { path: [[lat, lng], ...], distanceKm, durationHours, approximate }.
// ВАЖНО: OSRM и GeoJSON используют порядок [долгота, широта]; здесь он меняется на [широта, долгота].
// Если OSRM недоступен или не нашёл маршрут — прямая линия, расстояние по гаверсинусу × 1.2
// и approximate: true (в интерфейсе подпись «приблизительно»).
export async function buildRoute(points, { signal } = {}) {
  if (!Array.isArray(points) || points.length < 2) throw new Error('Для маршрута нужно минимум две точки');

  const coords = points.map((p) => `${Number(p.lng).toFixed(6)},${Number(p.lat).toFixed(6)}`).join(';');
  const key = `route:${coords}`;
  const cached = cacheGet(key);
  if (cached) return cached;

  let result;
  try {
    const data = await fetchJson(`${OSRM}/route/v1/driving/${coords}?overview=full&geometries=geojson`, signal);
    const route = data && data.code === 'Ok' && data.routes && data.routes[0];
    if (!route || !route.geometry || !Array.isArray(route.geometry.coordinates) || route.geometry.coordinates.length < 2) {
      throw new Error('Маршрут не найден');
    }
    result = {
      path: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
      distanceKm: Math.round((route.distance / 1000) * 100) / 100,
      durationHours: Math.round((route.duration / 3600) * 100) / 100,
      approximate: false,
    };
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    result = straightRoute(points);
  }
  // Приблизительный результат не кэшируется: при следующей попытке снова спросим OSRM
  if (!result.approximate) cacheSet(key, result);
  return result;
}
