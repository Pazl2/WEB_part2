require('dotenv').config();
const mongoose = require('mongoose');
const connectDB = require('../db');
const { sequelize, User, Parking } = require('../models');
const Route = require('../models/route');

// Заполнение коллекции маршрутов демонстрационными данными.
// Владелец — первый пользователь из БД (приоритет у admin). Стоянки берутся из PostgreSQL
// по именам из seed-parkings.js (сначала выполните npm run seed:parkings).
// Повторный запуск дубли не создаёт: маршрут ищется по title.
const DEMO_ROUTES = [
  {
    title: 'Минск — Берлин',
    description: 'Основной маршрут на Германию через Брест и Польшу по трассе А2. Главное узкое место — граница в Бресте, лучше выезжать с запасом по времени.',
    fromCity: 'Минск', toCity: 'Берлин',
    countries: ['Беларусь', 'Польша', 'Германия'],
    distanceKm: 1060, difficulty: 'Средний',
    parkings: ['Брест — зона ожидания', 'Truck Stop Стрыкув'],
  },
  {
    title: 'Минск — Варшава — Гданьск',
    description: 'Рейс в порт Гданьска через Варшаву. Дороги хорошие, на подъезде к Варшаве возможны утренние пробки.',
    fromCity: 'Минск', toCity: 'Гданьск',
    countries: ['Беларусь', 'Польша'],
    distanceKm: 900, difficulty: 'Лёгкий',
    parkings: ['Брест — зона ожидания'],
  },
  {
    title: 'Вильнюс — Рига — Таллин',
    description: 'Маршрут по Via Baltica через три страны Балтии. Много платных участков и ограничения скорости, зимой скользко.',
    fromCity: 'Вильнюс', toCity: 'Таллин',
    countries: ['Литва', 'Латвия', 'Эстония'],
    distanceKm: 600, difficulty: 'Средний',
    parkings: ['Каунас Трак-Центр'],
  },
  {
    title: 'Минск — Прага',
    description: 'Длинный рейс через Польшу в Чехию с ночёвкой во Вроцлаве. Следите за временем вождения и отдыха, на чешских дорогах платный проезд.',
    fromCity: 'Минск', toCity: 'Прага',
    countries: ['Беларусь', 'Польша', 'Чехия'],
    distanceKm: 1500, difficulty: 'Сложный',
    parkings: ['Брест — зона ожидания', 'Truck Stop Стрыкув', 'Парковка Вроцлав-Юг'],
  },
  {
    title: 'Берлин — Роттердам',
    description: 'Быстрый рейс по немецким автобанам в порт Роттердама. Платных участков для фур почти нет, но много ремонтов дорог.',
    fromCity: 'Берлин', toCity: 'Роттердам',
    countries: ['Германия', 'Нидерланды'],
    distanceKm: 650, difficulty: 'Лёгкий',
    parkings: ['Autohof Магдебург', 'Rastplatz Хельмштедт'],
  },
];

async function seed() {
  await connectDB();

  // Приоритет у администратора, иначе — самый первый пользователь
  const owner =
    (await User.findOne({ where: { role: 'admin' }, order: [['id', 'ASC']] })) ||
    (await User.findOne({ order: [['id', 'ASC']] }));
  if (!owner) {
    console.error('В базе нет пользователей: сначала зарегистрируйте хотя бы одного');
    process.exitCode = 1;
    return;
  }

  // Все нужные стоянки — одним запросом: имя → id
  const names = [...new Set(DEMO_ROUTES.flatMap((r) => r.parkings))];
  const found = await Parking.findAll({ where: { name: names }, attributes: ['id', 'name'] });
  const idByName = new Map(found.map((p) => [p.name, p.id]));
  if (idByName.size < names.length) {
    console.warn('Часть стоянок не найдена (выполните npm run seed:parkings): такие ссылки будут пропущены');
  }

  let created = 0;
  for (const { parkings, ...data } of DEMO_ROUTES) {
    if (await Route.exists({ title: data.title })) continue;
    await Route.create({
      ...data,
      parkingIds: parkings.map((n) => idByName.get(n)).filter((id) => id !== undefined),
      author: owner.username,
      userId: owner.id,
    });
    created += 1;
  }
  console.log(
    `Владелец: ${owner.username} (id=${owner.id}). Создано маршрутов: ${created}, пропущено: ${DEMO_ROUTES.length - created}`
  );
}

seed()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
    await sequelize.close();
  });
