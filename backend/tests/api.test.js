// Интеграционные тесты REST API (стоянки, маршруты, карта, авторизация, профиль). Создавать,
// менять и удалять стоянки и маршруты может только admin, поэтому CRUD-сценарии идут
// под admin, а обычные пользователи проверяются на 403. Сервер запускается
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
const bcrypt = require('bcrypt');
const mongoose = require('mongoose');

const { jwtSecret } = require('../config/env');
const connectDB = require('../db');
const { sequelize, User, Parking, Route, Post, ChatMessage } = require('../models');

const PORT = 3198;
const BASE = `http://localhost:${PORT}`;
const suffix = Math.random().toString(36).slice(2, 8);
// Уникальные страны: фильтры и пагинация видят только данные этого прогона
const COUNTRY = `Testland-${suffix}`;
const MISC_COUNTRY = `${COUNTRY}-misc`;
const NO_SUCH_ID = 2147483000; // заведомо несуществующий id стоянки

let server;
let serverLog = ''; // вывод сервера: в тестовом режиме письма с кодами печатаются в консоль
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
  // Для новых стоянок координаты обязательны (400 без них), поэтому в теле запроса они есть
  latitude: 53.9,
  longitude: 27.5667,
  ...overrides,
});

const routeBody = (overrides = {}) => ({
  title: `Test route ${suffix}`,
  description: 'Тестовый маршрут',
  fromCity: 'Минск',
  toCity: 'Берлин',
  countries: ['Беларусь', 'Польша', 'Германия'],
  distanceKm: 1060,
  // Начало и конец маршрута на карте обязательны для нового маршрута
  fromPoint: { lat: 53.9006, lng: 27.559 },
  toPoint: { lat: 52.52, lng: 13.405 },
  ...overrides,
});

// Заготовка стоянки напрямую в БД (в обход API и лимитов частоты). По умолчанию без координат:
// их задают только тесты, которым они нужны (карта, поиск рядом с маршрутом)
const makeParking = (overrides = {}) =>
  Parking.create({ ...parkingBody(), latitude: null, longitude: null, userId: users.user.id, ...overrides });

const ADMIN_ONLY = 'Это действие доступно только администратору';

// Дата рождения для человека, которому сейчас ровно `age` полных лет (день рождения был 10 дней назад)
function birthDateFor(age) {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear() - age, now.getUTCMonth(), now.getUTCDate() - 10));
  return d.toISOString().slice(0, 10);
}

// Аватар: data URL с настоящей сигнатурой PNG и заданным числом байт «содержимого»
const avatarOf = (bytes, mime = 'image/png') =>
  `data:${mime};base64,` +
  Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(bytes)]).toString('base64');

// Ждёт, пока сервер напечатает письмо с кодом для email (режим console), и возвращает код
async function waitForMailCode(email, timeoutMs = 3000) {
  const escaped = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`Кому: ${escaped}[\\s\\S]*?\\b(\\d{6})\\b`);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const match = re.exec(serverLog);
    if (match) return match[1];
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('Письмо с кодом не появилось в выводе сервера');
}

// Проверка ответа 400 с фрагментом текста ошибки
function assertBadRequest(res, fragment) {
  assert.equal(res.status, 400);
  assert.ok(res.body.error.includes(fragment), `Ожидали «${fragment}», получили «${res.body.error}»`);
}

before(async () => {
  await connectDB();
  for (const name of ['user', 'other', 'admin', 'admin2', 'victim', 'profile']) {
    users[name] = await User.create({
      email: `apitest_${name}_${suffix}@example.com`,
      username: `apitest_${name}_${suffix}`,
      password: 'not-a-real-hash',
      role: name.startsWith('admin') ? 'admin' : 'user',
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

  // NODE_ENV=test: сервер не шлёт настоящую почту, а печатает письма в консоль
  server = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, PORT: String(PORT), NODE_ENV: 'test' },
  });
  server.stdout.on('data', (chunk) => {
    serverLog += chunk;
  });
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
  await Post.deleteMany({ userId: { $in: ids } });
  await ChatMessage.deleteMany({ userId: { $in: ids } });
  await Parking.destroy({ where: { userId: ids } });
  await User.destroy({ where: { id: ids } });
  await mongoose.disconnect();
  await sequelize.close();
});

// ---------------------------------------------------------------- Стоянки

