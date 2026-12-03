// Модульные тесты чистых функций utils/geo.js: базы данных и сервер не нужны.
// Запуск: npm test (или node --test tests/geo.test.js)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const geo = require('../utils/geo');

const MINSK = [53.9006, 27.559];
const MOSCOW = [55.7558, 37.6173];

test('GEO-01 haversineKm: Минск — Москва ≈ 670 км (допуск ±15 км), симметрия и ноль', () => {
  const d = geo.haversineKm(MINSK, MOSCOW);
  assert.ok(Math.abs(d - 670) < 15, `получили ${d}`);
  assert.equal(geo.haversineKm(MINSK, MOSCOW), geo.haversineKm(MOSCOW, MINSK));
  assert.equal(geo.haversineKm(MINSK, MINSK), 0);
  // один градус широты ≈ 111,2 км
  assert.ok(Math.abs(geo.haversineKm([0, 0], [1, 0]) - 111.19) < 0.1);
});

test('GEO-02 pointToSegmentKm: точка на отрезке — 0, рядом — расстояние до отрезка, за концом — до конца', () => {
  const a = [50, 10];
  const b = [50, 12];
  assert.ok(geo.pointToSegmentKm([50, 11], a, b) < 1e-9);
  assert.ok(geo.pointToSegmentKm(a, a, b) < 1e-9); // конец отрезка
  // 0.045° севернее ≈ 5 км
  assert.ok(Math.abs(geo.pointToSegmentKm([50.045, 11], a, b) - 5) < 0.05);
  // за концом отрезка расстояние считается до ближайшего конца
  const beyond = geo.pointToSegmentKm([50, 12.5], a, b);
  assert.ok(Math.abs(beyond - geo.haversineKm([50, 12], [50, 12.5])) < 0.1);
  // вырожденный отрезок из одной точки
  assert.ok(Math.abs(geo.pointToSegmentKm([50.045, 11], a, a) - geo.haversineKm([50.045, 11], a)) < 0.1);
});

test('GEO-03 polylineLengthKm: сумма отрезков; пустая и одноточечная ломаная — 0', () => {
  const path = [[50, 10], [50, 11], [50, 12]];
  const expected = geo.haversineKm(path[0], path[1]) + geo.haversineKm(path[1], path[2]);
  assert.ok(Math.abs(geo.polylineLengthKm(path) - expected) < 1e-9);
  assert.equal(geo.polylineLengthKm([]), 0);
  assert.equal(geo.polylineLengthKm([[50, 10]]), 0);
});

test('GEO-04 simplifyPath: концы сохраняются, лишние точки на прямой убираются, угол остаётся', () => {
  const line = [[50, 10], [50, 10.5], [50, 11], [50, 11.5], [50, 12]];
  assert.deepEqual(geo.simplifyPath(line, 50), [[50, 10], [50, 12]]);

  // Излом на ~55 км от прямой: при допуске 100 м точка излома сохраняется
  const bend = [[50, 10], [50.5, 11], [50, 12]];
  assert.deepEqual(geo.simplifyPath(bend, 100), bend);
  // а при допуске 100 км — отбрасывается, концы всё равно на месте
  const flat = geo.simplifyPath(bend, 100000);
  assert.deepEqual(flat[0], bend[0]);
  assert.deepEqual(flat[flat.length - 1], bend[2]);
  assert.equal(flat.length, 2);

  // короткие ломаные возвращаются как есть (копией)
  const two = [[1, 1], [2, 2]];
  assert.deepEqual(geo.simplifyPath(two, 10), two);
  assert.notEqual(geo.simplifyPath(two, 10), two);
});

test('GEO-05 simplifyPathToLimit: не больше maxPoints точек, концы сохраняются', () => {
  const path = [];
  for (let i = 0; i < 600; i += 1) path.push([50 + 0.5 * Math.sin(i / 10), 10 + i * 0.01]);
  const result = geo.simplifyPathToLimit(path, 500);
  assert.ok(result.length <= 500 && result.length >= 2);
  assert.ok(result.length < path.length);
  assert.deepEqual(result[0], path[0]);
  assert.deepEqual(result[result.length - 1], path[path.length - 1]);
  // короткая ломаная не меняется
  assert.deepEqual(geo.simplifyPathToLimit(path.slice(0, 10), 500), path.slice(0, 10));
});

test('GEO-06 positionAlongPathKm и nearestOnPath: положение вдоль пути и расстояние до него', () => {
  const path = [[50, 10], [50, 11], [50, 12]];
  const oneDegKm = geo.haversineKm([50, 10], [50, 11]);
  // начало, середина первого отрезка, второй отрезок
  assert.ok(Math.abs(geo.positionAlongPathKm(path, [50, 10])) < 1e-6);
  assert.ok(Math.abs(geo.positionAlongPathKm(path, [50, 10.5]) - oneDegKm / 2) < 0.1);
  assert.ok(Math.abs(geo.positionAlongPathKm(path, [50.045, 11.5]) - 1.5 * oneDegKm) < 0.2);
  // точка за концом проецируется в конец ломаной
  assert.ok(Math.abs(geo.positionAlongPathKm(path, [50, 13]) - 2 * oneDegKm) < 0.1);

  const near = geo.nearestOnPath(path, [50.045, 11.5]);
  assert.ok(Math.abs(near.distanceKm - 5) < 0.05);
  // ломаная из одной точки и пустая
  assert.equal(geo.nearestOnPath([[50, 10]], [50, 10]).positionKm, 0);
  assert.equal(geo.nearestOnPath([], [50, 10]).distanceKm, Infinity);
});

test('GEO-07 boundingBox: рамка шире ломаной на радиус', () => {
  const box = geo.boundingBox([[50, 10], [51, 12]], 15);
  assert.ok(box.minLat < 50 && box.maxLat > 51 && box.minLng < 10 && box.maxLng > 12);
  assert.ok(Math.abs(50 - box.minLat - 15 / 111.195) < 1e-3);
  // долготы расширяются сильнее, чем широты (градус долготы короче)
  assert.ok(10 - box.minLng > 50 - box.minLat);
  // у полюса и у границы диапазонов рамка не выходит за допустимые значения
  const edge = geo.boundingBox([[89.9, 179.9]], 50);
  assert.ok(edge.maxLat <= 90 && edge.maxLng <= 180);
});
