const { Route } = require('../models');
const L = require('../config/limits');
const { canModify } = require('../utils/permissions');
const { serializeRoute, serializeRoutes } = require('../utils/serializeRoute');
const { parseRouteInput } = require('../utils/routeInput');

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
    const input = await parseRouteInput(req.body);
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
};
