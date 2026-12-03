const { Op } = require('sequelize');
const { Parking, User, Route } = require('../models');
const L = require('../config/limits');
const { canModify } = require('../utils/permissions');
const {
  serializeParking,
  serializeParkings,
  serializeParkingMarkers,
} = require('../utils/serializeParking');
const { parseParkingInput } = require('../utils/parkingInput');

// Владелец подгружается всегда, но только id и username (email наружу не отдаём)
const OWNER_INCLUDE = [{ model: User, as: 'owner', attributes: ['id', 'username'] }];

// Порядок сортировки; id — чтобы порядок между страницами был стабильным
const SORT_ORDER = {
  new: [['createdAt', 'DESC'], ['id', 'DESC']],
  old: [['createdAt', 'ASC'], ['id', 'ASC']],
  price_asc: [['pricePerNight', 'ASC'], ['id', 'ASC']],
  price_desc: [['pricePerNight', 'DESC'], ['id', 'DESC']],
};

// Экранирование спецсимволов LIKE (\ % _), чтобы поиск работал как обычный текст
function escapeLike(str) {
  return str.replace(/[\\%_]/g, '\\$&');
}

// Целый параметр запроса в диапазоне [1, max]. undefined → значение по умолчанию,
// всё остальное (не число, дробь, выход за диапазон) → null.
function parseIntParam(value, fallback, max) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value)) return null;
  const n = Number(value);
  return n <= max ? n : null;
}

// Стоянка вместе с владельцем (для ответов после создания и изменения)
function findWithOwner(id) {
  return Parking.findByPk(id, { include: OWNER_INCLUDE });
}

// GET /api/parkings?search=&country=&hasShower=true&hasSecurity=true&hasCafe=true
//                  &maxPrice=&sort=new|old|price_asc|price_desc&page=1&limit=10
// Ответ: { items, total, page, limit, totalPages, countries }.
// countries — отсортированный список всех стран, в которых есть стоянки
// (без учёта текущих фильтров, по нему клиент строит выпадающий список).
async function getAllParkings(req, res, next) {
  try {
    const { search = '', country, sort = 'new', maxPrice } = req.query;
    if (typeof search !== 'string') {
      return res.status(400).json({ error: 'Некорректные параметры поиска' });
    }
    const searchText = search.trim();
    if (searchText.length > L.SEARCH_MAX) {
      return res.status(400).json({ error: `Запрос слишком длинный: максимум ${L.SEARCH_MAX} символов` });
    }
    if (
      country !== undefined &&
      (typeof country !== 'string' || !country.trim() || country.length > L.PARKING_COUNTRY_MAX)
    ) {
      return res.status(400).json({ error: 'Некорректный параметр country' });
    }
    if (typeof sort !== 'string' || !Object.hasOwn(SORT_ORDER, sort)) {
      return res.status(400).json({ error: `Параметр sort: ${L.PARKING_SORTS.join(', ')}` });
    }
    const page = parseIntParam(req.query.page, 1, L.PAGE_MAX);
    const limit = parseIntParam(req.query.limit, L.PAGE_SIZE_DEFAULT, L.PAGE_SIZE_MAX);
    if (page === null) return res.status(400).json({ error: 'Некорректный параметр page' });
    if (limit === null) {
      return res.status(400).json({ error: `Параметр limit: целое от 1 до ${L.PAGE_SIZE_MAX}` });
    }

    const where = {};

    if (searchText) {
      const pattern = { [Op.iLike]: `%${escapeLike(searchText)}%` };
      where[Op.or] = [
        { name: pattern },
        { city: pattern },
        { address: pattern },
        { description: pattern },
      ];
    }
    if (country !== undefined) where.country = country.trim();

    // Удобства: фильтр включается только значением 'true'
    for (const flag of ['hasShower', 'hasSecurity', 'hasCafe']) {
      const value = req.query[flag];
      if (value === undefined) continue;
      if (value !== 'true') {
        return res.status(400).json({ error: `Параметр ${flag}: допустимо только значение true` });
      }
      where[flag] = true;
    }

    if (maxPrice !== undefined) {
      if (
        typeof maxPrice !== 'string' ||
        !/^\d{1,7}(\.\d{1,2})?$/.test(maxPrice) ||
        Number(maxPrice) > L.PARKING_PRICE_MAX
      ) {
        return res.status(400).json({ error: `Параметр maxPrice: число от 0 до ${L.PARKING_PRICE_MAX}` });
      }
      where.pricePerNight = { [Op.lte]: Number(maxPrice) };
    }

    const [{ rows, count }, countryRows] = await Promise.all([
      Parking.findAndCountAll({
        where,
        include: OWNER_INCLUDE,
        order: SORT_ORDER[sort],
        offset: (page - 1) * limit,
        limit,
      }),
      Parking.findAll({ attributes: ['country'], group: ['country'], raw: true }),
    ]);

    const countries = countryRows.map((r) => r.country).sort((a, b) => a.localeCompare(b, 'ru'));

    res.status(200).json({
      items: serializeParkings(rows),
      total: count,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(count / limit)),
      countries,
    });
  } catch (err) {
    next(err);
  }
}

