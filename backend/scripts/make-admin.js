require('dotenv').config();
const { sequelize, User } = require('../models');

// Назначает пользователю роль администратора по email.
//
//   npm run make-admin -- email@example.com
//
// В Docker: docker-compose exec backend npm run make-admin -- email@example.com
// Роль хранится в столбце role таблицы Users со значением 'admin' (так её проверяет
// utils/permissions.isAdmin). Код выхода: 0 — роль назначена, 1 — ошибка (в том числе
// «пользователь не найден»).

const ADMIN_ROLE = 'admin';

async function main() {
  const rawEmail = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
  if (!rawEmail) {
    console.error('Укажите email пользователя: npm run make-admin -- email@example.com');
    process.exitCode = 1;
    return;
  }
  // В БД email хранится в нижнем регистре и без пробелов (сеттер в модели User)
  const email = rawEmail.trim().toLowerCase();

  await sequelize.authenticate();
  try {
    const user = await User.findOne({ where: { email } });
    if (!user) {
      console.error(`Пользователь с email ${email} не найден. Сначала зарегистрируйтесь в приложении.`);
      process.exitCode = 1;
      return;
    }

    if (user.role !== ADMIN_ROLE) {
      user.role = ADMIN_ROLE;
      await user.save();
    }
    console.log(`id: ${user.id}`);
    console.log(`email: ${user.email}`);
    console.log(`роль: ${user.role}`);
  } finally {
    await sequelize.close();
  }
}

main().catch((err) => {
  console.error('Не удалось выполнить make-admin (запущена ли PostgreSQL, применены ли миграции?):', err.message);
  process.exitCode = 1;
});
