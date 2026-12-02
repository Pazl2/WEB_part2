const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { authenticateToken } = require('../middleware/authMiddleware');
const {
  registerLimiter,
  loginLimiter,
  verifyLimiter,
  codeSendIpLimiter,
  codeSendEmailLimiter,
} = require('../middleware/rateLimiters');

router.post('/register', registerLimiter, authController.register);
// Логин отправляет код письмом, поэтому повторный успешный вход ограничен: раз в 60 секунд
router.post('/login', loginLimiter, codeSendIpLimiter, codeSendEmailLimiter, authController.login);
router.post('/verify-2fa', verifyLimiter, authController.verifyTwoFactor);
router.get('/me', authenticateToken, authController.getMe);

module.exports = router;