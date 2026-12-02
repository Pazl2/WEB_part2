const { calcAge } = require('./profileInput');

// Ответ API по профилю. Публичный вариант — для любого посетителя: email и дата рождения
// в него не попадают никогда (вместо даты рождения отдаётся только вычисленный возраст).
// Личный вариант (includePrivate) — для самого пользователя: дополнительно email и birthDate.
function serializeProfile(user, { karma, lastMessage }, { includePrivate = false } = {}) {
  const u = typeof user.get === 'function' ? user.get({ plain: true }) : user;
  const profile = {
    id: u.id,
    username: u.username,
    role: u.role,
    avatar: u.avatar ?? null,
    status: u.status ?? null,
    age: calcAge(u.birthDate),
    drivingExperience: u.drivingExperience ?? null,
    karma,
    lastMessage: lastMessage ?? null,
    createdAt: u.createdAt,
  };
  if (includePrivate) {
    profile.email = u.email;
    profile.birthDate = u.birthDate ?? null;
  }
  return profile;
}

module.exports = { serializeProfile };
