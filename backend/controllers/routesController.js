const { Op } = require('sequelize');
const { Route, Parking } = require('../models');
const L = require('../config/limits');
const { canModify } = require('../utils/permissions');
const { serializeRoute, serializeRoutes } = require('../utils/serializeRoute');
const { parseRouteInput } = require('../utils/routeInput');
const { toCoordinate } = require('../utils/serializeParking');
const { boundingBox, nearestOnPath } = require('../utils/geo');

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Целый параметр запроса в диапазоне [1, max]. undefined → значение по умолчанию,
// всё остальное (не число, дробь, выход за диапазон) → null.
function parseIntParam(value, fallback, max) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value)) return null;
  const n = Number(value);
  return n <= max ? n : null;
}

// Порядок сортировки; _id — чтобы порядок между страницами был стабильным
const SORT_ORDER = {
  new: { createdAt: -1, _id: -1 },
  old: { createdAt: 1, _id: 1 },
  short: { distanceKm: 1, _id: 1 },
  long: { distanceKm: -1, _id: -1 },
};

// GET /api/routes?search=&country=&difficulty=&sort=new|old|short|long&page=1&limit=10
// Ответ: { items, total, page, limit, totalPages, countries }.
// countries — отсортированный список всех стран, через которые проходят маршруты
// (без учёта текущих фильтров, по нему клиент строит выпадающий список).
async function getAllRoutes(req, res, next) {
  try {
    const { search = '', country, difficulty, sort = 'new' } = req.query;
    if (typeof search !== 'string') {
      return res.status(400).json({ error: 'Некорректные параметры поиска' });
    }
    const searchText = search.trim();
    if (searchText.length > L.SEARCH_MAX) {
      return res.status(400).json({ error: `Запрос слишком длинный: максимум ${L.SEARCH_MAX} символов` });
    }
    if (
      country !== undefined &&
      (typeof country !== 'string' || !country.trim() || country.length > L.ROUTE_COUNTRY_MAX)
    ) {
      return res.status(400).json({ error: 'Некорректный параметр country' });
    }
    if (difficulty !== undefined && !L.ROUTE_DIFFICULTIES.includes(difficulty)) {
      return res.status(400).json({ error: `Сложность должна быть одной из: ${L.ROUTE_DIFFICULTIES.join(', ')}` });
    }
    if (typeof sort !== 'string' || !Object.hasOwn(SORT_ORDER, sort)) {
      return res.status(400).json({ error: `Параметр sort: ${L.ROUTE_SORTS.join(', ')}` });
    }
    const page = parseIntParam(req.query.page, 1, L.PAGE_MAX);
    const limit = parseIntParam(req.query.limit, L.PAGE_SIZE_DEFAULT, L.PAGE_SIZE_MAX);
    if (page === null) return res.status(400).json({ error: 'Некорректный параметр page' });
    if (limit === null) {
      return res.status(400).json({ error: `Параметр limit: целое от 1 до ${L.PAGE_SIZE_MAX}` });
    }

    const filter = {};
    if (country !== undefined) filter.countries = country.trim();
    if (difficulty !== undefined) filter.difficulty = difficulty;
    if (searchText) {
      const re = new RegExp(escapeRegExp(searchText), 'i');
      filter.$or = [
        { title: re },
        { description: re },
        { fromCity: re },
        { toCity: re },
        { author: re },
      ];
    }

    const [routes, total, countryList] = await Promise.all([
      Route.find(filter)
        .sort(SORT_ORDER[sort])
        .skip((page - 1) * limit)
        .limit(limit),
      Route.countDocuments(filter),
      Route.distinct('countries'),
    ]);

    res.status(200).json({
      items: await serializeRoutes(routes),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      countries: countryList.sort((a, b) => a.localeCompare(b, 'ru')),
    });
  } catch (err) {
    next(err);
  }
}

async function getRouteById(req, res, next) {
  try {
    const route = await Route.findById(req.params.id);

    if (!route) {
      return res.status(404).json({ error: `Маршрут с id=${req.params.id} не найден` });
    }
    res.status(200).json(await serializeRoute(route));
  } catch (err) {
    next(err);
  }
}

async function createRoute(req, res, next) {
  try {
    // При создании начало и конец маршрута на карте (fromPoint, toPoint) обязательны
    const input = await parseRouteInput(req.body, { isCreate: true });
    if (input.error) {
      return res.status(400).json({ error: input.error });
    }

    // Автор и владелец берутся из учётной записи (req.user проверен на сервере).
    // Поля author и userId из тела запроса игнорируются.
    const route = await Route.create({
      ...input.value,
      author: req.user.username,
      userId: req.user.id,
    });
    res.status(201).json(await serializeRoute(route));
  } catch (err) {
    next(err);
  }
}

