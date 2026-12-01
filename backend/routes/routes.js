const express = require('express');
const router = express.Router();
const routesController = require('../controllers/routesController');
const { authenticateToken, optionalAuth } = require('../middleware/authMiddleware');
const { validateObjectId } = require('../middleware/validateObjectId');
const { createRouteLimiter } = require('../middleware/rateLimiters');

// Чтение открыто всем
router.get('/', optionalAuth, routesController.getAllRoutes);
router.get('/:id', optionalAuth, validateObjectId('id'), routesController.getRouteById);
// Запись — только для авторизованных; создание дополнительно ограничено по частоте
router.post('/', authenticateToken, createRouteLimiter, routesController.createRoute);
router.put('/:id', authenticateToken, validateObjectId('id'), routesController.updateRoute);
router.delete('/:id', authenticateToken, validateObjectId('id'), routesController.deleteRoute);

module.exports = router;
