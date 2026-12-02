const { User, Post, Route, Parking, ChatMessage, sequelize } = require('../models');
const publisher = require('../realtime/publisher');
const { parseProfileInput } = require('../utils/profileInput');
const { serializeProfile } = require('../utils/serializeProfile');
const { getKarma, getLastRoomMessage } = require('../utils/profileStats');

// DELETE /api/users/:id (только admin) — каскадное удаление между двумя базами.
// Внешнего ключа между PostgreSQL и MongoDB нет, поэтому каскад делаем в коде:
// удаляем пользователя в транзакции PostgreSQL, затем в MongoDB:
//   1) его посты (вместе с вложенными комментариями);
//   2) его комментарии в чужих постах;
//   3) его лайки под чужими комментариями (с коррекцией счётчика likes);
//   4) его сообщения в чате и личные сообщения, адресованные ему;
//   5) его маршруты;
//   6) ссылки на его стоянки в чужих маршрутах. Сами стоянки удаляет внешний ключ
//      PostgreSQL (ON DELETE CASCADE), поэтому их id собираются ДО удаления пользователя.
// После этого закрываются его соединения WebSocket, а остальным клиентам уходит
// сигнал перечитать ленту.
// Если любой из шагов упадёт, транзакция PostgreSQL откатится и пользователь останется
// на месте. Операции в MongoDB при этом не откатываются, но все они идемпотентны:
// повторный DELETE доделает остальное.
async function deleteUser(req, res, next) {
  try {
    const id = Number(req.params.id);

    const user = await User.findByPk(id);
    if (!user) {
      return res.status(404).json({ error: `Пользователь с id=${id} не найден` });
    }

    let deletedPosts = 0;
    let postsWithCommentsRemoved = 0;
    let postsWithLikesRemoved = 0;
    let deletedChatMessages = 0;
    let deletedRoutes = 0;
    let routesWithParkingsRemoved = 0;
    await sequelize.transaction(async (transaction) => {
      // id стоянок пользователя — до destroy: после него строки в Parkings уже удалены каскадом
      const parkings = await Parking.findAll({ where: { userId: id }, attributes: ['id'], raw: true, transaction });
      const parkingIds = parkings.map((p) => p.id);

      await user.destroy({ transaction });

      const posts = await Post.deleteMany({ userId: id });
      deletedPosts = posts.deletedCount;

      const comments = await Post.updateMany(
        { 'comments.userId': id },
        { $pull: { comments: { userId: id } } }
      );
      postsWithCommentsRemoved = comments.modifiedCount;

      // arrayFilters: затрагиваем только те комментарии, где этот пользователь лайкнул
      const likes = await Post.updateMany(
        { 'comments.likedBy': id },
        { $pull: { 'comments.$[c].likedBy': id }, $inc: { 'comments.$[c].likes': -1 } },
        { arrayFilters: [{ 'c.likedBy': id }] }
      );
      postsWithLikesRemoved = likes.modifiedCount;

      const chat = await ChatMessage.deleteMany({ $or: [{ userId: id }, { recipientId: id }] });
      deletedChatMessages = chat.deletedCount;

      const routes = await Route.deleteMany({ userId: id });
      deletedRoutes = routes.deletedCount;

      // Убираем ссылки на удалённые стоянки из оставшихся маршрутов
      if (parkingIds.length) {
        const refs = await Route.updateMany(
          { parkingIds: { $in: parkingIds } },
          { $pull: { parkingIds: { $in: parkingIds } } }
        );
        routesWithParkingsRemoved = refs.modifiedCount;
      }
    });

    // Транзакция успешна: пользователя больше нет, закрываем его вкладки
    // и просим остальных клиентов обновить ленту (посты и комментарии пропали)
    publisher.disconnectUser(id);
    publisher.contentRefresh();

    res.status(200).json({
      message: 'Пользователь, его посты, комментарии, лайки, сообщения чата, маршруты и стоянки удалены',
      user,
      deletedPosts,
      postsWithCommentsRemoved,
      postsWithLikesRemoved,
      deletedChatMessages,
      deletedRoutes,
      routesWithParkingsRemoved,
    });
  } catch (err) {
    next(err);
  }
}

// Поля, нужные для профиля (пароль и данные 2FA не читаются вообще)
const PROFILE_ATTRIBUTES = [
  'id', 'email', 'username', 'role', 'avatar', 'status', 'birthDate', 'drivingExperience', 'createdAt',
];

// Профиль с вычисляемыми полями: karma считается агрегацией в MongoDB, lastMessage — последнее
// сообщение пользователя в общем чате. includePrivate добавляет email и birthDate.
async function buildProfile(user, includePrivate) {
  const [karma, lastMessage] = await Promise.all([getKarma(user.id), getLastRoomMessage(user.id)]);
  return serializeProfile(user, { karma, lastMessage }, { includePrivate });
}

// GET /api/users/:id/profile — публичный профиль (без email и даты рождения)
async function getPublicProfile(req, res, next) {
  try {
    const id = Number(req.params.id);
    const user = await User.findByPk(id, { attributes: PROFILE_ATTRIBUTES });
    if (!user) {
      return res.status(404).json({ error: `Пользователь с id=${id} не найден` });
    }
    res.status(200).json(await buildProfile(user, false));
  } catch (err) {
    next(err);
  }
}

// GET /api/users/me/profile — свой профиль: то же + email и birthDate
async function getMyProfile(req, res, next) {
  try {
    const user = await User.findByPk(req.user.id, { attributes: PROFILE_ATTRIBUTES });
    if (!user) {
      return res.status(404).json({ error: 'Пользователь не найден' });
    }
    res.status(200).json(await buildProfile(user, true));
  } catch (err) {
    next(err);
  }
}

// PUT /api/users/me/profile — меняет avatar, status, birthDate, drivingExperience.
// Меняются только переданные поля; пустое значение (null или '') сбрасывает поле.
// Ник (username) не меняется, из тела он не читается.
async function updateMyProfile(req, res, next) {
  try {
    const input = parseProfileInput(req.body);
    if (input.error) {
      return res.status(400).json({ error: input.error });
    }

    const user = await User.findByPk(req.user.id, { attributes: PROFILE_ATTRIBUTES });
    if (!user) {
      return res.status(404).json({ error: 'Пользователь не найден' });
    }
    await user.update(input.value);

    res.status(200).json(await buildProfile(user, true));
  } catch (err) {
    next(err);
  }
}

// PUT /api/users/:id/profile — всегда 403: профиль меняется только через /me/profile,
// чужой профиль не может изменить никто, в том числе администратор
function rejectProfileUpdate(req, res) {
  res.status(403).json({
    error: 'Профиль изменяется только через PUT /api/users/me/profile, чужой профиль изменить нельзя',
  });
}

module.exports = { deleteUser, getPublicProfile, getMyProfile, updateMyProfile, rejectProfileUpdate };
