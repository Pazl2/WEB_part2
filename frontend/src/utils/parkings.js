// Общие константы и помощники модуля «Стоянки».
// Числа лимитов совпадают с backend/config/limits.js (PARKING_*).

export const PARKING_LIMITS = {
  NAME_MAX: 100,
  COUNTRY_MAX: 60,
  CITY_MAX: 80,
  ADDRESS_MAX: 200,
  DESCRIPTION_MAX: 2000,
  PRICE_MAX: 1000,
  CAPACITY_MIN: 1,
  CAPACITY_MAX: 1000,
};

// Удобства: ключ поля в API и подпись
export const AMENITIES = [
  { key: 'hasShower', label: 'Душ' },
  { key: 'hasSecurity', label: 'Охрана' },
  { key: 'hasCafe', label: 'Кафе' },
];

// Цена: «Бесплатно» при 0, иначе «N € / ночь»
export const formatPrice = (price) =>
  Number(price) === 0 ? 'Бесплатно' : `${Number(price).toLocaleString('ru-RU')} € / ночь`;

// Редактировать и удалять может владелец стоянки или админ (сервер проверяет то же самое)
export const canModifyParking = (user, parking) =>
  Boolean(user) &&
  Boolean(parking) &&
  (user.role === 'admin' || (parking.userId != null && parking.userId === user.id));

// Запрос отменён через AbortController — это не ошибка
export const isCanceled = (err) =>
  Boolean(err) && (err.code === 'ERR_CANCELED' || err.name === 'CanceledError' || err.name === 'AbortError');
