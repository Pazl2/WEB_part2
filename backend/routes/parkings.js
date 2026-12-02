const express = require('express');
const router = express.Router();
const parkingsController = require('../controllers/parkingsController');
const { authenticateToken } = require('../middleware/authMiddleware');
const { requireAdmin } = require('../middleware/requireAdmin');
const { validateIntegerId } = require('../middleware/validateIntegerId');
const { createParkingLimiter } = require('../middleware/rateLimiters');

// Чтение открыто всем
router.get('/', parkingsController.getAllParkings);
// Маркеры для карты; объявлен до '/:id', иначе слово map разбиралось бы как id
router.get('/map', parkingsController.getParkingsMap);
router.get('/:id', validateIntegerId('id'), parkingsController.getParkingById);
// Запись — только для администратора (сначала проверяется токен, затем роль);
// создание дополнительно ограничено по частоте
router.post('/', authenticateToken, requireAdmin, createParkingLimiter, parkingsController.createParking);
router.put('/:id', authenticateToken, requireAdmin, validateIntegerId('id'), parkingsController.updateParking);
router.delete('/:id', authenticateToken, requireAdmin, validateIntegerId('id'), parkingsController.deleteParking);

module.exports = router;
