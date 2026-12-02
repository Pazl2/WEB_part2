const { Post, ChatMessage } = require('../models');

// Карма — не хранимое поле, а сумма лайков, которые поставили пользователю.
// Лайки в проекте есть только у комментариев (Post.comments[].likes, счётчик равен
// длине likedBy); у самих постов поля лайков нет, поэтому лайки на постах дают 0.
// Если лайки у постов появятся, их нужно добавить сюда вторым слагаемым.
// Старые и демо-комментарии без userId (их автора не определить) не учитываются.
async function getKarma(userId) {
  const [row] = await Post.aggregate([
    { $match: { 'comments.userId': userId } },
    { $unwind: '$comments' },
    { $match: { 'comments.userId': userId } },
    { $group: { _id: null, likes: { $sum: '$comments.likes' } } },
  ]);
  return row ? row.likes : 0;
}

// Последнее сообщение пользователя в общем чате (в комнате). Личные сообщения
// (recipientId заполнен) в публичный профиль не попадают: они не для посторонних глаз.
// Запрос идёт по индексу { userId, recipientId, createdAt } модели ChatMessage.
async function getLastRoomMessage(userId) {
  const doc = await ChatMessage.findOne({ userId, recipientId: null, room: { $exists: true } })
    .sort({ createdAt: -1, _id: -1 })
    .select('text createdAt')
    .lean();
  return doc ? { text: doc.text, createdAt: doc.createdAt } : null;
}

module.exports = { getKarma, getLastRoomMessage };
