const { User, Post, Route, Parking, ChatMessage, sequelize } = require('../models');
const publisher = require('../realtime/publisher');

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

module.exports = { deleteUser };
