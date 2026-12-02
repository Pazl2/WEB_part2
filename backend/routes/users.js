const express = require('express');
const router = express.Router();
const usersController = require('../controllers/usersController');
const { authenticateToken } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/requireRole');
const { validateIntegerId } = require('../middleware/validateIntegerId');
const { updateProfileLimiter } = require('../middleware/rateLimiters');

// Профиль. Маршруты /me/... объявлены раньше /:id/..., иначе «me» разбирался бы как id.
// Тело PUT /me/profile читает отдельный парсер с повышенным лимитом (см. server.js).
router.get('/me/profile', authenticateToken, usersController.getMyProfile);
router.put('/me/profile', authenticateToken, updateProfileLimiter, usersController.updateMyProfile);
// Публичный профиль: без авторизации, email и дата рождения не отдаются
router.get('/:id/profile', validateIntegerId('id'), usersController.getPublicProfile);
// Чужой профиль изменить нельзя
router.put('/:id/profile', authenticateToken, validateIntegerId('id'), usersController.rejectProfileUpdate);

// id пользователя — целое число (PostgreSQL), а не ObjectId
router.delete(
  '/:id',
  authenticateToken,
  requireRole('admin'),
  validateIntegerId('id'),
  usersController.deleteUser
);

module.exports = router;
