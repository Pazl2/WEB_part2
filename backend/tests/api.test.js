// Интеграционные тесты REST API (стоянки, маршруты, авторизация). Сервер запускается
// отдельным процессом на порту 3198, временные пользователи создаются напрямую в БД,
// JWT выпускается через jsonwebtoken, запросы идут глобальным fetch. В конце все данные
// тестов удаляются из PostgreSQL и MongoDB (по id созданных пользователей), чужие
// данные не затрагиваются.
// Нужны запущенные PostgreSQL и MongoDB из .env и применённые миграции.  Запуск: npm test
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const { jwtSecret } = require('../config/env');
const connectDB = require('../db');
const { sequelize, User, Parking, Route } = require('../models');

const PORT = 3198;
const BASE = `http://localhost:${PORT}`;
const suffix = Math.random().toString(36).slice(2, 8);
// Уникальные страны: фильтры и пагинация видят только данные этого прогона
const COUNTRY = `Testland-${suffix}`;
const MISC_COUNTRY = `${COUNTRY}-misc`;
const NO_SUCH_ID = 2147483000; // заведомо несуществующий id стоянки

let server;
const users = {};
const tokens = {};
const fx = {}; // заготовки, созданные напрямую в БД

const tokenFor = (user) => jwt.sign({ id: user.id }, jwtSecret, { algorithm: 'HS256', expiresIn: '10m' });

// Обёртка над fetch: возвращает { status, body } (body = null, если ответ не JSON)
async function api(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const parkingBody = (overrides = {}) => ({
  name: `Test parking ${suffix}`,
  country: MISC_COUNTRY,
  city: `City-${suffix}`,
  address: 'ул. Тестовая, 1',
  description: 'Тестовая стоянка',
  pricePerNight: 12.5,
  capacity: 50,
  hasShower: true,
  hasSecurity: false,
  hasCafe: true,
  ...overrides,
});

const routeBody = (overrides = {}) => ({
  title: `Test route ${suffix}`,
  description: 'Тестовый маршрут',
  fromCity: 'Минск',
  toCity: 'Берлин',
  countries: ['Беларусь', 'Польша', 'Германия'],
  distanceKm: 1060,
  ...overrides,
});

// Заготовка стоянки напрямую в БД (в обход API и лимитов частоты)
const makeParking = (overrides = {}) =>
  Parking.create({ ...parkingBody(), userId: users.user.id, ...overrides });

// Проверка ответа 400 с фрагментом текста ошибки
function assertBadRequest(res, fragment) {
  assert.equal(res.status, 400);
  assert.ok(res.body.error.includes(fragment), `Ожидали «${fragment}», получили «${res.body.error}»`);
}

before(async () => {
  await connectDB();
  for (const name of ['user', 'other', 'admin', 'victim']) {
    users[name] = await User.create({
      email: `apitest_${name}_${suffix}@example.com`,
      username: `apitest_${name}_${suffix}`,
      password: 'not-a-real-hash',
      role: name === 'admin' ? 'admin' : 'user',
    });
    tokens[name] = tokenFor(users[name]);
  }

  // Пять стоянок в одной уникальной стране: для фильтров, сортировки и пагинации
  const list = [
    { name: `Alpha ${suffix}`, pricePerNight: 30, hasShower: true },
    { name: `Bravo ${suffix}`, pricePerNight: 10, hasShower: false },
    { name: `Charlie ${suffix}`, pricePerNight: 0, hasShower: true },
    { name: `Delta ${suffix}`, pricePerNight: 20, hasShower: false },
    // единственная запись с символом % в описании — проверка экранирования LIKE
    { name: `Echo ${suffix}`, pricePerNight: 5, hasShower: true, description: 'Скидка 100% для членов клуба' },
  ];
  fx.list = [];
  for (const item of list) fx.list.push(await makeParking({ country: COUNTRY, ...item }));

  fx.foreign = await makeParking({ name: `Foreign ${suffix}` }); // для проверок 403
  fx.adminTarget = await makeParking({ name: `AdminTarget ${suffix}` }); // удалит admin
  fx.rp1 = await makeParking({ name: `RouteStop1 ${suffix}` });
  fx.rp2 = await makeParking({ name: `RouteStop2 ${suffix}` });
  fx.foreignRoute = await Route.create({
    ...routeBody({ title: `Foreign route ${suffix}` }),
    author: users.user.username,
    userId: users.user.id,
  });

  server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(PORT) } });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Сервер не запустился')), 15000);
    server.stdout.on('data', (chunk) => {
      if (String(chunk).includes('Server running')) {
        clearTimeout(timer);
        resolve();
      }
    });
    server.once('exit', () => reject(new Error('Сервер завершился при запуске')));
  });
});