// GET /api/parkings/map?country=&hasShower=true&hasSecurity=true&hasCafe=true
// Компактный ответ для маркеров карты: массив { id, name, city, country, pricePerNight,
// latitude, longitude } только по стоянкам с заданными координатами, не больше
// PARKING_MAP_LIMIT записей. Владелец (и его email) и прочие поля не отдаются.
async function getParkingsMap(req, res, next) {
  try {
    const { country } = req.query;
    if (
      country !== undefined &&
      (typeof country !== 'string' || !country.trim() || country.length > L.PARKING_COUNTRY_MAX)
    ) {
      return res.status(400).json({ error: 'Некорректный параметр country' });
    }

    // Координаты задаются парой, но проверяем оба поля на случай ручных правок в БД
    const where = { latitude: { [Op.ne]: null }, longitude: { [Op.ne]: null } };
    if (country !== undefined) where.country = country.trim();

    // Удобства: как в списке, фильтр включается только значением 'true'
    for (const flag of ['hasShower', 'hasSecurity', 'hasCafe']) {
      const value = req.query[flag];
      if (value === undefined) continue;
      if (value !== 'true') {
        return res.status(400).json({ error: `Параметр ${flag}: допустимо только значение true` });
      }
      where[flag] = true;
    }

    const rows = await Parking.findAll({
      where,
      attributes: ['id', 'name', 'city', 'country', 'pricePerNight', 'latitude', 'longitude'],
      order: [['id', 'ASC']],
      limit: L.PARKING_MAP_LIMIT,
    });
    res.status(200).json(serializeParkingMarkers(rows));
  } catch (err) {
    next(err);
  }
}

async function getParkingById(req, res, next) {
  try {
    const parking = await findWithOwner(req.params.id);

    if (!parking) {
      return res.status(404).json({ error: `Стоянка с id=${req.params.id} не найдена` });
    }
    res.status(200).json(serializeParking(parking));
  } catch (err) {
    next(err);
  }
}

async function createParking(req, res, next) {
  try {
    // У новой стоянки координаты обязательны (нужны для карты и поиска рядом с маршрутом)
    const input = parseParkingInput(req.body, { requireCoordinates: true });
    if (input.error) {
      return res.status(400).json({ error: input.error });
    }

    // Владелец берётся из токена (req.user проверен на сервере);
    // userId из тела запроса игнорируется
    const created = await Parking.create({ ...input.value, userId: req.user.id });
    res.status(201).json(serializeParking(await findWithOwner(created.id)));
  } catch (err) {
    next(err);
  }
}

// PUT — полная замена полей, владелец не меняется никогда
async function updateParking(req, res, next) {
  try {
    const parking = await Parking.findByPk(req.params.id);

    if (!parking) {
      return res.status(404).json({ error: `Стоянка с id=${req.params.id} не найдена` });
    }
    if (!canModify(req.user, parking)) {
      return res.status(403).json({ error: 'Редактировать стоянку может только её владелец или админ' });
    }

    const input = parseParkingInput(req.body);
    if (input.error) {
      return res.status(400).json({ error: input.error });
    }

    await parking.update(input.value);
    res.status(200).json(serializeParking(await findWithOwner(parking.id)));
  } catch (err) {
    next(err);
  }
}

async function deleteParking(req, res, next) {
  try {
    const parking = await findWithOwner(req.params.id);

    if (!parking) {
      return res.status(404).json({ error: `Стоянка с id=${req.params.id} не найдена` });
    }
    if (!canModify(req.user, parking)) {
      return res.status(403).json({ error: 'Удалить стоянку может только её владелец или админ' });
    }

    // Сериализуем до удаления: удалённая запись возвращается в ответе
    const body = serializeParking(parking);
    await parking.destroy();
    // Внешнего ключа между PostgreSQL и MongoDB нет: убираем id удалённой стоянки
    // из маршрутов в коде. Операция идемпотентна, а serializeRoute и так пропускает
    // несуществующие стоянки, поэтому сбой здесь не ломает чтение маршрутов.
    await Route.updateMany({ parkingIds: parking.id }, { $pull: { parkingIds: parking.id } });
    res.status(200).json({ message: 'Стоянка удалена', parking: body });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getAllParkings,
  getParkingsMap,
  getParkingById,
  createParking,
  updateParking,
  deleteParking,
};
