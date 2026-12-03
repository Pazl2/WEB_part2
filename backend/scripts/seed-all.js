require('dotenv').config();

// Большой набор ДЕМОНСТРАЦИОННЫХ данных: администратор, 40 пользователей, 60 стоянок вдоль трасс
// Европы, 25 маршрутов, 150 постов, 400 комментариев с неравномерными лайками, 300 сообщений чата.
// ВНИМАНИЕ: названия стоянок, ники и все тексты выдуманы для показа проекта; реальны только
// города и их приблизительные координаты.
//
//   npm run seed:all               — создать данные (повторный запуск дублей не создаёт)
//   npm run seed:all -- --reset    — удалить ТОЛЬКО данные сида и создать заново
//
// Данные сида определяются по email пользователей вида *@seed.eurotruck.test и по принадлежности
// к ним контента (стоянки, маршруты, посты, комментарии и сообщения чата). Остальные данные
// не затрагиваются. Всё детерминировано: случайные числа даёт собственный генератор с
// фиксированным зерном, а не Math.random.
//
// Пароль всех сид-пользователей — переменная SEED_PASSWORD (по умолчанию «Seed12345!»).
// Вход в приложение для них работает как обычно, с кодом 2FA из письма (при MAIL_PROVIDER=console
// код печатается в консоль сервера); отдельных кодов в БД сид не хранит.

const D = require('./seed-all-data');
const geo = require('../utils/geo');

const SEED_EMAIL_DOMAIN = 'seed.eurotruck.test';
const DEFAULT_PASSWORD = 'Seed12345!';
const DAY_MS = 24 * 60 * 60 * 1000;
const PRNG_SEED = 20261202;

const COUNTS = { users: 40, posts: 150, comments: 400, chat: 300 };
const POSTS_BY_CATEGORY = { Общее: 35, Границы: 35, Стоянки: 40, Дороги: 40 };
const PATH_MAX_POINTS = 120; // точек в ломаной маршрута
const PATH_DETOUR = 1.15; // длина дороги относительно ломаной по городам
const PARKING_NEAR_PATH_KM = 15;
const PARKING_VERTEX_KM = 12; // стоянки не дальше стольких км от отрезка становятся вершинами ломаной
const ROUTE_PARKINGS_MAX = 10;