after(async () => {
  if (server) server.kill();
  // Удаляем только данные, созданные этим прогоном: по id временных пользователей
  const ids = Object.values(users).map((u) => u.id);
  await Route.deleteMany({ userId: { $in: ids } });
  await Parking.destroy({ where: { userId: ids } });
  await User.destroy({ where: { id: ids } });
  await mongoose.disconnect();
  await sequelize.close();
});

// ---------------------------------------------------------------- Стоянки

test('TC-01 Стоянки: полный цикл создание → чтение → обновление → удаление', async () => {
  const created = await api('/api/parkings', { method: 'POST', token: tokens.user, body: parkingBody() });
  assert.equal(created.status, 201);
  const p = created.body;
  assert.equal(p.name, `Test parking ${suffix}`);
  assert.equal(p.pricePerNight, 12.5); // DECIMAL отдаётся числом, а не строкой
  assert.equal(p.userId, users.user.id);
  assert.deepEqual(p.user, { id: users.user.id, username: users.user.username });
  assert.ok(!JSON.stringify(p).includes(users.user.email), 'email не должен попадать в ответ');

  const read = await api(`/api/parkings/${p.id}`);
  assert.equal(read.status, 200);
  assert.equal(read.body.id, p.id);
  assert.equal(read.body.city, `City-${suffix}`);

  // PUT — полная замена: hasCafe не передан и сбрасывается в false
  const { hasCafe, ...rest } = parkingBody({ name: `Updated ${suffix}`, pricePerNight: 0, capacity: 10 });
  const updated = await api(`/api/parkings/${p.id}`, { method: 'PUT', token: tokens.user, body: rest });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.name, `Updated ${suffix}`);
  assert.equal(updated.body.pricePerNight, 0);
  assert.equal(updated.body.capacity, 10);
  assert.equal(updated.body.hasCafe, false);
  assert.equal(updated.body.userId, users.user.id);

  const removed = await api(`/api/parkings/${p.id}`, { method: 'DELETE', token: tokens.user });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.message, 'Стоянка удалена');
  assert.equal(removed.body.parking.id, p.id);

  const gone = await api(`/api/parkings/${p.id}`);
  assert.equal(gone.status, 404);
});

test('TC-02 Стоянки: анонимный POST → 401', async () => {
  const res = await api('/api/parkings', { method: 'POST', body: parkingBody() });
  assert.equal(res.status, 401);
});

test('TC-03 Стоянки: чужой PUT → 403, запись не изменилась', async () => {
  const res = await api(`/api/parkings/${fx.foreign.id}`, {
    method: 'PUT',
    token: tokens.other,
    body: parkingBody({ name: 'Взлом' }),
  });
  assert.equal(res.status, 403);
  const check = await api(`/api/parkings/${fx.foreign.id}`);
  assert.equal(check.body.name, `Foreign ${suffix}`);
});

test('TC-04 Стоянки: чужой DELETE → 403, запись осталась', async () => {
  const res = await api(`/api/parkings/${fx.foreign.id}`, { method: 'DELETE', token: tokens.other });
  assert.equal(res.status, 403);
  const check = await api(`/api/parkings/${fx.foreign.id}`);
  assert.equal(check.status, 200);
});

test('TC-05 Стоянки: admin удаляет чужую стоянку → 200', async () => {
  const res = await api(`/api/parkings/${fx.adminTarget.id}`, { method: 'DELETE', token: tokens.admin });
  assert.equal(res.status, 200);
  assert.equal(res.body.parking.id, fx.adminTarget.id);
  const check = await api(`/api/parkings/${fx.adminTarget.id}`);
  assert.equal(check.status, 404);
});

test('TC-06 Стоянки: пустое имя → 400', async () => {
  const res = await api('/api/parkings', { method: 'POST', token: tokens.user, body: parkingBody({ name: '   ' }) });
  assertBadRequest(res, 'name');
});

test('TC-07 Стоянки: имя из 101 символа → 400', async () => {
  const res = await api('/api/parkings', {
    method: 'POST',
    token: tokens.user,
    body: parkingBody({ name: 'a'.repeat(101) }),
  });
  assertBadRequest(res, 'максимум 100');
});

