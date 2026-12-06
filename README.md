# Платформа для обмена опытом между дальнобойщиками

Лабораторная работа №8. Контейнеризация приложения с Docker. Ветка репозитория: `28`.

## Структура репозитория

```
backend/             Node.js + Express + Socket.IO (PostgreSQL — пользователи, MongoDB — посты и чат)
frontend/            React + Vite (euroTruck); в образе раздаётся через Nginx
docker-compose.yml   backend, frontend, PostgreSQL, MongoDB (+ одноразовый сервис migrate)
.env.example         шаблон переменных окружения для docker-compose
```

Описание самого приложения (API, модель данных, запуск без Docker) — в [backend/README.md](backend/README.md).

## Запуск в Docker

Нужны Docker и Docker Compose v2.

```bash
cp .env.example .env     # впишите JWT_SECRET и пароли БД (см. комментарии в файле); почта — раздел «Настройка почты»
docker-compose up --build
```

Что произойдёт при запуске:

1. Поднимутся PostgreSQL (`postgres:15-alpine`) и MongoDB (`mongo:7`), дождёмся их healthcheck.
2. Сервис `migrate` применит миграции Sequelize (таблица `Users`, в том числе профиль пользователя) и завершится.
3. Запустится backend, его healthcheck опрашивает `/health` (проверяет обе БД).
4. После этого стартует frontend (Nginx).

Проверка:

- `http://localhost` — frontend (Nginx);
- `http://localhost:5000/health` — backend, ответ `{"status":"ok",...}`; API также доступно через Nginx по `http://localhost/api`;
- `docker ps` — все контейнеры в состоянии `Up`, у backend и баз `healthy`;
- (необязательно) большой набор демо-данных (основной способ): `docker-compose exec backend npm run seed:all` (пересоздать: `… npm run seed:all -- --reset`); все названия стоянок и тексты в нём демонстрационные. Старые демо-посты: `docker-compose exec backend npm run seed`.
- маршруты сид не создаёт — их добавляют вручную через приложение. Удалить ранее созданные демо-маршруты (удаляются **все** маршруты): `docker-compose exec backend npm run routes:clear -- --yes` (без `--yes` команда только покажет их число; без Docker: `npm run routes:clear -- --yes` в папке `backend`).
- выдать пользователю права администратора: `docker-compose exec backend npm run make-admin -- email@example.com` (без Docker: `npm run make-admin -- email@example.com` в папке `backend`). Роль читается из БД при каждом запросе; клиент подтягивает её при загрузке страницы, поэтому после смены роли обновите страницу, а если кнопки администратора не появились — выйдите и войдите заново.

Остановка: `docker-compose down` (данные БД сохраняются в томах `pgdata` и `mongodata`); `docker-compose down -v` удалит и тома.

## Дополнительные требования (реализовано)

- **Переменные окружения** — секреты и строки подключения берутся из `.env` (в git не попадает, шаблон — `.env.example`).
- **Healthcheck для backend** — эндпоинт `/health`, проверка в `docker-compose.yml`.
- **Healthcheck для БД** — `pg_isready` и `mongosh ping`; `depends_on` с `condition: service_healthy`.
- **Изоляция сетей** — сеть `internal` (`internal: true`) для БД, `external` для frontend; backend в обеих. Порты БД на хост не публикуются.
- **Reverse-proxy (Nginx)** — раздаёт frontend и проксирует `/api` и `/socket.io` (WebSocket) на backend (`frontend/nginx.conf`).

## Настройка почты

Код подтверждения при входе (2FA) отправляется письмом на email пользователя. Способ отправки выбирает переменная `MAIL_PROVIDER` (в `.env` рядом с `docker-compose.yml`, шаблон — `.env.example`):

| `MAIL_PROVIDER` | Что делает |
|---|---|
| `console` | **По умолчанию.** Письмо не отправляется, а печатается в консоль сервера (`docker-compose logs backend`). Так контейнер стартует без настройки почты. При `NODE_ENV=test` включается всегда |
| `smtp` | **Основной режим.** Отправка через SMTP (Gmail, Mail.ru), библиотека `nodemailer` |
| `brevo` | Запасной режим: HTTPS-запрос к API Brevo (`POST https://api.brevo.com/v3/smtp/email`) для хостингов, где закрыты SMTP-порты |

