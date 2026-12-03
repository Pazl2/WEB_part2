// Единое место для лимитов и допустимых значений. Клиент дублирует часть из них
// (maxLength в формах), но проверяет и принимает решение всегда сервер.

const CATEGORIES = ['Общее', 'Границы', 'Стоянки', 'Дороги'];

module.exports = {
  CATEGORIES,
  DEFAULT_CATEGORY: 'Общее',

  TITLE_MAX: 150,
  CONTENT_MAX: 10000,
  TAG_MAX_LENGTH: 30,
  TAGS_MAX_COUNT: 10,

  COMMENT_MAX: 500,
  // Комментарии лежат внутри документа поста, а документ в MongoDB не больше 16 МБ,
  // поэтому их число ограничено
  COMMENTS_MAX_PER_POST: 500,

  SEARCH_MAX: 100,
  PAGE_SIZE_DEFAULT: 10,
  PAGE_SIZE_MAX: 50,
  PAGE_MAX: 100000,

  USERNAME_MIN: 3,
  USERNAME_MAX: 24,

  // --- Чат и уведомления в реальном времени (WebSocket, Socket.IO) ---
  // Комнаты чата совпадают с категориями постов
  CHAT_ROOMS: CATEGORIES,
  CHAT_MESSAGE_MAX: 500,
  // Сколько последних сообщений сервер отдаёт при входе в комнату / открытии диалога
  CHAT_HISTORY_LIMIT: 50,
  // Не более 10 сообщений за 10 секунд на пользователя (на все его вкладки вместе)
  CHAT_RATE: { windowMs: 10 * 1000, max: 10 },
  // События «печатает» — отдельный, более мягкий лимит (клиент шлёт их не чаще раза в 2 с)
  TYPING_RATE: { windowMs: 10 * 1000, max: 20 },
  // Максимальный размер одного пакета Socket.IO. Больший пакет сервер не принимает
  // и закрывает соединение (500 символов кириллицы — это около 1 КБ).
  SOCKET_MAX_PAYLOAD_BYTES: 8 * 1024,
  // Не более стольких одновременных соединений (вкладок) от одного пользователя
  SOCKET_MAX_PER_USER: 5,

  // --- Стоянки (Parking) ---
  PARKING_NAME_MAX: 100,
  PARKING_COUNTRY_MAX: 60,
  PARKING_CITY_MAX: 80,
  PARKING_ADDRESS_MAX: 200,
  PARKING_DESCRIPTION_MAX: 2000,
  // Цена за ночь в евро (0 — бесплатно)
  PARKING_PRICE_MAX: 1000,
  // Число мест для фур
  PARKING_CAPACITY_MIN: 1,
  PARKING_CAPACITY_MAX: 1000,
  PARKING_SORTS: ['new', 'old', 'price_asc', 'price_desc'],
  // Координаты стоянки (градусы) и максимум маркеров в ответе GET /api/parkings/map
  PARKING_LAT_MAX: 90,
  PARKING_LNG_MAX: 180,
  PARKING_MAP_LIMIT: 500,

  // --- Маршруты (Route) ---
  ROUTE_DIFFICULTIES: ['Лёгкий', 'Средний', 'Сложный'],
  ROUTE_DEFAULT_DIFFICULTY: 'Средний',
  ROUTE_TITLE_MAX: 150,
  ROUTE_DESCRIPTION_MAX: 5000,
  ROUTE_CITY_MAX: 80,
  // Страны маршрута: от 1 до 10, каждая не длиннее 60 символов
  ROUTE_COUNTRIES_MAX_COUNT: 10,
  ROUTE_COUNTRY_MAX: 60,
  ROUTE_DISTANCE_MIN: 1,
  ROUTE_DISTANCE_MAX: 20000,
  // Не более 10 стоянок на один маршрут
  ROUTE_PARKINGS_MAX_COUNT: 10,
  ROUTE_SORTS: ['new', 'old', 'short', 'long'],
  // Ломаная реального маршрута: в БД не больше 500 точек (если пришло больше, сервер сам
  // прореживает её алгоритмом Рамера — Дугласа — Пекера); защитный предел на входе — 10000
  ROUTE_PATH_MAX_POINTS: 500,
  ROUTE_PATH_INPUT_MAX_POINTS: 10000,
  // Время в пути, часов (необязательное поле)
  ROUTE_DURATION_MAX: 1000,

  // --- Стоянки рядом с маршрутом (POST /api/routes/nearby-parkings) ---
  NEARBY_RADIUS_DEFAULT_KM: 15,
  NEARBY_RADIUS_MAX_KM: 50,
  NEARBY_PATH_MAX_POINTS: 2000,
  NEARBY_RESULT_LIMIT: 50,
  // Сколько стоянок максимум читается из БД по рамке вокруг ломаной (защита памяти)
  NEARBY_FETCH_LIMIT: 5000,

  // --- Профиль пользователя ---
  // Аватар — data URL изображения; ограничение относится к самой картинке (после base64)
  PROFILE_AVATAR_MAX_BYTES: 150 * 1024,
  PROFILE_AVATAR_MIME: ['image/jpeg', 'image/png', 'image/webp'],
  // Тело PUT /api/users/me/profile: 150 КБ картинки в base64 — около 200 КБ. Лимит
  // поднимается только на этом роуте, глобальный (100 КБ) остаётся прежним
  PROFILE_BODY_LIMIT: '300kb',
  PROFILE_STATUS_MAX: 100,
  // Допустимый возраст по дате рождения (полных лет)
  PROFILE_AGE_MIN: 18,
  PROFILE_AGE_MAX: 90,
  // Водительский стаж, лет
  PROFILE_EXPERIENCE_MIN: 0,
  PROFILE_EXPERIENCE_MAX: 60,
};
