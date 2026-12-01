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