Общие переменные: `MAIL_FROM` (адрес отправителя), `MAIL_FROM_NAME` (имя отправителя, по умолчанию `EuroTruck`). Таймаут отправки — 10 секунд. Повторно запросить код можно не чаще раза в 60 секунд (отдельно по email и по IP).

### Gmail (пароль приложения)

1. Включите двухэтапную аутентификацию в аккаунте Google (без неё пароли приложений недоступны).
2. Откройте <https://myaccount.google.com/apppasswords>, создайте пароль приложения (например, «EuroTruck») и скопируйте 16 символов. Пробелы можно оставить или убрать.
3. Впишите в `.env`:

```env
MAIL_PROVIDER=smtp
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=you@gmail.com
SMTP_PASS=пароль_приложения
MAIL_FROM=you@gmail.com
MAIL_FROM_NAME=EuroTruck
```

Обычный пароль от аккаунта Google не подойдёт: Google его отклонит.

### Mail.ru (пароль для внешнего приложения)

1. В почте Mail.ru: «Настройки» → «Все настройки» → «Безопасность» → «Пароли для внешних приложений» (или <https://account.mail.ru/user/2-step-auth/passwords/>) → «Добавить», тип доступа «Почтовая программа». Скопируйте созданный пароль.
2. Впишите в `.env`:

```env
MAIL_PROVIDER=smtp
SMTP_HOST=smtp.mail.ru
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=you@mail.ru
SMTP_PASS=пароль_для_внешнего_приложения
MAIL_FROM=you@mail.ru
MAIL_FROM_NAME=EuroTruck
```

Для обоих сервисов `MAIL_FROM` должен совпадать с `SMTP_USER`, иначе почтовый сервер отклонит письмо или подменит отправителя. Порт `587` тоже работает: поставьте `SMTP_PORT=587` и `SMTP_SECURE=false` (шифрование включится через STARTTLS).

### Бесплатный Render и SMTP

Бесплатные сервисы Render блокируют исходящие SMTP-порты 25, 465 и 587, поэтому `MAIL_PROVIDER=smtp` там не заработает: письма не уйдут, а пользователь получит ответ `502`. Используйте запасной режим Brevo, он работает по HTTPS (порт 443):

1. Зарегистрируйтесь на <https://www.brevo.com> (бесплатный тариф), в разделе «Senders & IP» подтвердите адрес отправителя.
2. В «SMTP & API» → «API Keys» создайте ключ.
3. Задайте переменные окружения сервиса на Render:

```env
MAIL_PROVIDER=brevo
BREVO_API_KEY=xkeysib-...
MAIL_FROM=подтверждённый_адрес_отправителя
MAIL_FROM_NAME=EuroTruck
```

Если почта не настроена или провайдер недоступен, `POST /api/auth/login` отвечает `503` (почта не настроена) или `502` (не удалось отправить письмо), а выданный код аннулируется. Пароль приложения и ключ Brevo в логи не попадают; в `.env` их держите вне git (файл уже в `.gitignore`).

## Доступ к образам из Республики Беларусь

Docker Hub может быть недоступен. Чтобы собрать проект, добавьте зеркала в `/etc/docker/daemon.json` (Docker Desktop: Settings → Docker Engine) и перезапустите Docker:

```json
{
  "registry-mirrors": ["https://mirror.gcr.io", "https://dockerhub.timeweb.cloud"]
}
```

Использованные образы: `node:22-alpine`, `nginx:alpine`, `postgres:15-alpine`, `mongo:7`. При необходимости их можно скачать из альтернативных реестров (`quay.io`, `registry.gitlab.com`).

## Ветка 28

```bash
git checkout -b 28
git add -A
git commit -m "lab8: Docker, docker-compose"
git push -u origin 28
```
