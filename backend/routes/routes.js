const express = require('express');
const router = express.Router();
const routesController = require('../controllers/routesController');
const { authenticateToken, optionalAuth } = require('../middleware/authMiddleware');
const { requireAdmin } = require('../middleware/requireAdmin');
const { validateObjectId } = require('../middleware/validateObjectId');
const { createRouteLimiter } = require('../middleware/rateLimiters');

// Чтение открыто всем
router.get('/', optionalAuth, routesController.getAllRoutes);
// Стоянки рядом с ломаной маршрута; только admin. Объявлен до '/:id', чтобы путь
// nearby-parkings не принимался за id
router.post('/nearby-parkings', authenticateToken, requireAdmin, routesController.findNearbyParkings);
router.get('/:id', optionalAuth, validateObjectId('id'), routesController.getRouteById);
// Запись — только для администратора (сначала проверяется токен, затем роль);
// создание дополнительно ограничено по частоте
router.post('/', authenticateToken, requireAdmin, createRouteLimiter, routesController.createRoute);
router.put('/:id', authenticateToken, requireAdmin, validateObjectId('id'), routesController.updateRoute);
router.delete('/:id', authenticateToken, requireAdmin, validateObjectId('id'), routesController.deleteRoute);

module.exports = router;
