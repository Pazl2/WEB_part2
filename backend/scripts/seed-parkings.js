require('dotenv').config();

// Заполнение таблицы Parkings демонстрационными стоянками.
// Владелец — первый пользователь из БД (приоритет у admin).
// Повторный запуск дубли не создаёт: стоянка ищется по паре name + city.
const { sequelize, User, Parking } = require('../models');

const PARKINGS = [
  {
    name: 'Truck Stop Стрыкув', country: 'Польша', city: 'Стрыкув',
    address: 'трасса A2, съезд 15', pricePerNight: 0, capacity: 120,
    hasShower: true, hasSecurity: false, hasCafe: true,
    description: 'Бесплатная стоянка у развязки А1/А2, большая площадка. Рядом АЗС и кафе с горячей едой.',
  },
  {
    name: 'Парковка Вроцлав-Юг', country: 'Польша', city: 'Вроцлав',
    address: 'ул. Логистична, 8', pricePerNight: 14.5, capacity: 60,
    hasShower: true, hasSecurity: true, hasCafe: false,
    description: 'Охраняемая площадка с видеонаблюдением и шлагбаумом. Душ и санузел в отдельном блоке.',
  },
  {
    name: 'Autohof Магдебург', country: 'Германия', city: 'Магдебург',
    address: 'Am Autohof 1', pricePerNight: 22, capacity: 200,
    hasShower: true, hasSecurity: true, hasCafe: true,
    description: 'Крупный Autohof на автобане А2: охрана, душевые, ресторан. Места лучше занимать до 18:00.',
  },
  {
    name: 'Rastplatz Хельмштедт', country: 'Германия', city: 'Хельмштедт',
    address: 'автобан A2, 12 км до Магдебурга', pricePerNight: 0, capacity: 35,
    hasShower: false, hasSecurity: false, hasCafe: false,
    description: 'Бесплатная придорожная стоянка, только туалет. Вечером обычно заполнена.',
  },
  {
    name: 'Каунас Трак-Центр', country: 'Литва', city: 'Каунас',
    address: 'ул. Кяуляс, 5', pricePerNight: 9, capacity: 80,
    hasShower: true, hasSecurity: true, hasCafe: true,
    description: 'Удобно ждать загрузку: рядом терминалы. Круглосуточная охрана, душ и кафе.',
  },
  {
    name: 'Брест — зона ожидания', country: 'Беларусь', city: 'Брест',
    address: 'трасса М1, 3 км до границы', pricePerNight: 6.5, capacity: 150,
    hasShower: true, hasSecurity: false, hasCafe: true,
    description: 'Стоянка для ожидания очереди на границе. Есть магазин, душ и кафе.',
  },
  {
    name: 'Парковка Пльзень-Запад', country: 'Чехия', city: 'Пльзень',
    address: 'трасса D5, выезд 78', pricePerNight: 18, capacity: 45,
    hasShower: true, hasSecurity: true, hasCafe: false,
    description: 'Огороженная площадка на пути из Германии в Прагу. Вход по карте, душ включён в цену.',
  },
  {
    name: 'Truckparking Венло', country: 'Нидерланды', city: 'Венло',
    address: 'Venlo Trade Port', pricePerNight: 25, capacity: 90,
    hasShower: true, hasSecurity: true, hasCafe: true,
    description: 'Платная охраняемая стоянка у границы с Германией. Бронь мест через администратора.',
  },
];

async function main() {
  // Приоритет у администратора, иначе — самый первый пользователь
  const owner =
    (await User.findOne({ where: { role: 'admin' }, order: [['id', 'ASC']] })) ||
    (await User.findOne({ order: [['id', 'ASC']] }));
  if (!owner) {
    console.error('В базе нет пользователей: сначала зарегистрируйте хотя бы одного');
    process.exitCode = 1;
    return;
  }

  let created = 0;
  for (const data of PARKINGS) {
    const exists = await Parking.findOne({ where: { name: data.name, city: data.city } });
    if (exists) continue;
    await Parking.create({ ...data, userId: owner.id });
    created += 1;
  }
  console.log(
    `Владелец: ${owner.username} (id=${owner.id}). Создано стоянок: ${created}, пропущено: ${PARKINGS.length - created}`
  );
}

main()
  .catch((err) => {
    console.error('Не удалось заполнить стоянки (применены ли миграции?):', err.message);
    process.exitCode = 1;
  })
  .finally(() => sequelize.close());