test('TC-01 Стоянки: admin выполняет полный цикл создание → чтение → обновление → удаление', async () => {
  const created = await api('/api/parkings', { method: 'POST', token: tokens.admin, body: parkingBody() });
  assert.equal(created.status, 201);
  const p = created.body;
  assert.equal(p.name, `Test parking ${suffix}`);
  assert.equal(p.pricePerNight, 12.5); // DECIMAL отдаётся числом, а не строкой
  assert.equal(p.userId, users.admin.id);
  assert.deepEqual(p.user, { id: users.admin.id, username: users.admin.username });
  assert.ok(!JSON.stringify(p).includes(users.admin.email), 'email не должен попадать в ответ');

  const read = await api(`/api/parkings/${p.id}`);
  assert.equal(read.status, 200);
  assert.equal(read.body.id, p.id);
  assert.equal(read.body.city, `City-${suffix}`);

  // PUT — полная замена: hasCafe не передан и сбрасывается в false
  const { hasCafe, ...rest } = parkingBody({ name: `Updated ${suffix}`, pricePerNight: 0, capacity: 10 });
  const updated = await api(`/api/parkings/${p.id}`, { method: 'PUT', token: tokens.admin, body: rest });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.name, `Updated ${suffix}`);
  assert.equal(updated.body.pricePerNight, 0);
  assert.equal(updated.body.capacity, 10);
  assert.equal(updated.body.hasCafe, false);
  assert.equal(updated.body.userId, users.admin.id);

  const removed = await api(`/api/parkings/${p.id}`, { method: 'DELETE', token: tokens.admin });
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

test('TC-03 Стоянки: обычный пользователь (даже владелец) PUT → 403, запись не изменилась', async () => {
  // fx.foreign создана пользователем user: владелец без роли admin изменять её тоже не может
  for (const token of [tokens.user, tokens.other]) {
    const res = await api(`/api/parkings/${fx.foreign.id}`, {
      method: 'PUT',
      token,
      body: parkingBody({ name: 'Взлом' }),
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.error, ADMIN_ONLY);
  }
  const check = await api(`/api/parkings/${fx.foreign.id}`);
  assert.equal(check.body.name, `Foreign ${suffix}`);
});

test('TC-04 Стоянки: обычный пользователь (даже владелец) DELETE → 403, запись осталась', async () => {
  for (const token of [tokens.user, tokens.other]) {
    const res = await api(`/api/parkings/${fx.foreign.id}`, { method: 'DELETE', token });
    assert.equal(res.status, 403);
    assert.equal(res.body.error, ADMIN_ONLY);
  }
  const check = await api(`/api/parkings/${fx.foreign.id}`);
  assert.equal(check.status, 200);
});

test('TC-05 Стоянки: admin удаляет стоянку, созданную другим пользователем → 200', async () => {
  const res = await api(`/api/parkings/${fx.adminTarget.id}`, { method: 'DELETE', token: tokens.admin });
  assert.equal(res.status, 200);
  assert.equal(res.body.parking.id, fx.adminTarget.id);
  const check = await api(`/api/parkings/${fx.adminTarget.id}`);
  assert.equal(check.status, 404);
});

test('TC-06 Стоянки: пустое имя → 400', async () => {
  const res = await api('/api/parkings', { method: 'POST', token: tokens.admin, body: parkingBody({ name: '   ' }) });
  assertBadRequest(res, 'name');
});

test('TC-07 Стоянки: имя из 101 символа → 400', async () => {
  const res = await api('/api/parkings', {
    method: 'POST',
    token: tokens.admin,
    body: parkingBody({ name: 'a'.repeat(101) }),
  });
  assertBadRequest(res, 'максимум 100');
});

test('TC-08 Стоянки: отрицательная цена → 400', async () => {
  const res = await api('/api/parkings', {
    method: 'POST',
    token: tokens.admin,
    body: parkingBody({ pricePerNight: -5 }),
  });
  assertBadRequest(res, 'Цена за ночь');
});

test('TC-09 Стоянки: capacity = 0 → 400', async () => {
  const res = await api('/api/parkings', { method: 'POST', token: tokens.admin, body: parkingBody({ capacity: 0 }) });
  assertBadRequest(res, 'Число мест');
});

test('TC-10 Стоянки: поле userId в теле игнорируется, владелец — из токена', async () => {
  const res = await api('/api/parkings', {
    method: 'POST',
    token: tokens.admin,
    body: parkingBody({ userId: users.other.id }),
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.userId, users.admin.id);
  assert.equal(res.body.user.id, users.admin.id);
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
  const del = await api('/api/parkings/abc', { method: 'DELETE', token: tokens.admin });
  assert.equal(del.status, 400);
  // обычного пользователя отсекает проверка роли — раньше проверки id
  const denied = await api('/api/parkings/abc', { method: 'DELETE', token: tokens.user });
  assert.equal(denied.status, 403);
});

// ---------------------------------------------------------------- Маршруты

test('TC-18 Маршруты: admin выполняет полный цикл создание → чтение → обновление → удаление', async () => {
  // author и userId в теле игнорируются
  const created = await api('/api/routes', {
    method: 'POST',
    token: tokens.admin,
    body: routeBody({ author: 'hacker', userId: users.other.id }),
  });
  assert.equal(created.status, 201);
  const r = created.body;
  assert.equal(r.author, users.admin.username);
  assert.equal(r.userId, users.admin.id);
  assert.equal(r.difficulty, 'Средний'); // значение по умолчанию
  assert.deepEqual(r.parkings, []);
  assert.deepEqual(r.user, { id: users.admin.id, username: users.admin.username });
  assert.ok(!JSON.stringify(r).includes(users.admin.email));

  const read = await api(`/api/routes/${r.id}`);
  assert.equal(read.status, 200);
  assert.equal(read.body.title, `Test route ${suffix}`);

  const updated = await api(`/api/routes/${r.id}`, {
    method: 'PUT',
    token: tokens.admin,
    body: routeBody({ title: `Updated route ${suffix}`, difficulty: 'Сложный', distanceKm: 1200 }),
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.title, `Updated route ${suffix}`);
  assert.equal(updated.body.difficulty, 'Сложный');
  assert.equal(updated.body.distanceKm, 1200);
  assert.equal(updated.body.author, users.admin.username); // author не меняется
  assert.equal(updated.body.userId, users.admin.id);

  const found = await api(`/api/routes?search=${encodeURIComponent(`updated route ${suffix}`)}`);
  assert.equal(found.status, 200);
  assert.equal(found.body.total, 1);

  const removed = await api(`/api/routes/${r.id}`, { method: 'DELETE', token: tokens.admin });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.message, 'Маршрут удалён');
  assert.equal(removed.body.route.id, r.id);

  const gone = await api(`/api/routes/${r.id}`);
  assert.equal(gone.status, 404);
});

test('TC-19 Маршруты: parkingIds с несуществующей стоянкой → 400', async () => {
  const res = await api('/api/routes', {
    method: 'POST',
    token: tokens.admin,
    body: routeBody({ parkingIds: [fx.rp1.id, NO_SUCH_ID] }),
  });
  assertBadRequest(res, `Стоянки с id ${NO_SUCH_ID} не найдены`);
});

test('TC-20 Маршруты: повторы в parkingIds → 400', async () => {
  const res = await api('/api/routes', {
    method: 'POST',
    token: tokens.admin,
    body: routeBody({ parkingIds: [fx.rp1.id, fx.rp1.id] }),
  });
  assertBadRequest(res, 'не должны повторяться');
});

test('TC-21 Маршруты: 11 стоянок в parkingIds → 400', async () => {
  const res = await api('/api/routes', {
    method: 'POST',
    token: tokens.admin,
    body: routeBody({ parkingIds: Array.from({ length: 11 }, (_, i) => i + 1) }),
  });
  assertBadRequest(res, 'максимум 10');
});

test('TC-22 Маршруты: GET /:id возвращает parkings с названиями', async () => {
  const created = await api('/api/routes', {
    method: 'POST',
    token: tokens.admin,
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
  const del = await api(`/api/parkings/${fx.rp2.id}`, { method: 'DELETE', token: tokens.admin });
  assert.equal(del.status, 200);

  const res = await api(`/api/routes/${fx.mainRouteId}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.parkingIds, [fx.rp1.id]);
  assert.equal(res.body.parkings.length, 1);
  assert.equal(res.body.parkings[0].id, fx.rp1.id);
});

test('TC-24 Маршруты: обычный пользователь (даже автор) PUT → 403, маршрут не изменился', async () => {
  const id = String(fx.foreignRoute._id);
  for (const token of [tokens.user, tokens.other]) {
    const res = await api(`/api/routes/${id}`, {
      method: 'PUT',
      token,
      body: routeBody({ title: 'Взлом' }),
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.error, ADMIN_ONLY);
  }
  const check = await api(`/api/routes/${id}`);
  assert.equal(check.body.title, `Foreign route ${suffix}`);
});

test('TC-25 Маршруты: невалидный ObjectId → 400', async () => {
  const get = await api('/api/routes/abc');
  assert.equal(get.status, 400);
  const put = await api('/api/routes/abc', { method: 'PUT', token: tokens.admin, body: routeBody() });
  assert.equal(put.status, 400);
  // обычного пользователя отсекает проверка роли — раньше проверки id
  const denied = await api('/api/routes/abc', { method: 'PUT', token: tokens.user, body: routeBody() });
  assert.equal(denied.status, 403);
});

test('TC-26 Пользователи: удаление админом удаляет его маршруты и стоянки, чистит ссылки в чужих маршрутах', async () => {
  // У удаляемого пользователя есть стоянка и маршрут с ней. Через API это теперь может
  // только admin, поэтому заготовки создаются напрямую в БД (как и в остальных заготовках).
  const park = await makeParking({ name: `Victim ${suffix}`, userId: users.victim.id });
  const own = await Route.create({
    ...routeBody({ title: `Victim route ${suffix}`, parkingIds: [park.id] }),
    author: users.victim.username,
    userId: users.victim.id,
  });
  // чужой маршрут ссылается на стоянку удаляемого пользователя и на стоянку другого
  const foreign = await Route.create({
    ...routeBody({ title: `Other route ${suffix}`, parkingIds: [park.id, fx.rp1.id] }),
    author: users.other.username,
    userId: users.other.id,
  });

  const del = await api(`/api/users/${users.victim.id}`, { method: 'DELETE', token: tokens.admin });
  assert.equal(del.status, 200);
  assert.equal(del.body.deletedRoutes, 1);
  assert.equal(del.body.routesWithParkingsRemoved, 1);

  assert.equal((await api(`/api/parkings/${park.id}`)).status, 404);
  assert.equal((await api(`/api/routes/${String(own._id)}`)).status, 404);
  const left = await api(`/api/routes/${String(foreign._id)}`);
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

// Для создания через API берём admin2: лимит создания стоянок считается по пользователю
// (10 за 10 минут), а у admin часть лимита уже потрачена выше
test('TC-29 Стоянки: создание с координатами → в ответе числа (строки приводятся)', async () => {
  const created = await api('/api/parkings', {
    method: 'POST',
    token: tokens.admin2,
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
    token: tokens.admin2,
    body: parkingBody({ name: `Coords ${suffix}`, latitude: null, longitude: '' }),
  });
  assert.equal(reset.status, 200);
  assert.strictEqual(reset.body.latitude, null);
  assert.strictEqual(reset.body.longitude, null);
});

test('TC-30 Стоянки: только latitude без longitude → 400', async () => {
  const res = await api('/api/parkings', {
    method: 'POST',
    token: tokens.admin2,
    body: parkingBody({ latitude: 53.9, longitude: null }),
  });
  assertBadRequest(res, 'парой');
});

test('TC-31 Стоянки: latitude = 91 → 400', async () => {
  const res = await api('/api/parkings', {
    method: 'POST',
    token: tokens.admin2,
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
    token: tokens.admin,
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

// ---------------------------------------------------------------- Права: только admin

test('TC-34 Стоянки: обычный пользователь POST → 403, стоянка не создана', async () => {
  const name = `NoCreate ${suffix}`;
  for (const token of [tokens.user, tokens.other]) {
    const res = await api('/api/parkings', { method: 'POST', token, body: parkingBody({ name }) });
    assert.equal(res.status, 403);
    assert.equal(res.body.error, ADMIN_ONLY);
  }
  const found = await api(`/api/parkings?search=${encodeURIComponent(name)}`);
  assert.equal(found.status, 200);
  assert.equal(found.body.total, 0);
});

test('TC-35 Маршруты: обычный пользователь POST и DELETE → 403, ничего не изменилось', async () => {
  const title = `NoCreate route ${suffix}`;
  const created = await api('/api/routes', { method: 'POST', token: tokens.user, body: routeBody({ title }) });
  assert.equal(created.status, 403);
  assert.equal(created.body.error, ADMIN_ONLY);
  const found = await api(`/api/routes?search=${encodeURIComponent(title)}`);
  assert.equal(found.body.total, 0);

  // fx.foreignRoute создан пользователем user: автору без роли admin удалять его тоже нельзя
  const id = String(fx.foreignRoute._id);
  const removed = await api(`/api/routes/${id}`, { method: 'DELETE', token: tokens.user });
  assert.equal(removed.status, 403);
  assert.equal(removed.body.error, ADMIN_ONLY);
  assert.equal((await api(`/api/routes/${id}`)).status, 200);
});

test('TC-36 Чтение стоянок и маршрутов открыто всем (без токена и с токеном обычного пользователя)', async () => {
  const id = String(fx.foreignRoute._id);
  for (const token of [undefined, tokens.user]) {
    assert.equal((await api('/api/parkings', { token })).status, 200);
    assert.equal((await api('/api/parkings/map', { token })).status, 200);
    assert.equal((await api(`/api/parkings/${fx.foreign.id}`, { token })).status, 200);
    assert.equal((await api('/api/routes', { token })).status, 200);
    assert.equal((await api(`/api/routes/${id}`, { token })).status, 200);
  }
});

// ---------------------------------------------------------------- Почта и 2FA

test('TC-37 Auth: код входа уходит письмом, повторный запрос раньше чем через 60 с → 429', async () => {
  const password = 'Passw0rd-test';
  users.auth = await User.create({
    email: `apitest_auth_${suffix}@example.com`,
    username: `apitest_auth_${suffix}`,
    password: await bcrypt.hash(password, 4),
  });
  const { email } = users.auth;

  // неверный пароль: 401, письма нет, интервал в 60 с не расходуется
  const wrong = await api('/api/auth/login', { method: 'POST', body: { email, password: 'wrong-password' } });
  assert.equal(wrong.status, 401);

  const first = await api('/api/auth/login', { method: 'POST', body: { email, password } });
  assert.equal(first.status, 200);
  // в тестовом режиме (NODE_ENV=test) провайдер всегда console — API сообщает об этом клиенту
  assert.equal(first.body.delivery, 'console');
  const code = await waitForMailCode(email); // в тестовом режиме письмо печатается в консоль сервера
  assert.ok(!JSON.stringify(first.body).includes(code), 'код не должен попадать в ответ API');

  // повторная отправка кода (и на тот же email, и с того же IP) — не чаще раза в 60 секунд
  const again = await api('/api/auth/login', { method: 'POST', body: { email, password } });
  assert.equal(again.status, 429);
  assert.ok(again.body.error.includes('60 секунд'));

  // код из письма подходит для входа
  const verified = await api('/api/auth/verify-2fa', { method: 'POST', body: { email, code } });
  assert.equal(verified.status, 200);
  assert.ok(verified.body.token);
  assert.equal(verified.body.user.id, users.auth.id);
});

// ---------------------------------------------------------------- Профиль пользователя

test('TC-38 Профиль: публичный GET без токена, email и birthDate не отдаются', async () => {
  await users.profile.update({
    status: 'В рейсе',
    birthDate: birthDateFor(30),
    drivingExperience: 8,
    avatar: avatarOf(100),
  });
  const res = await api(`/api/users/${users.profile.id}/profile`);
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.body).sort(), [
    'age', 'avatar', 'createdAt', 'drivingExperience', 'id', 'karma', 'lastMessage', 'role', 'status', 'username',
  ]);
  assert.equal(res.body.id, users.profile.id);
  assert.equal(res.body.username, users.profile.username);
  assert.equal(res.body.role, 'user');
  assert.equal(res.body.status, 'В рейсе');
  assert.equal(res.body.age, 30); // возраст вычисляется из birthDate
  assert.equal(res.body.drivingExperience, 8);
  assert.equal(res.body.karma, 0);
  assert.equal(res.body.lastMessage, null);
  assert.ok(res.body.avatar.startsWith('data:image/png;base64,'));
  const json = JSON.stringify(res.body);
  assert.ok(!json.includes(users.profile.email), 'email не должен попадать в публичный профиль');
  assert.ok(!json.includes('birthDate') && !json.includes(birthDateFor(30)));

  // у пользователя без заполненного профиля поля пустые, возраст null
  const empty = await api(`/api/users/${users.other.id}/profile`);
  assert.equal(empty.status, 200);
  assert.equal(empty.body.age, null);
  assert.equal(empty.body.avatar, null);
  assert.equal(empty.body.status, null);
  assert.equal(empty.body.drivingExperience, null);
});

test('TC-39 Профиль: GET /me/profile — без токена 401, со своим токеном + email и birthDate', async () => {
  assert.equal((await api('/api/users/me/profile')).status, 401);

  const res = await api('/api/users/me/profile', { token: tokens.profile });
  assert.equal(res.status, 200); // «me» не разбирается как id
  assert.equal(res.body.id, users.profile.id);
  assert.equal(res.body.email, users.profile.email);
  assert.equal(res.body.birthDate, birthDateFor(30));
  assert.equal(res.body.age, 30);
  assert.equal(res.body.username, users.profile.username);
});

test('TC-40 Профиль: PUT /me/profile — успех, частичное обновление, сброс пустым значением, ник не меняется', async () => {
  const updated = await api('/api/users/me/profile', {
    method: 'PUT',
    token: tokens.profile,
    body: {
      status: '  Еду в Берлин  ',
      drivingExperience: 12,
      birthDate: birthDateFor(40),
      username: 'hacker', // ник менять нельзя: поле игнорируется
    },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.status, 'Еду в Берлин');
  assert.equal(updated.body.drivingExperience, 12);
  assert.equal(updated.body.age, 40);
  assert.equal(updated.body.birthDate, birthDateFor(40));
  assert.equal(updated.body.username, users.profile.username);
  assert.equal((await User.findByPk(users.profile.id)).username, users.profile.username);

  // частичное обновление: переданное пустое поле сбрасывается, остальные не трогаются
  const partial = await api('/api/users/me/profile', { method: 'PUT', token: tokens.profile, body: { status: '' } });
  assert.equal(partial.status, 200);
  assert.equal(partial.body.status, null);
  assert.equal(partial.body.drivingExperience, 12);

  const reset = await api('/api/users/me/profile', {
    method: 'PUT',
    token: tokens.profile,
    body: { birthDate: null, drivingExperience: '', avatar: null },
  });
  assert.equal(reset.status, 200);
  assert.equal(reset.body.age, null);
  assert.equal(reset.body.birthDate, null);
  assert.equal(reset.body.drivingExperience, null);
  assert.equal(reset.body.avatar, null);

  // пустое тело и анонимный запрос
  assert.equal((await api('/api/users/me/profile', { method: 'PUT', token: tokens.profile, body: {} })).status, 400);
  assert.equal((await api('/api/users/me/profile', { method: 'PUT', body: { status: 'x' } })).status, 401);
});

test('TC-41 Профиль: возраст 17 и 91 → 400, ровно 18 → 200; стаж 61 и -1 → 400', async () => {
  const put = (body) => api('/api/users/me/profile', { method: 'PUT', token: tokens.profile, body });

  assertBadRequest(await put({ birthDate: birthDateFor(17) }), 'Возраст должен быть от 18 до 90 лет');
  assertBadRequest(await put({ birthDate: birthDateFor(91) }), 'Возраст должен быть от 18 до 90 лет');
  const ok = await put({ birthDate: birthDateFor(18) });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.age, 18);

  assertBadRequest(await put({ drivingExperience: 61 }), 'Водительский стаж');
  assertBadRequest(await put({ drivingExperience: -1 }), 'Водительский стаж');
});

test('TC-42 Профиль: avatar не из data URL изображения → 400', async () => {
  const put = (avatar) => api('/api/users/me/profile', { method: 'PUT', token: tokens.profile, body: { avatar } });

  assertBadRequest(await put('https://example.com/avatar.png'), 'avatar');
  assertBadRequest(await put('data:text/html;base64,PGI+aGk8L2I+'), 'avatar');
  // заявлен jpeg, а внутри не картинка
  const fake = 'data:image/jpeg;base64,' + Buffer.from('<html>это не картинка</html>').toString('base64');
  assertBadRequest(await put(fake), 'не похоже на изображение');
});

test('TC-43 Профиль: avatar больше 150 КБ → 400; 140 КБ проходит (лимит тела поднят только на этом роуте)', async () => {
  const put = (avatar) => api('/api/users/me/profile', { method: 'PUT', token: tokens.profile, body: { avatar } });

  // тело ~205 КБ больше глобального лимита 100 КБ, но меньше 300 КБ: ответ 400 от валидации, а не 413
  assertBadRequest(await put(avatarOf(151 * 1024)), 'слишком большое');
  const ok = await put(avatarOf(140 * 1024));
  assert.equal(ok.status, 200);
  assert.ok(ok.body.avatar.startsWith('data:image/png;base64,'));

  // на остальных роутах глобальный лимит 100 КБ действует по-прежнему
  const big = await api('/api/posts', {
    method: 'POST',
    token: tokens.profile,
    body: { title: 'Большой пост', content: 'a'.repeat(150 * 1024) },
  });
  assert.equal(big.status, 413);
});

test('TC-44 Профиль: karma — сумма лайков на комментариях пользователя', async () => {
  const [a, b, c] = [users.user.id, users.other.id, users.admin.id];
  const postA = await Post.create({
    title: `Karma A ${suffix}`,
    content: 'x',
    author: users.other.username,
    userId: users.other.id,
    comments: [
      { author: users.profile.username, userId: users.profile.id, text: 'c1', likes: 2, likedBy: [a, b] },
      { author: users.profile.username, userId: users.profile.id, text: 'c2', likes: 3, likedBy: [a, b, c] },
      // чужой комментарий в том же посте не учитывается
      { author: users.user.username, userId: users.user.id, text: 'c3', likes: 7, likedBy: [b] },
    ],
  });
  // пост самого пользователя: лайков на постах в проекте нет, сам пост в karma ничего не добавляет;
  // его комментарий с 1 лайком учитывается, чужой комментарий с 4 лайками — нет
  await Post.create({
    title: `Karma B ${suffix}`,
    content: 'x',
    author: users.profile.username,
    userId: users.profile.id,
    comments: [
      { author: users.profile.username, userId: users.profile.id, text: 'c4', likes: 1, likedBy: [a] },
      { author: users.other.username, userId: users.other.id, text: 'c5', likes: 4, likedBy: [a, b, c] },
    ],
  });

  const before = await api(`/api/users/${users.profile.id}/profile`);
  assert.equal(before.body.karma, 2 + 3 + 1);

  // новый лайк через API сразу увеличивает karma
  const like = await api(`/api/posts/${postA.id}/comments/${postA.comments[0].id}/like`, {
    method: 'PUT',
    token: tokens.admin,
  });
  assert.equal(like.status, 200);
  const after = await api(`/api/users/${users.profile.id}/profile`);
  assert.equal(after.body.karma, 7);
});

test('TC-45 Профиль: lastMessage — последнее сообщение из общего чата, личные не попадают', async () => {
  const minutesAgo = (n) => new Date(Date.now() - n * 60 * 1000);
  const base = { userId: users.profile.id, author: users.profile.username };
  await ChatMessage.create({ ...base, room: 'Общее', text: 'Первое в общем чате', createdAt: minutesAgo(10) });
  // личное сообщение — самое новое, но в публичный профиль попасть не должно
  await ChatMessage.create({
    ...base, recipientId: users.other.id, recipientName: users.other.username, text: 'Личный секрет', createdAt: minutesAgo(1),
  });

  const first = await api(`/api/users/${users.profile.id}/profile`);
  assert.deepEqual(Object.keys(first.body.lastMessage).sort(), ['createdAt', 'text']);
  assert.equal(first.body.lastMessage.text, 'Первое в общем чате');

  await ChatMessage.create({ ...base, room: 'Дороги', text: 'Второе, свежее', createdAt: minutesAgo(5) });
  const second = await api(`/api/users/${users.profile.id}/profile`);
  assert.equal(second.body.lastMessage.text, 'Второе, свежее');
  assert.ok(!JSON.stringify(second.body).includes('Личный секрет'));
});

test('TC-46 Профиль: чужой профиль изменить нельзя (403); id не найден → 404; id=abc → 400', async () => {
  for (const token of [tokens.profile, tokens.admin]) {
    const res = await api(`/api/users/${users.other.id}/profile`, {
      method: 'PUT',
      token,
      body: { status: 'Взлом' },
    });
    assert.equal(res.status, 403);
  }
  assert.equal((await User.findByPk(users.other.id)).status, null);
  assert.equal((await api(`/api/users/${users.other.id}/profile`, { method: 'PUT', body: { status: 'x' } })).status, 401);

  const missing = await api(`/api/users/${NO_SUCH_ID}/profile`);
  assert.equal(missing.status, 404);
  assert.equal((await api('/api/users/abc/profile')).status, 400);
});

// ---------------------------------------------------------------- Карта: маршруты и стоянки рядом

test('TC-47 Маршруты: POST /api/routes/nearby-parkings — радиус, порядок по positionKm, права и ошибки', async () => {
  // Ломаная вдоль экватора в Атлантике (там нет других стоянок): 1° долготы ≈ 111,2 км, 0.045° широты ≈ 5 км
  const path = [[0, -30], [0, -28]];
  const near1 = await makeParking({ name: `Near A ${suffix}`, latitude: 0.045, longitude: -29.0 }); // 5 км, позиция ≈ 111 км
  const near2 = await makeParking({ name: `Near B ${suffix}`, latitude: 0.045, longitude: -29.5 }); // 5 км, позиция ≈ 56 км
  const far = await makeParking({ name: `Far ${suffix}`, latitude: 0.36, longitude: -29.2 }); // 40 км от пути
  await makeParking({ name: `NoCoords ${suffix}` }); // без координат в выборку не попадает

  // Радиус по умолчанию 15 км: стоянка в 5 км входит, в 40 км — нет; порядок по positionKm,
  // а не по id (near1 создана раньше near2)
  const res = await api('/api/routes/nearby-parkings', { method: 'POST', token: tokens.admin, body: { path } });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.map((p) => p.id), [near2.id, near1.id]);
  for (const p of res.body) {
    assert.deepEqual(Object.keys(p).sort(), [
      'city', 'country', 'distanceToRouteKm', 'id', 'latitude', 'longitude', 'name', 'positionKm', 'pricePerNight',
    ]);
    assert.equal(typeof p.latitude, 'number');
    assert.equal(typeof p.pricePerNight, 'number');
    assert.ok(Math.abs(p.distanceToRouteKm - 5) < 0.1, `distanceToRouteKm = ${p.distanceToRouteKm}`);
  }
  assert.ok(Math.abs(res.body[0].positionKm - 55.6) < 0.5);
  assert.ok(Math.abs(res.body[1].positionKm - 111.2) < 0.5);
  assert.ok(!JSON.stringify(res.body).includes(users.user.email));

  // Радиус 50 км добавляет дальнюю стоянку; порядок по положению вдоль пути: B (56), далёкая (89), A (111)
  const wide = await api('/api/routes/nearby-parkings', { method: 'POST', token: tokens.admin, body: { path, radiusKm: 50 } });
  assert.deepEqual(wide.body.map((p) => p.id), [near2.id, far.id, near1.id]);
  assert.ok(Math.abs(wide.body[1].distanceToRouteKm - 40) < 0.2);
  // Радиус 3 км — никого
  const tight = await api('/api/routes/nearby-parkings', { method: 'POST', token: tokens.admin, body: { path, radiusKm: 3 } });
  assert.deepEqual(tight.body, []);

  // Права: обычный пользователь — 403, без токена — 401
  const denied = await api('/api/routes/nearby-parkings', { method: 'POST', token: tokens.user, body: { path } });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error, ADMIN_ONLY);
  assert.equal((await api('/api/routes/nearby-parkings', { method: 'POST', body: { path } })).status, 401);

  // Ошибки входных данных
  const post = (body) => api('/api/routes/nearby-parkings', { method: 'POST', token: tokens.admin, body });
  assertBadRequest(await post({ path: [] }), 'path');
  assertBadRequest(await post({}), 'path');
  assertBadRequest(await post({ path: [[91, 0]] }), 'path');
  assertBadRequest(await post({ path: [[0, 'x']] }), 'path');
  assertBadRequest(await post({ path, radiusKm: 51 }), 'radiusKm');
  assertBadRequest(await post({ path, radiusKm: 0 }), 'radiusKm');
  assertBadRequest(await post({ path, radiusKm: '10' }), 'radiusKm');
  const tooLong = Array.from({ length: 2001 }, (_, i) => [0, -30 + i * 0.0005]);
  assertBadRequest(await post({ path: tooLong }), 'слишком длинное');
});

test('TC-48 Стоянки: создание без координат → 400, с координатами → 201 и числа', async () => {
  const { latitude, longitude, ...withoutCoords } = parkingBody({ name: `NoCoordsApi ${suffix}` });
  const res = await api('/api/parkings', { method: 'POST', token: tokens.admin2, body: withoutCoords });
  assertBadRequest(res, 'координаты обязательны');
  // null и пустая строка — тоже «не заданы»
  const nulls = await api('/api/parkings', {
    method: 'POST',
    token: tokens.admin2,
    body: parkingBody({ name: `NoCoordsApi ${suffix}`, latitude: null, longitude: '' }),
  });
  assertBadRequest(nulls, 'координаты обязательны');
  const found = await api(`/api/parkings?search=${encodeURIComponent(`NoCoordsApi ${suffix}`)}`);
  assert.equal(found.body.total, 0);

  const ok = await api('/api/parkings', {
    method: 'POST',
    token: tokens.admin2,
    body: parkingBody({ name: `WithCoordsApi ${suffix}`, latitude: -33.5, longitude: 151.25, address: 'Сидней, Австралия' }),
  });
  assert.equal(ok.status, 201);
  assert.strictEqual(ok.body.latitude, -33.5);
  assert.strictEqual(ok.body.longitude, 151.25);
  assert.equal(ok.body.address, 'Сидней, Австралия'); // address клиент заполняет сам, сервер только сохраняет
});

test('TC-49 Маршруты: fromPoint, toPoint, path и durationHours сохраняются и отдаются; старый маршрут — null', async () => {
  const path = [[53.9006, 27.559], [52.0976, 23.7341], [52.2297, 21.0122], [52.52, 13.405]];
  const created = await api('/api/routes', {
    method: 'POST',
    token: tokens.admin2,
    body: routeBody({ title: `Path route ${suffix}`, path, durationHours: 18.5 }),
  });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body.fromPoint, { lat: 53.9006, lng: 27.559 });
  assert.deepEqual(created.body.toPoint, { lat: 52.52, lng: 13.405 });
  assert.deepEqual(created.body.path, path);
  assert.equal(created.body.durationHours, 18.5);

  const read = await api(`/api/routes/${created.body.id}`);
  assert.deepEqual(read.body.path, path);
  assert.equal(read.body.durationHours, 18.5);
  assert.deepEqual(read.body.fromPoint, { lat: 53.9006, lng: 27.559 });

  // PUT без полей карты их не стирает; null в path и durationHours сбрасывает
  const { fromPoint, toPoint, ...textOnly } = routeBody({ title: `Path route edited ${suffix}` });
  const edited = await api(`/api/routes/${created.body.id}`, { method: 'PUT', token: tokens.admin2, body: textOnly });
  assert.equal(edited.status, 200);
  assert.deepEqual(edited.body.path, path);
  assert.deepEqual(edited.body.toPoint, { lat: 52.52, lng: 13.405 });
  const cleared = await api(`/api/routes/${created.body.id}`, {
    method: 'PUT',
    token: tokens.admin2,
    body: { ...textOnly, path: null, durationHours: null },
  });
  assert.equal(cleared.body.path, null);
  assert.equal(cleared.body.durationHours, null);

  // Старый маршрут (создан до появления карты) продолжает работать: path = null
  const old = await Route.create({
    ...routeBody({ title: `Old route ${suffix}` }),
    fromPoint: undefined,
    toPoint: undefined,
    author: users.user.username,
    userId: users.user.id,
  });
  const oldRead = await api(`/api/routes/${String(old._id)}`);
  assert.equal(oldRead.status, 200);
  assert.equal(oldRead.body.path, null);
  assert.equal(oldRead.body.fromPoint, null);
  assert.equal(oldRead.body.toPoint, null);
  assert.equal(oldRead.body.durationHours, null);
});

test('TC-50 Маршруты: путь из 600 точек прореживается до 500 с сохранением концов; ошибки полей карты → 400', async () => {
  // Синусоида: точки не лежат на одной прямой, поэтому при малом допуске отбрасываются не все
  const path = Array.from({ length: 600 }, (_, i) => [
    Math.round((50 + 0.5 * Math.sin(i / 10)) * 1e6) / 1e6,
    Math.round((10 + i * 0.01) * 1e6) / 1e6,
  ]);
  const created = await api('/api/routes', {
    method: 'POST',
    token: tokens.admin2,
    body: routeBody({ title: `Long path ${suffix}`, path }),
  });
  assert.equal(created.status, 201);
  assert.ok(created.body.path.length <= 500 && created.body.path.length >= 2, `точек: ${created.body.path.length}`);
  assert.ok(created.body.path.length < 600);
  assert.deepEqual(created.body.path[0], path[0]);
  assert.deepEqual(created.body.path[created.body.path.length - 1], path[599]);

  // Лимит создания маршрутов — 10 за 10 минут на пользователя (считаются и ответы 400), поэтому
  // POST здесь один (нет fromPoint), а остальные ошибки полей карты проверяются через PUT:
  // там действуют те же проверки без этого лимита
  const { fromPoint, ...noFrom } = routeBody();
  const missing = await api('/api/routes', { method: 'POST', token: tokens.admin2, body: noFrom });
  assertBadRequest(missing, 'fromPoint');
  const put = (overrides) =>
    api(`/api/routes/${created.body.id}`, { method: 'PUT', token: tokens.admin2, body: routeBody({ ...overrides }) });
  assertBadRequest(await put({ toPoint: { lat: 91, lng: 0 } }), 'toPoint');
  assertBadRequest(await put({ fromPoint: { lat: 'abc', lng: 0 } }), 'fromPoint');
  assertBadRequest(await put({ path: [[50, 10]] }), 'path');
  assertBadRequest(await put({ path: [[50, 10], [50, 'x']] }), 'path');
  assertBadRequest(await put({ path: [[50, 10], [50, 181]] }), 'path');
  assertBadRequest(await put({ durationHours: -1 }), 'Время в пути');
  assertBadRequest(await put({ distanceKm: 20001 }), 'Расстояние');
  assertBadRequest(await put({ distanceKm: 0 }), 'Расстояние');
});