test('TC-08 Стоянки: отрицательная цена → 400', async () => {
  const res = await api('/api/parkings', {
    method: 'POST',
    token: tokens.user,
    body: parkingBody({ pricePerNight: -5 }),
  });
  assertBadRequest(res, 'Цена за ночь');
});

test('TC-09 Стоянки: capacity = 0 → 400', async () => {
  const res = await api('/api/parkings', { method: 'POST', token: tokens.user, body: parkingBody({ capacity: 0 }) });
  assertBadRequest(res, 'Число мест');
});

test('TC-10 Стоянки: поле userId в теле игнорируется, владелец — из токена', async () => {
  const res = await api('/api/parkings', {
    method: 'POST',
    token: tokens.user,
    body: parkingBody({ userId: users.other.id }),
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.userId, users.user.id);
  assert.equal(res.body.user.id, users.user.id);
});

test('TC-11 Стоянки: фильтр country и список countries', async () => {
  const res = await api(`/api/parkings?country=${encodeURIComponent(COUNTRY)}&limit=50`);
  assert.equal(res.status, 200);
  assert.equal(res.body.total, 5);
  assert.equal(res.body.items.length, 5);
  assert.ok(res.body.items.every((p) => p.country === COUNTRY));
  // countries — отсортированный список стран, в нём есть тестовая
  assert.ok(res.body.countries.includes(COUNTRY));
  assert.deepEqual(res.body.countries, [...res.body.countries].sort((a, b) => a.localeCompare(b, 'ru')));
});

test('TC-12 Стоянки: фильтр hasShower=true (значение false недопустимо)', async () => {
  const res = await api(`/api/parkings?country=${encodeURIComponent(COUNTRY)}&hasShower=true`);
  assert.equal(res.status, 200);
  assert.equal(res.body.total, 3);
  assert.ok(res.body.items.every((p) => p.hasShower === true));

  const bad = await api('/api/parkings?hasShower=false');
  assert.equal(bad.status, 400);
});

test('TC-13 Стоянки: поиск search без учёта регистра и с экранированием %', async () => {
  const byName = await api(`/api/parkings?search=${encodeURIComponent(`alpha ${suffix}`)}`);
  assert.equal(byName.status, 200);
  assert.equal(byName.body.total, 1);
  assert.equal(byName.body.items[0].name, `Alpha ${suffix}`);

  // «%» ищется как обычный символ: подходит только описание «Скидка 100% …»
  const percent = await api(`/api/parkings?search=${encodeURIComponent('%')}&country=${encodeURIComponent(COUNTRY)}`);
  assert.equal(percent.status, 200);
  assert.equal(percent.body.total, 1);
  assert.equal(percent.body.items[0].name, `Echo ${suffix}`);
});

test('TC-14 Стоянки: сортировка sort=price_asc (и price_desc)', async () => {
  const country = encodeURIComponent(COUNTRY);
  const asc = await api(`/api/parkings?country=${country}&sort=price_asc&limit=50`);
  assert.equal(asc.status, 200);
  assert.deepEqual(asc.body.items.map((p) => p.pricePerNight), [0, 5, 10, 20, 30]);

  const desc = await api(`/api/parkings?country=${country}&sort=price_desc&limit=50`);
  assert.deepEqual(desc.body.items.map((p) => p.pricePerNight), [30, 20, 10, 5, 0]);

  const bad = await api('/api/parkings?sort=cheap');
  assert.equal(bad.status, 400);
});

test('TC-15 Стоянки: пагинация limit=2&page=2', async () => {
  const country = encodeURIComponent(COUNTRY);
  const page2 = await api(`/api/parkings?country=${country}&limit=2&page=2`);
  assert.equal(page2.status, 200);
  assert.equal(page2.body.items.length, 2);
  assert.equal(page2.body.page, 2);
  assert.equal(page2.body.limit, 2);
  assert.equal(page2.body.total, 5);
  assert.equal(page2.body.totalPages, 3);

  // Страницы не пересекаются: 2 + 2 + 1 разные записи
  const page1 = await api(`/api/parkings?country=${country}&limit=2&page=1`);
  const page3 = await api(`/api/parkings?country=${country}&limit=2&page=3`);
  assert.equal(page3.body.items.length, 1);
  const ids = [...page1.body.items, ...page2.body.items, ...page3.body.items].map((p) => p.id);
  assert.equal(new Set(ids).size, 5);
});

test('TC-16 Стоянки: несуществующий id → 404', async () => {
  const res = await api(`/api/parkings/${NO_SUCH_ID}`);
  assert.equal(res.status, 404);
  assert.ok(res.body.error.includes(String(NO_SUCH_ID)));
});

test("TC-17 Стоянки: id='abc' → 400", async () => {
  const res = await api('/api/parkings/abc');
  assert.equal(res.status, 400);
  const del = await api('/api/parkings/abc', { method: 'DELETE', token: tokens.user });
  assert.equal(del.status, 400);
});

// ---------------------------------------------------------------- Маршруты

test('TC-18 Маршруты: полный цикл создание → чтение → обновление → удаление', async () => {
  // author и userId в теле игнорируются
  const created = await api('/api/routes', {
    method: 'POST',
    token: tokens.user,
    body: routeBody({ author: 'hacker', userId: users.other.id }),
  });
  assert.equal(created.status, 201);
  const r = created.body;
  assert.equal(r.author, users.user.username);
  assert.equal(r.userId, users.user.id);
  assert.equal(r.difficulty, 'Средний'); // значение по умолчанию
  assert.deepEqual(r.parkings, []);
  assert.deepEqual(r.user, { id: users.user.id, username: users.user.username });
  assert.ok(!JSON.stringify(r).includes(users.user.email));

  const read = await api(`/api/routes/${r.id}`);
  assert.equal(read.status, 200);
  assert.equal(read.body.title, `Test route ${suffix}`);

  const updated = await api(`/api/routes/${r.id}`, {
    method: 'PUT',
    token: tokens.user,
    body: routeBody({ title: `Updated route ${suffix}`, difficulty: 'Сложный', distanceKm: 1200 }),
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.title, `Updated route ${suffix}`);
  assert.equal(updated.body.difficulty, 'Сложный');
  assert.equal(updated.body.distanceKm, 1200);
  assert.equal(updated.body.author, users.user.username); // author не меняется
  assert.equal(updated.body.userId, users.user.id);

  const found = await api(`/api/routes?search=${encodeURIComponent(`updated route ${suffix}`)}`);
  assert.equal(found.status, 200);
  assert.equal(found.body.total, 1);

  const removed = await api(`/api/routes/${r.id}`, { method: 'DELETE', token: tokens.user });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.message, 'Маршрут удалён');
  assert.equal(removed.body.route.id, r.id);

  const gone = await api(`/api/routes/${r.id}`);
  assert.equal(gone.status, 404);
});

test('TC-19 Маршруты: parkingIds с несуществующей стоянкой → 400', async () => {
  const res = await api('/api/routes', {
    method: 'POST',
    token: tokens.user,
    body: routeBody({ parkingIds: [fx.rp1.id, NO_SUCH_ID] }),
  });
  assertBadRequest(res, `Стоянки с id ${NO_SUCH_ID} не найдены`);
});

test('TC-20 Маршруты: повторы в parkingIds → 400', async () => {
  const res = await api('/api/routes', {
    method: 'POST',
    token: tokens.user,
    body: routeBody({ parkingIds: [fx.rp1.id, fx.rp1.id] }),
  });
  assertBadRequest(res, 'не должны повторяться');
});

test('TC-21 Маршруты: 11 стоянок в parkingIds → 400', async () => {
  const res = await api('/api/routes', {
    method: 'POST',
    token: tokens.user,
    body: routeBody({ parkingIds: Array.from({ length: 11 }, (_, i) => i + 1) }),
  });
  assertBadRequest(res, 'максимум 10');
});

test('TC-22 Маршруты: GET /:id возвращает parkings с названиями', async () => {
  const created = await api('/api/routes', {
    method: 'POST',
    token: tokens.user,
    body: routeBody({ title: `Main route ${suffix}`, parkingIds: [fx.rp1.id, fx.rp2.id] }),
  });
  assert.equal(created.status, 201);
  fx.mainRouteId = created.body.id;

  const res = await api(`/api/routes/${fx.mainRouteId}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.parkingIds, [fx.rp1.id, fx.rp2.id]);
  assert.deepEqual(res.body.parkings, [
    { id: fx.rp1.id, name: fx.rp1.name, city: fx.rp1.city, country: fx.rp1.country, latitude: null, longitude: null },
    { id: fx.rp2.id, name: fx.rp2.name, city: fx.rp2.city, country: fx.rp2.country, latitude: null, longitude: null },
  ]);
});

test('TC-23 Маршруты: удаление стоянки убирает её id из маршрута', async () => {
  const del = await api(`/api/parkings/${fx.rp2.id}`, { method: 'DELETE', token: tokens.user });
  assert.equal(del.status, 200);

  const res = await api(`/api/routes/${fx.mainRouteId}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.parkingIds, [fx.rp1.id]);
  assert.equal(res.body.parkings.length, 1);
  assert.equal(res.body.parkings[0].id, fx.rp1.id);
});

test('TC-24 Маршруты: чужой PUT → 403, маршрут не изменился', async () => {
  const id = String(fx.foreignRoute._id);
  const res = await api(`/api/routes/${id}`, {
    method: 'PUT',
    token: tokens.other,
    body: routeBody({ title: 'Взлом' }),
  });
  assert.equal(res.status, 403);
  const check = await api(`/api/routes/${id}`);
  assert.equal(check.body.title, `Foreign route ${suffix}`);
});

test('TC-25 Маршруты: невалидный ObjectId → 400', async () => {
  const get = await api('/api/routes/abc');
  assert.equal(get.status, 400);
  const put = await api('/api/routes/abc', { method: 'PUT', token: tokens.user, body: routeBody() });
  assert.equal(put.status, 400);
});

test('TC-26 Пользователи: удаление админом удаляет его маршруты и стоянки, чистит ссылки в чужих маршрутах', async () => {
  // у удаляемого пользователя есть стоянка и маршрут с ней
  const park = await api('/api/parkings', { method: 'POST', token: tokens.victim, body: parkingBody({ name: `Victim ${suffix}` }) });
  assert.equal(park.status, 201);
  const own = await api('/api/routes', {
    method: 'POST',
    token: tokens.victim,
    body: routeBody({ title: `Victim route ${suffix}`, parkingIds: [park.body.id] }),
  });
  assert.equal(own.status, 201);
  // чужой маршрут ссылается на стоянку удаляемого пользователя и на стоянку другого
  const foreign = await api('/api/routes', {
    method: 'POST',
    token: tokens.other,
    body: routeBody({ title: `Other route ${suffix}`, parkingIds: [park.body.id, fx.rp1.id] }),
  });
  assert.equal(foreign.status, 201);

  const del = await api(`/api/users/${users.victim.id}`, { method: 'DELETE', token: tokens.admin });
  assert.equal(del.status, 200);
  assert.equal(del.body.deletedRoutes, 1);
  assert.equal(del.body.routesWithParkingsRemoved, 1);

  assert.equal((await api(`/api/parkings/${park.body.id}`)).status, 404);
  assert.equal((await api(`/api/routes/${own.body.id}`)).status, 404);
  const left = await api(`/api/routes/${foreign.body.id}`);
  assert.equal(left.status, 200);
  assert.deepEqual(left.body.parkingIds, [fx.rp1.id]);
  assert.equal(await User.findByPk(users.victim.id), null);
});

// ---------------------------------------------------------------- Авторизация

test('TC-27 Auth: GET /api/auth/me без токена → 401', async () => {
  const res = await api('/api/auth/me');
  assert.equal(res.status, 401);
});

test('TC-28 Auth: GET /api/auth/me с токеном → 200 и без поля password', async () => {
  const res = await api('/api/auth/me', { token: tokens.user });
  assert.equal(res.status, 200);
  const me = res.body.user ?? res.body; // ответ может быть обёрнут в { user }
  assert.equal(me.id, users.user.id);
  assert.equal(me.username, users.user.username);
  assert.ok(!('password' in me));
  assert.ok(!JSON.stringify(res.body).includes('not-a-real-hash'));
});

// ---------------------------------------------------------------- Координаты и карта

// Для создания через API берём пользователя other: лимит создания стоянок считается
// по пользователю (10 за 10 минут), а у user часть лимита уже потрачена выше
test('TC-29 Стоянки: создание с координатами → в ответе числа (строки приводятся)', async () => {
  const created = await api('/api/parkings', {
    method: 'POST',
    token: tokens.other,
    body: parkingBody({ name: `Coords ${suffix}`, latitude: '53.9', longitude: 27.5667 }),
  });
  assert.equal(created.status, 201);
  assert.strictEqual(created.body.latitude, 53.9); // строка "53.9" → число
  assert.strictEqual(created.body.longitude, 27.5667);

  // из базы DECIMAL тоже читается числом
  const read = await api(`/api/parkings/${created.body.id}`);
  assert.strictEqual(read.body.latitude, 53.9);
  assert.strictEqual(read.body.longitude, 27.5667);

  // PUT с null/пустой строкой сбрасывает пару координат
  const reset = await api(`/api/parkings/${created.body.id}`, {
    method: 'PUT',
    token: tokens.other,
    body: parkingBody({ name: `Coords ${suffix}`, latitude: null, longitude: '' }),
  });
  assert.equal(reset.status, 200);
  assert.strictEqual(reset.body.latitude, null);
  assert.strictEqual(reset.body.longitude, null);
});

test('TC-30 Стоянки: только latitude без longitude → 400', async () => {
  const res = await api('/api/parkings', {
    method: 'POST',
    token: tokens.other,
    body: parkingBody({ latitude: 53.9 }),
  });
  assertBadRequest(res, 'парой');
});

test('TC-31 Стоянки: latitude = 91 → 400', async () => {
  const res = await api('/api/parkings', {
    method: 'POST',
    token: tokens.other,
    body: parkingBody({ latitude: 91, longitude: 10 }),
  });
  assertBadRequest(res, 'latitude');
});

test('TC-32 Карта: GET /api/parkings/map отдаёт только стоянки с координатами, фильтр country работает', async () => {
  const MAP_COUNTRY = `${COUNTRY}-map`;
  const withShower = await makeParking({
    name: `Map A ${suffix}`, country: MAP_COUNTRY, hasShower: true, latitude: 52.1, longitude: 11.6,
  });
  const noShower = await makeParking({
    name: `Map B ${suffix}`, country: MAP_COUNTRY, hasShower: false, latitude: -33.5, longitude: 151.25,
  });
  await makeParking({ name: `Map C ${suffix}`, country: MAP_COUNTRY }); // без координат

  const res = await api(`/api/parkings/map?country=${encodeURIComponent(MAP_COUNTRY)}`);
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body));
  assert.deepEqual(res.body.map((m) => m.id), [withShower.id, noShower.id]);
  // Только нужные поля, числа вместо строк; владелец и email не отдаются
  for (const m of res.body) {
    assert.deepEqual(Object.keys(m).sort(), [
      'city', 'country', 'id', 'latitude', 'longitude', 'name', 'pricePerNight',
    ]);
    assert.equal(typeof m.latitude, 'number');
    assert.equal(typeof m.longitude, 'number');
    assert.equal(typeof m.pricePerNight, 'number');
  }
  assert.equal(res.body[0].pricePerNight, 12.5);
  assert.ok(!JSON.stringify(res.body).includes(users.user.email));

  // Фильтр удобств работает так же, как в списке; false недопустимо
  const shower = await api(`/api/parkings/map?country=${encodeURIComponent(MAP_COUNTRY)}&hasShower=true`);
  assert.deepEqual(shower.body.map((m) => m.id), [withShower.id]);
  assert.equal((await api('/api/parkings/map?hasShower=false')).status, 400);

  // Страна, где координат нет ни у одной стоянки, — пустой массив; без фильтра — только с координатами
  const empty = await api(`/api/parkings/map?country=${encodeURIComponent(COUNTRY)}`);
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body, []);
  const all = await api('/api/parkings/map');
  assert.equal(all.status, 200);
  assert.ok(all.body.length <= 500);
  assert.ok(all.body.every((m) => m.latitude !== null && m.longitude !== null));
});

test('TC-33 Маршруты: GET /api/routes/:id отдаёт координаты стоянок в порядке parkingIds', async () => {
  const a = await makeParking({ name: `RouteGeoA ${suffix}`, latitude: 51.9028, longitude: 19.5958 });
  const b = await makeParking({ name: `RouteGeoB ${suffix}` }); // без координат
  // порядок parkingIds намеренно не совпадает с порядком id
  const created = await api('/api/routes', {
    method: 'POST',
    token: tokens.user,
    body: routeBody({ title: `Geo route ${suffix}`, parkingIds: [b.id, a.id] }),
  });
  assert.equal(created.status, 201);

  const res = await api(`/api/routes/${created.body.id}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.parkings, [
    { id: b.id, name: b.name, city: b.city, country: b.country, latitude: null, longitude: null },
    { id: a.id, name: a.name, city: a.city, country: a.country, latitude: 51.9028, longitude: 19.5958 },
  ]);
});