// PUT — полная замена полей; author и userId не меняются никогда
async function updateRoute(req, res, next) {
  try {
    const route = await Route.findById(req.params.id);

    if (!route) {
      return res.status(404).json({ error: `Маршрут с id=${req.params.id} не найден` });
    }
    if (!canModify(req.user, route)) {
      return res.status(403).json({ error: 'Редактировать маршрут может только его автор или админ' });
    }

    const input = await parseRouteInput(req.body);
    if (input.error) {
      return res.status(400).json({ error: input.error });
    }

    route.set(input.value);
    await route.save();
    res.status(200).json(await serializeRoute(route));
  } catch (err) {
    next(err);
  }
}

// Округление до сотых (для расстояний в километрах)
const round2 = (n) => Math.round(n * 100) / 100;

// POST /api/routes/nearby-parkings  { path: [[lat, lng], …], radiusKm }
// Стоянки не дальше radiusKm от ломаной (по умолчанию 15, максимум 50; path — от 1 до 2000 точек).
// Сначала из БД выбираются стоянки внутри прямоугольника вокруг ломаной с отступом radiusKm
// (дешёвый фильтр по индексируемым числам), затем для них считается точное расстояние до
// отрезков. Ответ — массив до 50 стоянок, отсортированных по positionKm (положению вдоль пути).
// Если подходящих больше 50, остаются 50 ближайших к маршруту.
async function findNearbyParkings(req, res, next) {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Тело запроса должно быть JSON-объектом' });
    }
    const { path, radiusKm = L.NEARBY_RADIUS_DEFAULT_KM } = body;

    if (!Array.isArray(path) || path.length === 0) {
      return res.status(400).json({ error: 'Поле path обязательно: массив точек [широта, долгота]' });
    }
    if (path.length > L.NEARBY_PATH_MAX_POINTS) {
      return res.status(400).json({ error: `Поле path слишком длинное: максимум ${L.NEARBY_PATH_MAX_POINTS} точек` });
    }
    const validPoint = (pt) =>
      Array.isArray(pt) &&
      pt.length === 2 &&
      pt.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
      Math.abs(pt[0]) <= L.PARKING_LAT_MAX &&
      Math.abs(pt[1]) <= L.PARKING_LNG_MAX;
    if (!path.every(validPoint)) {
      return res.status(400).json({
        error: 'Поле path: каждая точка — массив [широта, долгота], широта от -90 до 90, долгота от -180 до 180',
      });
    }
    if (
      typeof radiusKm !== 'number' ||
      !Number.isFinite(radiusKm) ||
      radiusKm <= 0 ||
      radiusKm > L.NEARBY_RADIUS_MAX_KM
    ) {
      return res.status(400).json({ error: `Поле radiusKm: число больше 0 и не более ${L.NEARBY_RADIUS_MAX_KM} (км)` });
    }

    const box = boundingBox(path, radiusKm);
    const candidates = await Parking.findAll({
      where: {
        latitude: { [Op.between]: [box.minLat, box.maxLat] },
        longitude: { [Op.between]: [box.minLng, box.maxLng] },
      },
      attributes: ['id', 'name', 'city', 'country', 'pricePerNight', 'latitude', 'longitude'],
      order: [['id', 'ASC']],
      limit: L.NEARBY_FETCH_LIMIT,
    });

    const found = [];
    for (const parking of candidates) {
      const latitude = toCoordinate(parking.latitude);
      const longitude = toCoordinate(parking.longitude);
      const { distanceKm, positionKm } = nearestOnPath(path, [latitude, longitude]);
      if (distanceKm > radiusKm) continue;
      found.push({
        id: parking.id,
        name: parking.name,
        city: parking.city,
        country: parking.country,
        latitude,
        longitude,
        pricePerNight: Number(parking.pricePerNight),
        distanceToRouteKm: round2(distanceKm),
        positionKm: round2(positionKm),
      });
    }

    const result = found
      .sort((a, b) => a.distanceToRouteKm - b.distanceToRouteKm || a.id - b.id)
      .slice(0, L.NEARBY_RESULT_LIMIT)
      .sort((a, b) => a.positionKm - b.positionKm || a.id - b.id);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

async function deleteRoute(req, res, next) {
  try {
    const route = await Route.findById(req.params.id);

    if (!route) {
      return res.status(404).json({ error: `Маршрут с id=${req.params.id} не найден` });
    }
    if (!canModify(req.user, route)) {
      return res.status(403).json({ error: 'Удалить маршрут может только его автор или админ' });
    }

    await route.deleteOne();
    // возвращаем удалённый документ в ответе
    res.status(200).json({ message: 'Маршрут удалён', route: await serializeRoute(route) });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getAllRoutes,
  getRouteById,
  createRoute,
  updateRoute,
  deleteRoute,
  findNearbyParkings,
};
