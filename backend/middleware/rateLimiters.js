const { rateLimit } = require('express-rate-limit');

// Ограничение частоты запросов по IP. Счётчики хранятся в памяти процесса
// и сбрасываются при перезапуске сервера; для одного сервера этого достаточно.
// За reverse proxy включите TRUST_PROXY (см. server.js), иначе все запросы
// будут выглядеть как приходящие с одного IP, адреса прокси.
function createLimiter({ windowMs, limit, message }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true, // RateLimit-* и Retry-After в ответе
    legacyHeaders: false,
    message: { error: message },
  });
}

const MINUTE = 60 * 1000;

const registerLimiter = createLimiter({
  windowMs: 60 * MINUTE,
  limit: 10,
  message: 'Слишком много регистраций с этого адреса. Попробуйте позже',
});

const loginLimiter = createLimiter({
  windowMs: 15 * MINUTE,
  limit: 10,
  message: 'Слишком много попыток входа. Попробуйте через 15 минут',
});

const verifyLimiter = createLimiter({
  windowMs: 15 * MINUTE,
  limit: 10,
  message: 'Слишком много попыток ввода кода. Попробуйте через 15 минут',
});

// Повторная отправка кода входа (письма с 2FA) — не чаще раза в 60 секунд, отдельно по IP
// и отдельно по email. Считаются только успешные запросы (skipFailedRequests): неверный
// пароль или ошибка отправки письма не «съедают» интервал, а письмо уходит только после
// успешной проверки пароля. Ставятся после loginLimiter.
const CODE_RESEND_MESSAGE = 'Код уже отправлен. Повторно запросить его можно через 60 секунд';

const codeSendIpLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 1,
  skipFailedRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: CODE_RESEND_MESSAGE },
});

const codeSendEmailLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 1,
  skipFailedRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  // Ключ — email в том же виде, что и в authController (нижний регистр, без пробелов).
  // Запросы без email — это 400, они не считаются (skipFailedRequests)
  keyGenerator: (req) => {
    const email = req.body && typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    return `code-email:${email}`;
  },
  message: { error: CODE_RESEND_MESSAGE },
});

// Лимиты на создание контента считаются по пользователю, а не по IP: ставить их нужно
// после authenticateToken. Так один пользователь не может завалить ленту спамом,
// а люди за общим NAT не мешают друг другу.
function perUser(options) {
  return rateLimit({
    ...options,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => `user:${req.user.id}`,
    message: { error: options.message },
  });
}

const createPostLimiter = perUser({
  windowMs: 10 * MINUTE,
  limit: 10,
  message: 'Слишком много постов за короткое время. Попробуйте через несколько минут',
});

// Стоянки создаются редко: 10 штук за 10 минут на пользователя, как и посты
const createParkingLimiter = perUser({
  windowMs: 10 * MINUTE,
  limit: 10,
  message: 'Слишком много стоянок за короткое время. Попробуйте через несколько минут',
});

// Маршруты создаются редко: 10 штук за 10 минут на пользователя, как и посты
const createRouteLimiter = perUser({
  windowMs: 10 * MINUTE,
  limit: 10,
  message: 'Слишком много маршрутов за короткое время. Попробуйте через несколько минут',
});

// Профиль меняют редко; аватар — большое тело запроса, поэтому лимит на пользователя
const updateProfileLimiter = perUser({
  windowMs: 10 * MINUTE,
  limit: 20,
  message: 'Слишком много изменений профиля за короткое время. Попробуйте через несколько минут',
});

const createCommentLimiter = perUser({
  windowMs: 10 * MINUTE,
  limit: 30,
  message: 'Слишком много комментариев за короткое время. Попробуйте через несколько минут',
});

module.exports = {
  registerLimiter,
  loginLimiter,
  verifyLimiter,
  codeSendIpLimiter,
  codeSendEmailLimiter,
  updateProfileLimiter,
  createPostLimiter,
  createParkingLimiter,
  createRouteLimiter,
  createCommentLimiter,
};
