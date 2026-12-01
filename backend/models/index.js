'use strict';

// Две базы данных:
//   PostgreSQL (Sequelize) — пользователи (User) и стоянки (Parking)
//   MongoDB (Mongoose)     — посты (Post) с вложенными комментариями и тегами,
//                            маршруты (Route) со ссылками на стоянки
//                            и история чата (ChatMessage)
const Sequelize = require('sequelize');

const env = process.env.NODE_ENV || 'development';
const config = require('../config/config.js')[env];

const sequelize = new Sequelize(config.database, config.username, config.password, {
  host: config.host,
  port: config.port,
  dialect: config.dialect,
  logging: false,
});

const User = require('./user')(sequelize, Sequelize.DataTypes);
const Parking = require('./parking')(sequelize, Sequelize.DataTypes);
const Post = require('./post');
const Route = require('./route');
const ChatMessage = require('./chatMessage');

// Связи: у пользователя много стоянок; при его удалении они удаляются каскадом (внешний ключ)
User.hasMany(Parking, { foreignKey: 'userId', onDelete: 'CASCADE' });
Parking.belongsTo(User, { foreignKey: 'userId', as: 'owner' });

module.exports = { sequelize, Sequelize, User, Parking, Post, Route, ChatMessage };
