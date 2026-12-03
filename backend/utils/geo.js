'use strict';

// Географические расчёты (чистые функции, без обращения к БД и сети).
// Точка — массив [широта, долгота] в градусах, ломаная (path) — массив таких точек.
// Расстояния — в километрах. Для коротких отрезков (десятки и сотни километров)
// используется проекция в локальную плоскую систему координат: ошибка при этом
// составляет доли процента, что для поиска стоянок у трассы более чем достаточно.

const EARTH_RADIUS_KM = 6371.0088;
const KM_PER_DEG_LAT = (Math.PI * EARTH_RADIUS_KM) / 180; // ≈ 111.195 км в одном градусе широты

const toRad = (deg) => (deg * Math.PI) / 180;

// Расстояние по дуге большого круга между двумя точками (формула гаверсинусов)
function haversineKm(a, b) {
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Проекция точки в плоскость (километры) вокруг опорной точки ref:
// x — на восток (с поправкой cos(широты)), y — на север
function toPlane(point, ref) {
  return [
    (point[1] - ref[1]) * KM_PER_DEG_LAT * Math.cos(toRad(ref[0])),
    (point[0] - ref[0]) * KM_PER_DEG_LAT,
  ];
}

// Ближайшая к точке p точка отрезка a–b: { distanceKm, t }, где t от 0 (начало) до 1 (конец)
function projectOnSegment(p, a, b) {
  const ref = p; // плоскость строится вокруг самой точки: искажения минимальны там, где считаем
  const [ax, ay] = toPlane(a, ref);
  const [bx, by] = toPlane(b, ref);
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  // Точка p в плоскости — начало координат
  let t = lenSq === 0 ? 0 : (-ax * dx - ay * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return { distanceKm: Math.hypot(ax + t * dx, ay + t * dy), t };
}

// Расстояние от точки до отрезка a–b
function pointToSegmentKm(p, a, b) {
  return projectOnSegment(p, a, b).distanceKm;
}

// Длина ломаной
function polylineLengthKm(path) {
  let sum = 0;
  for (let i = 1; i < path.length; i += 1) sum += haversineKm(path[i - 1], path[i]);
  return sum;
}

// Ближайшая к ломаной точка: { distanceKm, positionKm }, где positionKm — расстояние
// от начала ломаной вдоль неё до проекции точки. Для ломаной из одной точки positionKm = 0.
function nearestOnPath(path, point) {
  if (!Array.isArray(path) || path.length === 0) return { distanceKm: Infinity, positionKm: 0 };
  if (path.length === 1) return { distanceKm: haversineKm(path[0], point), positionKm: 0 };

  let best = { distanceKm: Infinity, positionKm: 0 };
  let passedKm = 0; // длина ломаной до начала текущего отрезка
  for (let i = 1; i < path.length; i += 1) {
    const segmentKm = haversineKm(path[i - 1], path[i]);
    const { distanceKm, t } = projectOnSegment(point, path[i - 1], path[i]);
    if (distanceKm < best.distanceKm) {
      best = { distanceKm, positionKm: passedKm + t * segmentKm };
    }
    passedKm += segmentKm;
  }
  return best;
}

// Положение проекции точки на ломаную: километры от её начала
function positionAlongPathKm(path, point) {
  return nearestOnPath(path, point).positionKm;
}

// Упрощение ломаной алгоритмом Рамера — Дугласа — Пекера. toleranceMeters — допуск:
// точки, отстоящие от упрощённой линии меньше чем на него, отбрасываются.
// Первая и последняя точки сохраняются всегда. Реализация без рекурсии (стеком):
// ломаная может быть длинной, а рекурсия переполнила бы стек вызовов.
function simplifyPath(path, toleranceMeters) {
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

// Прореживание до не более чем maxPoints точек: допуск Рамера — Дугласа — Пекера
// удваивается (начиная с 5 м), пока ломаная не станет достаточно короткой. Если и огромный
// допуск не помог (практически невозможно), берутся равномерно расставленные точки.
// Концы ломаной сохраняются всегда.
function simplifyPathToLimit(path, maxPoints) {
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

// Прямоугольник (bounding box) вокруг ломаной с отступом marginKm по всем сторонам:
// { minLat, maxLat, minLng, maxLng }. Для сужения выборки из БД перед точным расчётом.
// Переход через линию смены дат (180° долготы) не учитывается: для Европы он не нужен.
function boundingBox(path, marginKm = 0) {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const [lat, lng] of path) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  const dLat = marginKm / KM_PER_DEG_LAT;
  // Градус долготы короче к полюсам: берём самую «северную» (по модулю) широту рамки
  const worstLat = Math.min(89, Math.max(Math.abs(minLat), Math.abs(maxLat)) + dLat);
  const dLng = marginKm / (KM_PER_DEG_LAT * Math.cos(toRad(worstLat)));
  return {
    minLat: Math.max(-90, minLat - dLat),
    maxLat: Math.min(90, maxLat + dLat),
    minLng: Math.max(-180, minLng - dLng),
    maxLng: Math.min(180, maxLng + dLng),
  };
}

module.exports = {
  EARTH_RADIUS_KM,
  haversineKm,
  pointToSegmentKm,
  projectOnSegment,
  polylineLengthKm,
  nearestOnPath,
  positionAlongPathKm,
  simplifyPath,
  simplifyPathToLimit,
  boundingBox,
};