// --- Генератор псевдослучайных чисел (mulberry32): одно зерно — одна и та же последовательность ---
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeRandom(rng) {
  const int = (min, max) => min + Math.floor(rng() * (max - min + 1));
  const pick = (list) => list[Math.floor(rng() * list.length)];
  const chance = (p) => rng() < p;
  const shuffle = (list) => {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  // Выбор индекса по весам
  const weighted = (weights) => {
    const total = weights.reduce((s, w) => s + w, 0);
    let x = rng() * total;
    for (let i = 0; i < weights.length; i += 1) {
      x -= weights[i];
      if (x < 0) return i;
    }
    return weights.length - 1;
  };
  return { int, pick, chance, shuffle, weighted };
}

const round1 = (n) => Math.round(n * 10) / 10;
const round5 = (n) => Math.round(n * 1e5) / 1e5;

// Подстановка слотов {name} в шаблон
function fill(template, vars) {
  return template.replace(/\{(\w+)\}/g, (m, key) => (key in vars ? String(vars[key]) : m));
}

// Аватар — SVG-кружок с инициалами в data URL (в БД пишется напрямую, мимо проверок профиля)
function makeAvatar(initials, color) {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">' +
    `<circle cx="64" cy="64" r="64" fill="${color}"/>` +
    '<text x="64" y="64" text-anchor="middle" dominant-baseline="central" ' +
    'font-family="Arial, Helvetica, sans-serif" font-size="52" font-weight="700" fill="#ffffff">' +
    `${initials}</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

// Дата рождения человека, которому сейчас ровно age полных лет (день рождения был 0–300 дней назад)
function birthDateFor(age, daysSinceBirthday, now) {
  const d = new Date(now);
  const date = new Date(Date.UTC(d.getUTCFullYear() - age, d.getUTCMonth(), d.getUTCDate() - daysSinceBirthday));
  return date.toISOString().slice(0, 10);
}

// ------------------------------------------------------------------ Генерация данных (без БД)

function genUsers(R, now) {
  const users = [];
  const adminEmail = `admin@${SEED_EMAIL_DOMAIN}`;
  users.push({
    email: adminEmail,
    username: 'seed_admin',
    role: 'admin',
    avatar: makeAvatar('А', '#1f618d'),
    status: 'Администратор демо-данных',
    birthDate: birthDateFor(35, 100, now),
    drivingExperience: 12,
  });

  const combos = [];
  for (const name of D.FIRST_NAMES) for (const brand of D.TRUCK_BRANDS) combos.push([name, brand]);
  const chosen = R.shuffle(combos).slice(0, COUNTS.users);
  const cityNames = D.CITIES.map((c) => c.name);

  chosen.forEach(([name, brand], i) => {
    const age = R.int(22, 62);
    // Стаж не может быть больше, чем возраст минус 18 лет
    const exp = R.int(1, Math.min(35, age - 18));
    const a = R.pick(cityNames);
    let b = R.pick(cityNames);
    while (b === a) b = R.pick(cityNames);
    users.push({
      email: `driver${String(i + 1).padStart(2, '0')}@${SEED_EMAIL_DOMAIN}`,
      username: `${name}_${brand}`,
      role: 'user',
      avatar: makeAvatar(`${name[0]}${brand[0]}`, D.AVATAR_COLORS[i % D.AVATAR_COLORS.length]),
      status: fill(R.pick(D.STATUS_TEMPLATES), { a, b }),
      birthDate: birthDateFor(age, R.int(0, 300), now),
      drivingExperience: exp,
    });
  });
  return users;
}

function genParkings(R) {
  return D.CITIES.map((city) => {
    const [minPrice, maxPrice, freeChance] = D.PARKING_PRICE[city.country];
    const name = fill(R.pick(D.PARKING_NAME_PATTERNS[city.country]), { c: city.name });
    const free = R.chance(freeChance);
    const pricePerNight = free ? 0 : Math.round((minPrice + R.int(0, Math.round((maxPrice - minPrice) * 2)) / 2) * 2) / 2;
    const hasShower = R.chance(0.65);
    const hasSecurity = R.chance(0.55);
    const hasCafe = R.chance(0.5);
    // Стоянка у города: смещение от центра на несколько километров (демонстрационные координаты)
    const dLat = (R.chance(0.5) ? 1 : -1) * (0.012 + R.int(0, 40) / 1000);
    const dLng = (R.chance(0.5) ? 1 : -1) * (0.012 + R.int(0, 60) / 1000);
    const description = [
      R.pick(D.PARKING_DESCRIPTIONS),
      hasCafe ? R.pick(D.CAFE_PHRASES) : null,
      hasShower ? R.pick(D.SHOWER_PHRASES) : null,
      hasSecurity ? R.pick(D.SECURITY_PHRASES) : null,
      'Демонстрационные данные.',
    ]
      .filter(Boolean)
      .join(' ');
    return {
      name,
      country: city.country,
      city: city.name,
      address: `${city.name}, ${city.country}`,
      description,
      pricePerNight,
      capacity: R.int(3, 50) * 5,
      hasShower,
      hasSecurity,
      hasCafe,
      latitude: round5(city.lat + dLat),
      longitude: round5(city.lng + dLng),
    };
  });
}

// Ломаная маршрута: города по порядку, между ними — ближайшие стоянки (вершины),
// затем линейная интерполяция до PATH_MAX_POINTS точек (без внешних API)
function buildPath(waypoints, parkings) {
  const base = waypoints.map((c) => [c.lat, c.lng]);

  // Каждая стоянка привязывается к ближайшему отрезку, если лежит не дальше PARKING_VERTEX_KM
  const perSegment = base.slice(1).map(() => []);
  parkings.forEach((p) => {
    const point = [p.latitude, p.longitude];
    let best = null;
    for (let i = 1; i < base.length; i += 1) {
      const { distanceKm, t } = geo.projectOnSegment(point, base[i - 1], base[i]);
      if (!best || distanceKm < best.distanceKm) best = { segment: i - 1, distanceKm, t };
    }
    if (best && best.distanceKm <= PARKING_VERTEX_KM) perSegment[best.segment].push({ point, t: best.t });
  });

  const vertices = [base[0]];
  for (let i = 0; i < perSegment.length; i += 1) {
    perSegment[i].sort((x, y) => x.t - y.t).forEach((v) => vertices.push(v.point));
    vertices.push(base[i + 1]);
  }
  // Подряд идущие совпадающие вершины не нужны
  const verts = vertices.filter((v, i) => i === 0 || v[0] !== vertices[i - 1][0] || v[1] !== vertices[i - 1][1]);

  // Интерполяция: свободные точки делятся между отрезками пропорционально длине
  const extra = Math.max(0, PATH_MAX_POINTS - verts.length);
  const lengths = verts.slice(1).map((v, i) => geo.haversineKm(verts[i], v));
  const total = lengths.reduce((s, l) => s + l, 0) || 1;
  const path = [verts[0]];
  for (let i = 1; i < verts.length; i += 1) {
    const k = Math.min(Math.floor((extra * lengths[i - 1]) / total), Math.ceil(lengths[i - 1] / 3));
    for (let j = 1; j <= k; j += 1) {
      const f = j / (k + 1);
      path.push([
        round5(verts[i - 1][0] + (verts[i][0] - verts[i - 1][0]) * f),
        round5(verts[i - 1][1] + (verts[i][1] - verts[i - 1][1]) * f),
      ]);
    }
    path.push([round5(verts[i][0]), round5(verts[i][1])]);
  }
  path[0] = [round5(path[0][0]), round5(path[0][1])];
  return path;
}

function genRoutes(R, parkings, now) {
  const byName = new Map(D.CITIES.map((c) => [c.name, c]));
  return D.ROUTES.map((names, index) => {
    const waypoints = names.map((n) => {
      const city = byName.get(n);
      if (!city) throw new Error(`Маршрут ${index + 1}: города «${n}» нет в списке CITIES`);
      return city;
    });
    const path = buildPath(waypoints, parkings);
    if (path.length > PATH_MAX_POINTS) throw new Error(`Маршрут ${index + 1}: в ломаной ${path.length} точек`);

    const lengthKm = geo.polylineLengthKm(path);
    const distanceKm = Math.min(20000, Math.max(1, Math.round(lengthKm * PATH_DETOUR)));
    const countries = [...new Set(waypoints.map((c) => c.country))];

    // Стоянки не дальше 15 км от пути; если их больше 10 — равномерно по длине пути
    const near = parkings
      .map((p, parkingIndex) => ({ parkingIndex, ...geo.nearestOnPath(path, [p.latitude, p.longitude]) }))
      .filter((x) => x.distanceKm <= PARKING_NEAR_PATH_KM)
      .sort((x, y) => x.positionKm - y.positionKm);
    let chosen = near;
    if (near.length > ROUTE_PARKINGS_MAX) {
      const indexes = new Set();
      for (let i = 0; i < ROUTE_PARKINGS_MAX; i += 1) indexes.add(Math.round((i * (near.length - 1)) / (ROUTE_PARKINGS_MAX - 1)));
      chosen = [...indexes].map((i) => near[i]);
    }

    const difficulty =
      distanceKm > 1800 || countries.length >= 5 ? 'Сложный' : distanceKm > 800 || countries.length >= 3 ? 'Средний' : 'Лёгкий';
    const durationHours = round1(distanceKm / 58 + (countries.length - 1));
    const first = waypoints[0];
    const last = waypoints[waypoints.length - 1];
    const days = R.int(1, 90);
    const createdAt = new Date(now - days * DAY_MS - R.int(0, 86399) * 1000);
    return {
      title: `${first.name} — ${last.name}${D.ROUTE_TITLE_SUFFIX[index] || ''}`,
      description:
        `${R.pick(D.ROUTE_DESCRIPTIONS)} Протяжённость около ${distanceKm} км, в пути примерно ${Math.round(durationHours)} ч; ` +
        `по пути стоянок: ${chosen.length}. Демонстрационные данные.`,
      fromCity: first.name,
      toCity: last.name,
      countries,
      distanceKm,
      difficulty,
      durationHours,
      fromPoint: { lat: first.lat, lng: first.lng },
      toPoint: { lat: last.lat, lng: last.lng },
      path,
      parkingIndexes: chosen.map((x) => x.parkingIndex),
      createdAt,
    };
  });
}

// Слоты текстов: города, число, часы и т. д.
function randomVars(R) {
  const a = R.pick(D.CITIES);
  let b = R.pick(D.CITIES);
  while (b.name === a.name) b = R.pick(D.CITIES);
  const h = R.int(2, 9);
  return {
    a: a.name,
    b: b.name,
    c: b.country,
    cp: D.COUNTRY_FORMS[b.country].prep,
    ca: D.COUNTRY_FORMS[b.country].acc,
    ci: D.COUNTRY_FORMS[b.country].instr,
    n: R.int(8, 70) * 10,
    h,
    hh: h <= 4 ? 'часа' : 'часов',
    clock: R.int(17, 21),
    eur: R.int(5, 28),
    lit: R.int(28, 36),
    kmh: R.int(60, 90),
    brand: R.pick(D.TRUCK_BRANDS),
    road: R.pick(D.ROADS),
  };
}

// Посты вместе с комментариями и лайками. Индексы пользователей заменяются реальными id при записи в БД.
function genPosts(R, users, now) {
  const drivers = users.slice(1); // без администратора
  // Активность и популярность: у немногих пользователей высокие значения (степенное распределение),
  // поэтому карма у людей сильно различается
  const rankOrder = R.shuffle(drivers.map((_, i) => i));
  const popularity = new Array(drivers.length);
  rankOrder.forEach((userIndex, rank) => {
    popularity[userIndex] = 1 / (rank + 1) ** 0.9;
  });
  const activity = drivers.map(() => R.int(5, 100) / 100 + 0.05);

  const categories = [];
  for (const [category, count] of Object.entries(POSTS_BY_CATEGORY)) for (let i = 0; i < count; i += 1) categories.push(category);
  const shuffledCategories = R.shuffle(categories);

  const posts = shuffledCategories.map((category) => {
    const tpl = D.POST_TEMPLATES[category];
    const vars = randomVars(R);
    const author = R.weighted(activity);
    const partsCount = R.int(2, 4);
    const parts = R.shuffle(tpl.parts).slice(0, partsCount).map((t) => fill(t, vars));
    const content = `${parts.join(' ')}\n\n${fill(R.pick(tpl.closings), vars)}`;
    const tags = [...new Set([...R.pick(tpl.tags), ...(R.chance(0.3) ? [vars.c.toLowerCase()] : [])])];
    // Больше постов — недавних: показатель степени > 1 сдвигает значения к нулю дней назад
    const ageMs = Math.max(60 * 1000, 90 * DAY_MS * R.int(0, 1000) ** 1.3 / 1000 ** 1.3);
    const createdAt = new Date(now - ageMs);
    return {
      title: fill(R.pick(tpl.titles), vars),
      content,
      category,
      tags,
      authorIndex: author,
      createdAt,
      comments: [],
    };
  });

  // Комментарии: у постов их число неравномерно
  const postWeights = posts.map(() => R.int(1, 100) ** 2.5 / 100 ** 2.5 + 0.02);
  let likesTotal = 0;
  for (let i = 0; i < COUNTS.comments; i += 1) {
    let postIndex = R.weighted(postWeights);
    while (posts[postIndex].comments.length >= 40) postIndex = R.weighted(postWeights);
    const post = posts[postIndex];
    const authorIndex = R.chance(0.15) ? post.authorIndex : R.weighted(activity);
    const span = Math.max(60 * 1000, now - post.createdAt.getTime());
    const createdAt = new Date(post.createdAt.getTime() + 60 * 1000 + Math.floor(R.int(0, 1000) / 1000 * 0.9 * span));
    // Число лайков зависит от популярности автора комментария
    const maxLikes = 0.6 + popularity[authorIndex] * 24;
    const k = Math.min(drivers.length - 1, Math.floor((R.int(0, 1000) / 1000) ** 1.6 * maxLikes));
    const likers = R.shuffle(drivers.map((_, idx) => idx).filter((idx) => idx !== authorIndex)).slice(0, k);
    likesTotal += likers.length;
    post.comments.push({
      authorIndex,
      text: fill(R.pick(D.COMMENT_TEMPLATES), randomVars(R)),
      createdAt,
      likerIndexes: likers,
    });
  }
  posts.forEach((p) => p.comments.sort((x, y) => x.createdAt - y.createdAt));

  // Карма по пользователям (сумма лайков на их комментариях) — для сводки
  const karma = new Array(drivers.length).fill(0);
  posts.forEach((p) => p.comments.forEach((c) => (karma[c.authorIndex] += c.likerIndexes.length)));
  return { posts: posts.sort((x, y) => x.createdAt - y.createdAt), activity, karma, likesTotal };
}

function genChat(R, users, activity, now) {
  const rooms = Object.keys(D.CHAT_MESSAGES);
  const messages = [];
  for (let i = 0; i < COUNTS.chat; i += 1) {
    const room = R.pick(rooms);
    const ageMs = Math.max(30 * 1000, 90 * DAY_MS * R.int(0, 1000) ** 1.2 / 1000 ** 1.2);
    messages.push({
      room,
      authorIndex: R.weighted(activity),
      text: fill(R.pick(D.CHAT_MESSAGES[room]), randomVars(R)),
      createdAt: new Date(now - ageMs),
    });
  }
  return messages.sort((x, y) => x.createdAt - y.createdAt);
}

// Вся генерация целиком: одно зерно, фиксированный порядок вызовов — результат повторяем
function generate(now = Date.now()) {
  const R = makeRandom(mulberry32(PRNG_SEED));
  const users = genUsers(R, now);
  const parkings = genParkings(R);
  const routes = genRoutes(R, parkings, now);
  const { posts, activity, karma, likesTotal } = genPosts(R, users, now);
  const chat = genChat(R, users, activity, now);
  return { users, parkings, routes, posts, chat, karma, likesTotal };
}

// ------------------------------------------------------------------ Запись в БД

// Вставка документов MongoDB напрямую в коллекцию: так сохраняются заданные createdAt
// (у Mongoose timestamps перезаписывают даты). Документы сначала проходят проверку схемы.
async function insertRaw(Model, docs) {
  const prepared = docs.map((doc) => {
    const instance = new Model(doc);
    const err = instance.validateSync();
    if (err) throw err;
    const raw = instance.toObject({ versionKey: false });
    raw.__v = 0;
    return raw;
  });
  for (let i = 0; i < prepared.length; i += 200) {
    await Model.collection.insertMany(prepared.slice(i, i + 200));
  }
}

async function resetSeed({ sequelize, Op, User, Parking, Post, Route, ChatMessage }) {
  const seedUsers = await User.findAll({
    where: { email: { [Op.like]: `%@${SEED_EMAIL_DOMAIN}` } },
    attributes: ['id'],
  });
  const ids = seedUsers.map((u) => u.id);
  if (!ids.length) {
    console.log('Сброс: данных сида нет, удалять нечего');
    return;
  }
  const parkingRows = await Parking.findAll({ where: { userId: ids }, attributes: ['id'] });
  const parkingIds = parkingRows.map((p) => p.id);

  // Сначала MongoDB, потом PostgreSQL: если что-то упадёт, пользователи останутся,
  // и повторный запуск с --reset дочистит остальное (все шаги идемпотентны)
  const posts = await Post.deleteMany({ userId: { $in: ids } });
  await Post.updateMany({ 'comments.userId': { $in: ids } }, { $pull: { comments: { userId: { $in: ids } } } });
  const routes = await Route.deleteMany({ userId: { $in: ids } });
  const chat = await ChatMessage.deleteMany({ $or: [{ userId: { $in: ids } }, { recipientId: { $in: ids } }] });
  if (parkingIds.length) {
    // Внешнего ключа между базами нет: убираем id удалённых стоянок из чужих маршрутов
    await Route.updateMany({ parkingIds: { $in: parkingIds } }, { $pull: { parkingIds: { $in: parkingIds } } });
  }
  await Parking.destroy({ where: { userId: ids } });
  await User.destroy({ where: { id: ids } });
  console.log(
    `Сброс: удалено пользователей ${ids.length}, стоянок ${parkingIds.length}, маршрутов ${routes.deletedCount}, ` +
      `постов ${posts.deletedCount}, сообщений чата ${chat.deletedCount}`
  );
}

async function main() {
  const bcrypt = require('bcrypt');
  const mongoose = require('mongoose');
  const { Op } = require('sequelize');
  const connectDB = require('../db');
  const models = require('../models');
  const { validatePassword } = require('../utils/validation');
  const { sequelize, User, Parking, Post, Route, ChatMessage } = models;

  const reset = process.argv.includes('--reset');
  const password = process.env.SEED_PASSWORD || DEFAULT_PASSWORD;
  const problem = validatePassword(password);
  if (problem) throw new Error(`SEED_PASSWORD не подходит: ${problem}`);

  await connectDB();
  try {
    if (reset) await resetSeed({ sequelize, Op, User, Parking, Post, Route, ChatMessage });

    const data = generate();
    const summary = {};

    // --- Пользователи: ищем по email, недостающих создаём (один хеш пароля на всех) ---
    const hash = await bcrypt.hash(password, 10);
    const userIds = [];
    const userNames = [];
    let created = 0;
    for (const u of data.users) {
      const existing = await User.findOne({ where: { email: u.email } });
      if (existing) {
        userIds.push(existing.id);
        userNames.push(existing.username);
        continue;
      }
      // Ник уникален без учёта регистра: при совпадении с чужим добавляем число
      let username = u.username;
      for (let n = 2; ; n += 1) {
        const taken = await User.findOne({
          where: sequelize.where(sequelize.fn('lower', sequelize.col('username')), username.toLowerCase()),
        });
        if (!taken) break;
        username = `${u.username.slice(0, 20)}_${n}`;
      }
      const user = await User.create({ ...u, username, password: hash });
      userIds.push(user.id);
      userNames.push(user.username);
      created += 1;
    }
    summary['Пользователи (с админом)'] = { created, existing: data.users.length - created };
    const adminId = userIds[0];
    const driverIds = userIds.slice(1);

    // --- Стоянки: владелец — админ сида, ключ — название + город ---
    created = 0;
    const parkingIds = [];
    for (const p of data.parkings) {
      const existing = await Parking.findOne({ where: { userId: adminId, name: p.name, city: p.city } });
      if (existing) {
        parkingIds.push(existing.id);
        continue;
      }
      const row = await Parking.create({ ...p, userId: adminId });
      parkingIds.push(row.id);
      created += 1;
    }
    summary['Стоянки'] = { created, existing: data.parkings.length - created };

    // --- Маршруты: ключ — название маршрута у админа сида ---
    const newRoutes = [];
    for (const r of data.routes) {
      const existing = await Route.exists({ userId: adminId, title: r.title });
      if (existing) continue;
      const { parkingIndexes, ...fields } = r;
      newRoutes.push({
        ...fields,
        parkingIds: parkingIndexes.map((i) => parkingIds[i]),
        author: userNames[0],
        userId: adminId,
        updatedAt: r.createdAt,
      });
    }
    await insertRaw(Route, newRoutes);
    summary['Маршруты'] = { created: newRoutes.length, existing: data.routes.length - newRoutes.length };

    // --- Посты с комментариями и лайками: если сид-посты уже есть, повторно не создаются ---
    const postsExisting = await Post.countDocuments({ userId: { $in: userIds } });
    const commentsTotal = data.posts.reduce((s, p) => s + p.comments.length, 0);
    if (postsExisting === 0) {
      const docs = data.posts.map((p) => ({
        title: p.title,
        content: p.content,
        author: userNames[1 + p.authorIndex],
        userId: driverIds[p.authorIndex],
        category: p.category,
        tags: p.tags,
        createdAt: p.createdAt,
        updatedAt: p.createdAt,
        comments: p.comments.map((c) => ({
          author: userNames[1 + c.authorIndex],
          userId: driverIds[c.authorIndex],
          text: c.text,
          likes: c.likerIndexes.length,
          likedBy: c.likerIndexes.map((i) => driverIds[i]),
          createdAt: c.createdAt,
        })),
      }));
      await insertRaw(Post, docs);
      summary['Посты'] = { created: docs.length, existing: 0 };
      summary['Комментарии'] = { created: commentsTotal, existing: 0 };
      summary['Лайки на комментариях'] = { created: data.likesTotal, existing: 0 };
    } else {
      if (postsExisting !== data.posts.length) {
        console.warn(`Внимание: сид-постов в БД ${postsExisting} вместо ${data.posts.length}; для полного набора запустите с --reset`);
      }
      summary['Посты'] = { created: 0, existing: postsExisting };
      summary['Комментарии'] = { created: 0, existing: 'внутри постов' };
      summary['Лайки на комментариях'] = { created: 0, existing: 'внутри постов' };
    }

    // --- Сообщения общего чата (комнаты) ---
    const chatExisting = await ChatMessage.countDocuments({ userId: { $in: userIds }, recipientId: null });
    if (chatExisting === 0) {
      await insertRaw(
        ChatMessage,
        data.chat.map((m) => ({
          room: m.room,
          userId: driverIds[m.authorIndex],
          author: userNames[1 + m.authorIndex],
          text: m.text,
          createdAt: m.createdAt,
        }))
      );
      summary['Сообщения чата'] = { created: data.chat.length, existing: 0 };
    } else {
      if (chatExisting !== data.chat.length) {
        console.warn(`Внимание: сид-сообщений чата ${chatExisting} вместо ${data.chat.length}; для полного набора запустите с --reset`);
      }
      summary['Сообщения чата'] = { created: 0, existing: chatExisting };
    }

    // --- Сводка ---
    console.log('\nСводка seed:all (создано / уже было):');
    for (const [label, s] of Object.entries(summary)) console.log(`  ${label}: ${s.created} / ${s.existing}`);
    const sortedKarma = [...data.karma].sort((a, b) => b - a);
    console.log(
      `Карма пользователей (сумма лайков на комментариях): максимум ${sortedKarma[0]}, ` +
        `медиана ${sortedKarma[Math.floor(sortedKarma.length / 2)]}, минимум ${sortedKarma[sortedKarma.length - 1]}`
    );
    console.log(`Вход: admin@${SEED_EMAIL_DOMAIN} или driver01@${SEED_EMAIL_DOMAIN}, пароль — SEED_PASSWORD (по умолчанию ${DEFAULT_PASSWORD})`);
    console.log('ВАЖНО: названия стоянок, ники и тексты — ДЕМОНСТРАЦИОННЫЕ (выдуманы), реальны только города.');
  } finally {
    await mongoose.disconnect();
    await models.sequelize.close();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Не удалось выполнить seed:all (запущены ли базы и применены ли миграции?):', err.message);
    process.exitCode = 1;
  });
}

module.exports = { generate, mulberry32, makeRandom, SEED_EMAIL_DOMAIN };
