// Общие константы и помощники модуля «Маршруты».
// Числа лимитов совпадают с backend/config/limits.js (ROUTE_*).

export const ROUTE_LIMITS = {
  TITLE_MAX: 150,
  DESCRIPTION_MAX: 5000,
  CITY_MAX: 80,
  COUNTRIES_MAX_COUNT: 10,
  COUNTRY_MAX: 60,
  DISTANCE_MIN: 1,
  DISTANCE_MAX: 20000,
  PARKINGS_MAX_COUNT: 10,
};

export const DIFFICULTIES = ['Лёгкий', 'Средний', 'Сложный'];
export const DEFAULT_DIFFICULTY = 'Средний';

// Бейдж сложности: цвет + число значков ▲, чтобы уровень читался и в чёрно-белом виде
export const DIFFICULTY_VIEW = {
  Лёгкий: { className: 'route-diff-easy', mark: '▲' },
  Средний: { className: 'route-diff-mid', mark: '▲▲' },
  Сложный: { className: 'route-diff-hard', mark: '▲▲▲' },
};

// Идентификатор маршрута (на случай, если сервер отдаёт _id вместо id)
export const getRouteId = (route) => (route.id != null ? route.id : route._id);

// Расстояние: «1 250 км»
export const formatDistance = (km) => `${Number(km).toLocaleString('ru-RU')} км`;

// Редактировать и удалять может автор маршрута или админ (сервер проверяет то же самое)
export const canModifyRoute = (user, route) =>
  Boolean(user) &&
  Boolean(route) &&
  (user.role === 'admin' || (route.userId != null && route.userId === user.id));
