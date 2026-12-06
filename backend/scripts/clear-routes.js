require('dotenv').config();
const mongoose = require('mongoose');
const connectDB = require('../db');
const Route = require('../models/route');

// Удаляет ВСЕ маршруты из MongoDB (в том числе демо-маршруты, которые создавали прежние
// версии seed:all и seed:routes). Стоянки, пользователи, посты и чат не затрагиваются.
//
//   npm run routes:clear               — только показывает, сколько маршрутов в базе
//   npm run routes:clear -- --yes      — удаляет их и печатает число удалённых
//
// В Docker: docker-compose exec backend npm run routes:clear -- --yes

async function main() {
  const confirmed = process.argv.includes('--yes');

  await connectDB();
  try {
    const total = await Route.countDocuments({});
    if (!confirmed) {
      console.log(`Маршрутов в базе: ${total}.`);
      if (total > 0) {
        console.log('Ничего не удалено. Чтобы удалить ВСЕ маршруты, запустите с флагом --yes:');
        console.log('  npm run routes:clear -- --yes');
      }
      return;
    }

    const result = await Route.deleteMany({});
    console.log(`Удалено маршрутов: ${result.deletedCount}.`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error('Не удалось выполнить routes:clear (запущена ли MongoDB, задан ли MONGO_URI?):', err.message);
  process.exitCode = 1;
});
