const { isAdmin } = require('../utils/permissions');

// Пропускает только администратора. Ставится ПОСЛЕ authenticateToken: роль берётся
// из req.user (её authMiddleware читает из PostgreSQL, а не из токена), поэтому смена
// роли действует сразу. Проверка роли — та же, что и во всём проекте (utils/permissions).
function requireAdmin(req, res, next) {
  if (!isAdmin(req.user)) {
    return res.status(403).json({ error: 'Это действие доступно только администратору' });
  }
  next();
}

module.exports = { requireAdmin };
