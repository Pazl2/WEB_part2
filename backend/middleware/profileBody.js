const express = require('express');
const { authenticateToken } = require('./authMiddleware');
const L = require('../config/limits');

// Разбор тела запроса PUT /api/users/me/profile. Аватар приходит data URL-ом (до 150 КБ
// картинки, в base64 это около 200 КБ), поэтому глобального лимита 100 КБ мало.
// Этот парсер подключается в server.js ДО общего express.json только для одного роута:
// он первым читает тело, а общий парсер видит, что оно уже прочитано, и пропускает его.
// Глобальный лимит остаётся прежним. Авторизация идёт первой, чтобы анонимы не могли
// отправлять на этот роут большие тела.
const profileBodyParser = [authenticateToken, express.json({ limit: L.PROFILE_BODY_LIMIT })];

module.exports = { profileBodyParser };
