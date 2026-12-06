// Географические расчёты на клиенте (чистые функции, без сети). Алгоритмы совпадают
// с backend/utils/geo.js. Точка — массив [широта, долгота], ломаная — массив таких точек.

const EARTH_RADIUS_KM = 6371.0088;
const KM_PER_DEG_LAT = (Math.PI * EARTH_RADIUS_KM) / 180;

const toRad = (deg) => (deg * Math.PI) / 180;

// Расстояние по дуге большого круга между двумя точками (формула гаверсинусов), км
export function haversineKm(a, b) {
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Проекция точки в плоскость (километры) вокруг опорной точки ref
function toPlane(point, ref) {
  return [(point[1] - ref[1]) * KM_PER_DEG_LAT * Math.cos(toRad(ref[0])), (point[0] - ref[0]) * KM_PER_DEG_LAT];
}

// Расстояние от точки p до отрезка a–b, км
function pointToSegmentKm(p, a, b) {
  const [ax, ay] = toPlane(a, p);
  const [bx, by] = toPlane(b, p);
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : (-ax * dx - ay * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(ax + t * dx, ay + t * dy);
}

// Упрощение ломаной алгоритмом Рамера — Дугласа — Пекера: точки, отстоящие от упрощённой
// линии меньше чем на toleranceMeters, отбрасываются. Концы сохраняются всегда.
// Реализация без рекурсии (стеком): ломаная OSRM может содержать тысячи точек.
export function simplifyPath(path, toleranceMeters) {
  if (path.length <= 2) return path.slice();
  const toleranceKm = Math.max(0, toleranceMeters) / 1000;
  const keep = new Array(path.length).fill(false);
  keep[0] = true;
  keep[path.length - 1] = true;

  const stack = [[0, path.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop();
    let maxKm = -1;
    let index = -1;
    for (let i = from + 1; i < to; i += 1) {
      const d = pointToSegmentKm(path[i], path[from], path[to]);
      if (d > maxKm) {
        maxKm = d;
        index = i;
      }
    }
    if (index !== -1 && maxKm > toleranceKm) {
      keep[index] = true;
      stack.push([from, index], [index, to]);
    }
  }
  return path.filter((_, i) => keep[i]);
}

// Прореживание до не более чем maxPoints точек: допуск удваивается (начиная с 5 м),
// пока ломаная не станет достаточно короткой. Запасной вариант — равномерная выборка.
export function simplifyPathToLimit(path, maxPoints) {
  if (path.length <= maxPoints) return path.slice();
  let tolerance = 5;
  for (let i = 0; i < 24; i += 1) {
    const result = simplifyPath(path, tolerance);
    if (result.length <= maxPoints) return result;
    tolerance *= 2;
  }
  const result = [];
  for (let i = 0; i < maxPoints; i += 1) {
    result.push(path[Math.round((i * (path.length - 1)) / (maxPoints - 1))]);
  }
  return result;
}
