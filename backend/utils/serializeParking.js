// Ответ API по стоянке: все поля + user: { id, username }. Email и прочие данные
// владельца наружу не отдаются никогда. Ожидается, что владелец подгружен
// через include (as: 'owner', attributes: ['id', 'username']).

function serializeParking(parking) {
  const p = typeof parking.get === 'function' ? parking.get({ plain: true }) : parking;
  return {
    id: p.id,
    name: p.name,
    country: p.country,
    city: p.city,
    address: p.address,
    description: p.description,
    // DECIMAL приходит из PostgreSQL строкой — отдаём числом
    pricePerNight: Number(p.pricePerNight),
    capacity: p.capacity,
    hasShower: p.hasShower,
    hasSecurity: p.hasSecurity,
    hasCafe: p.hasCafe,
    userId: p.userId,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    user: p.owner ? { id: p.owner.id, username: p.owner.username } : null,
  };
}

function serializeParkings(list) {
  return list.map(serializeParking);
}

module.exports = { serializeParking, serializeParkings };
