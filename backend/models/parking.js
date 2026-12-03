'use strict';
const { Model } = require('sequelize');
const L = require('../config/limits');

module.exports = (sequelize, DataTypes) => {
  class Parking extends Model {}

  Parking.init(
    {
      name: {
        type: DataTypes.STRING(L.PARKING_NAME_MAX),
        allowNull: false,
        validate: { notEmpty: { msg: 'Название стоянки обязательно' } },
      },
      country: {
        type: DataTypes.STRING(L.PARKING_COUNTRY_MAX),
        allowNull: false,
        validate: { notEmpty: { msg: 'Страна обязательна' } },
      },
      city: {
        type: DataTypes.STRING(L.PARKING_CITY_MAX),
        allowNull: false,
        validate: { notEmpty: { msg: 'Город обязателен' } },
      },
      address: {
        type: DataTypes.STRING(L.PARKING_ADDRESS_MAX),
        allowNull: true,
      },
      description: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      // Цена за ночь в евро (0 — бесплатно). PostgreSQL отдаёт DECIMAL строкой,
      // в число её переводит serializeParking
      pricePerNight: {
        type: DataTypes.DECIMAL(8, 2),
        allowNull: false,
        defaultValue: 0,
      },
      // Число мест для фур
      capacity: {
        type: DataTypes.INTEGER,
        allowNull: true,
      },
      hasShower: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      hasSecurity: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      hasCafe: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      // Координаты на карте (градусы). PostgreSQL отдаёт DECIMAL строкой, в число их переводит
      // serializeParking; задаются только парой (проверяет parkingInput), у новых стоянок обязательны
      // (старые записи без координат допустимы, поэтому в БД колонки nullable)
      // Диапазоны: широта −90..90, долгота −180..180 (основная проверка — в parkingInput)
      latitude: {
        type: DataTypes.DECIMAL(9, 6),
        allowNull: true,
        validate: {
          min: { args: [-L.PARKING_LAT_MAX], msg: `Широта: от -${L.PARKING_LAT_MAX} до ${L.PARKING_LAT_MAX}` },
          max: { args: [L.PARKING_LAT_MAX], msg: `Широта: от -${L.PARKING_LAT_MAX} до ${L.PARKING_LAT_MAX}` },
        },
      },
      longitude: {
        type: DataTypes.DECIMAL(9, 6),
        allowNull: true,
        validate: {
          min: { args: [-L.PARKING_LNG_MAX], msg: `Долгота: от -${L.PARKING_LNG_MAX} до ${L.PARKING_LNG_MAX}` },
          max: { args: [L.PARKING_LNG_MAX], msg: `Долгота: от -${L.PARKING_LNG_MAX} до ${L.PARKING_LNG_MAX}` },
        },
      },
      // Владелец берётся из токена, из тела запроса не принимается
      userId: {
        type: DataTypes.INTEGER,
        allowNull: false,
      },
    },
    {
      sequelize,
      modelName: 'Parking',
      tableName: 'Parkings',
    }
  );

  return Parking;
};
