const mongoose = require('mongoose');
const toJSONOptions = require('./toJSONOptions');
const L = require('../config/limits');

const routeSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Название маршрута обязательно'],
      trim: true,
      maxlength: L.ROUTE_TITLE_MAX,
    },
    description: {
      type: String,
      required: [true, 'Описание маршрута обязательно'],
      trim: true,
      maxlength: L.ROUTE_DESCRIPTION_MAX,
    },
    fromCity: {
      type: String,
      required: [true, 'Город отправления обязателен'],
      trim: true,
      maxlength: L.ROUTE_CITY_MAX,
    },
    toCity: {
      type: String,
      required: [true, 'Город назначения обязателен'],
      trim: true,
      maxlength: L.ROUTE_CITY_MAX,
    },
    // Страны, через которые проходит маршрут (массив строк)
    countries: {
      type: [String],
      default: [],
      validate: {
        validator: (list) =>
          list.length >= 1 &&
          list.length <= L.ROUTE_COUNTRIES_MAX_COUNT &&
          list.every((c) => c.length <= L.ROUTE_COUNTRY_MAX),
        message: `Укажите от 1 до ${L.ROUTE_COUNTRIES_MAX_COUNT} стран, каждая не длиннее ${L.ROUTE_COUNTRY_MAX} символов`,
      },
    },
    distanceKm: {
      type: Number,
      required: [true, 'Расстояние обязательно'],
      min: [L.ROUTE_DISTANCE_MIN, `Расстояние: от ${L.ROUTE_DISTANCE_MIN} до ${L.ROUTE_DISTANCE_MAX} км`],
      max: [L.ROUTE_DISTANCE_MAX, `Расстояние: от ${L.ROUTE_DISTANCE_MIN} до ${L.ROUTE_DISTANCE_MAX} км`],
    },
    difficulty: {
      type: String,
      default: L.ROUTE_DEFAULT_DIFFICULTY,
      enum: { values: L.ROUTE_DIFFICULTIES, message: 'Недопустимая сложность: {VALUE}' },
    },
    // Стоянки лежат в PostgreSQL (Parkings.id), поэтому ссылка на них — обычные числа.
    // Внешнего ключа между базами нет, связь поддерживается в коде
    // (см. parkingsController, usersController и serializeRoute).
    parkingIds: {
      type: [Number],
      default: [],
      validate: {
        validator: (list) =>
          list.length <= L.ROUTE_PARKINGS_MAX_COUNT &&
          list.every((id) => Number.isInteger(id) && id > 0) &&
          new Set(list).size === list.length,
        message: `Не более ${L.ROUTE_PARKINGS_MAX_COUNT} стоянок, без повторов`,
      },
    },
    // Имя автора и владелец выставляет сервер (из учётной записи), клиент их не передаёт
    author: { type: String, required: true, trim: true },
    userId: { type: Number },
  },
  { timestamps: true, toJSON: toJSONOptions }
);

// Индексы: сортировка по дате, фильтр по стране, маршруты пользователя
routeSchema.index({ createdAt: -1 });
routeSchema.index({ countries: 1 });
routeSchema.index({ userId: 1 });

module.exports = mongoose.model('Route', routeSchema);
