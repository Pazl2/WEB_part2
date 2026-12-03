const { User, Parking } = require('../models');
const { toCoordinate } = require('./serializeParking');

// Превращает документы Route в JSON для клиента:
//  - user: { id, username } автора из PostgreSQL (аналог populate между базами);
//  - parkings: [{ id, name, city, country, latitude, longitude }] по parkingIds, в том же порядке;
//    координаты — числа или null; удалённые стоянки пропускаются;
//  - fromPoint, toPoint { lat, lng }, path [[lat, lng], …] и durationHours; у старых маршрутов,
//    созданных до появления карты, их нет — тогда наружу уходит null.
// Авторы и стоянки всей страницы подтягиваются ОДНИМ запросом на каждую таблицу,
// а не по запросу на элемент. Email наружу не отдаётся: GET /routes открыт всем.
// Точка { lat, lng } или null, если координаты не заданы
function toPoint(point) {
  if (!point || typeof point.lat !== 'number' || typeof point.lng !== 'number') return null;
  return { lat: point.lat, lng: point.lng };
}

async function serializeRoutes(routes) {
  const userIds = [...new Set(routes.map((r) => r.userId).filter((id) => id != null))];
  const parkingIds = [...new Set(routes.flatMap((r) => r.parkingIds || []))];

  const [users, parkings] = await Promise.all([
    userIds.length ? User.findAll({ where: { id: userIds }, attributes: ['id', 'username'] }) : [],
    parkingIds.length
      ? Parking.findAll({
          where: { id: parkingIds },
          attributes: ['id', 'name', 'city', 'country', 'latitude', 'longitude'],
        })
      : [],
  ]);
  const usersById = new Map(users.map((u) => [u.id, { id: u.id, username: u.username }]));
  const parkingsById = new Map(
    parkings.map((p) => [
      p.id,
      {
        id: p.id,
        name: p.name,
        city: p.city,
        country: p.country,
        latitude: toCoordinate(p.latitude),
        longitude: toCoordinate(p.longitude),
      },
    ])
  );

  return routes.map((route) => {
    const json = route.toJSON();
    json.user = usersById.get(route.userId) || null;
    json.parkings = (route.parkingIds || []).map((id) => parkingsById.get(id)).filter(Boolean);
    json.fromPoint = toPoint(route.fromPoint);
    json.toPoint = toPoint(route.toPoint);
    json.path = route.path && route.path.length ? route.path.map((pt) => [pt[0], pt[1]]) : null;
    json.durationHours = typeof route.durationHours === 'number' ? route.durationHours : null;
    return json;
  });
}

async function serializeRoute(route) {
  const [json] = await serializeRoutes([route]);
  return json;
}

module.exports = { serializeRoutes, serializeRoute };
