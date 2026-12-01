import { useEffect, useRef, useState } from 'react';
import { loadYmaps } from '../utils/loadYmaps';
import '../styles/map.css';

// Универсальная карта на JavaScript API Яндекс Карт 3.0 (ymaps3), без сторонних обёрток.
// Props:
//   markers        [{ id, lat, lng, title, label? }] — маркеры; label (номер) выводится в кружке
//   line           [{ lat, lng }] — ломаная по порядку точек (необязательно)
//   height         высота карты (число — px, или строка CSS); по умолчанию из map.css
//   onPick(lat, lng)   клик по карте выбирает точку (необязательно)
//   pickedPoint    { lat, lng } — выбранная точка, рисуется отдельным маркером (необязательно)
//   onMarkerClick(id)  клик по маркеру (необязательно)
// Логотип и копирайт Яндекса остаются на карте (слои по умолчанию, ничего не скрываем).

// ВАЖНО: в API 3.0 координаты задаются как [долгота, широта] = [lng, lat].
// Наши данные — latitude / longitude; единственное место преобразования — эта функция.
const toLngLat = (p) => [p.lng, p.lat];

const DEFAULT_CENTER = [15, 50]; // [lng, lat]: Европа, когда точек ещё нет
const DEFAULT_ZOOM = 4;
const SINGLE_POINT_ZOOM = 11; // уровень «город» для одной точки
const BOUNDS_PADDING = 0.15; // запас вокруг точек, чтобы маркеры не прилипали к краю
const MIN_PADDING_DEG = 0.01;
const MAX_MERCATOR_LAT = 85;
const LINE_COLOR = '#d68f0a';

const roundCoord = (n) => Number(n.toFixed(6));
const keyOfPoint = (p) => (p ? `${p.lat},${p.lng}` : '');

// Долгота при прокрутке карты по горизонтали может выйти за ±180 — возвращаем в диапазон
const normalizeLng = (lng) => ((((lng + 180) % 360) + 360) % 360) - 180;

// Положение карты по списку точек [lng, lat]: одна точка — центр и зум города,
// несколько — границы с запасом. Дублирующиеся точки считаются одной.
function calcLocation(points) {
  if (points.length === 0) return { center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM };
  const lngs = points.map((p) => p[0]);
  const lats = points.map((p) => p[1]);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  if (minLng === maxLng && minLat === maxLat) {
    return { center: [minLng, minLat], zoom: SINGLE_POINT_ZOOM };
  }
  const padLng = Math.max((maxLng - minLng) * BOUNDS_PADDING, MIN_PADDING_DEG);
  const padLat = Math.max((maxLat - minLat) * BOUNDS_PADDING, MIN_PADDING_DEG);
  return {
    bounds: [
      [Math.max(minLng - padLng, -180), Math.max(minLat - padLat, -MAX_MERCATOR_LAT)],
      [Math.min(maxLng + padLng, 180), Math.min(maxLat + padLat, MAX_MERCATOR_LAT)],
    ],
  };
}

// Точки для подгонки границ: маркеры и линия; выбранная точка — только если больше ничего нет
function collectPoints({ markers, line, pickedPoint }, withPicked) {
  const points = [...markers.map(toLngLat), ...(line || []).map(toLngLat)];
  if (points.length === 0 && withPicked && pickedPoint) points.push(toLngLat(pickedPoint));
  return points;
}

// Кружок маркера — собственный DOM-элемент (его стилизует map.css)
function createPinElement(marker, clickable, handlersRef) {
  const el = document.createElement('div');
  el.className = clickable ? 'ymap-pin ymap-pin-clickable' : 'ymap-pin';
  el.textContent = marker.label != null ? String(marker.label) : 'P';
  if (marker.title) {
    el.title = marker.title;
    el.setAttribute('aria-label', marker.title);
  }
  if (clickable) {
    const fire = () => {
      const handler = handlersRef.current.onMarkerClick;
      if (handler) handler(marker.id);
    };
    el.setAttribute('role', 'button');
    el.tabIndex = 0;
    el.addEventListener('click', fire);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fire();
      }
    });
  }
  return el;
}

// Удаляет дочерние элементы карты; ошибки игнорируем (карта к этому моменту могла быть уничтожена)
function removeChildren(map, children) {
  for (const child of children) {
    try {
      map.removeChild(child);
    } catch {
      /* элемент уже удалён вместе с картой */
    }
  }
}

export default function YandexMap({
  markers = [],
  line,
  height,
  onPick,
  pickedPoint,
  onMarkerClick,
}) {
  const containerRef = useRef(null);
  // Созданная карта: { ymaps3, map }. null — карта ещё не готова или недоступна
  const [ctx, setCtx] = useState(null);
  const [error, setError] = useState(null);

  // Последние значения props. Эффекты читают их отсюда, а перестраиваются только при
  // реальном изменении данных (ключи ниже), поэтому новый массив при каждом рендере
  // родителя не пересоздаёт маркеры и не сдвигает карту.
  const latestRef = useRef({ markers, line, pickedPoint, onPick, onMarkerClick });
  const viewRef = useRef({ map: null, pickedKey: '' }); // для сдвига карты к выбранной точке
  const lastClickRef = useRef(''); // точка, выбранная кликом: к ней карту двигать не нужно

  const clickable = Boolean(onMarkerClick);
  const markersKey = JSON.stringify(markers.map((m) => [m.id, m.lat, m.lng, m.label ?? null, m.title ?? null]));
  const lineKey = JSON.stringify(line ? line.map((p) => [p.lat, p.lng]) : null);
  const pickedKey = keyOfPoint(pickedPoint);
  const fitKey = JSON.stringify([markers.map((m) => [m.lat, m.lng]), line ? line.map((p) => [p.lat, p.lng]) : null]);

  useEffect(() => {
    latestRef.current = { markers, line, pickedPoint, onPick, onMarkerClick };
  });

  // Маркеры
  useEffect(() => {
    if (!ctx) return undefined;
    const { ymaps3, map } = ctx;
    const created = latestRef.current.markers.map((marker) => {
      const element = createPinElement(marker, clickable, latestRef);
      const item = new ymaps3.YMapMarker({ coordinates: toLngLat(marker) }, element);
      map.addChild(item);
      return item;
    });
    return () => removeChildren(map, created);
  }, [ctx, markersKey, clickable]);

  // Ломаная линия между точками по порядку
  useEffect(() => {
    const current = latestRef.current.line;
    if (!ctx || !current || current.length < 2) return undefined;
    const { ymaps3, map } = ctx;
    const feature = new ymaps3.YMapFeature({
      geometry: { type: 'LineString', coordinates: current.map(toLngLat) },
      style: { stroke: [{ color: LINE_COLOR, width: 4 }] },
    });
    map.addChild(feature);
    return () => removeChildren(map, [feature]);
  }, [ctx, lineKey]);

  // Маркер выбранной точки (режим выбора кликом)
  useEffect(() => {
    const point = latestRef.current.pickedPoint;
    if (!ctx || !point) return undefined;
    const { ymaps3, map } = ctx;
    const element = document.createElement('div');
    element.className = 'ymap-pin ymap-pin-picked';
    element.textContent = '✓';
    element.title = 'Выбранная точка';
    const item = new ymaps3.YMapMarker({ coordinates: toLngLat(point) }, element);
    map.addChild(item);
    return () => removeChildren(map, [item]);
  }, [ctx, pickedKey]);

  // Подгонка границ под маркеры и линию (только при изменении самих точек)
  useEffect(() => {
    if (!ctx) return;
    const points = collectPoints(latestRef.current, false);
    if (points.length === 0) return;
    ctx.map.update({ location: calcLocation(points) });
  }, [ctx, fitKey]);

  // Ручной ввод координат сдвигает карту к точке; клик по карте — нет (точка и так на виду)
  useEffect(() => {
    if (!ctx || viewRef.current.map !== ctx.map || viewRef.current.pickedKey === pickedKey) return;
    viewRef.current.pickedKey = pickedKey;
    const point = latestRef.current.pickedPoint;
    if (!point || lastClickRef.current === pickedKey) return;
    ctx.map.update({
      location: { center: toLngLat(point), zoom: Math.max(ctx.map.zoom || 0, SINGLE_POINT_ZOOM) },
    });
  }, [ctx, pickedKey]);

  // Создание и уничтожение карты. Объявлен последним: при размонтировании сначала
  // снимаются маркеры и линии (cleanup выше), и только потом карта уничтожается.
  // StrictMode запускает эффект дважды: первый запуск отменяется флагом cancelled
  // до создания карты, поэтому на странице всегда одна карта.
  useEffect(() => {
    let cancelled = false;
    let map = null;

    loadYmaps()
      .then((ymaps3) => {
        if (cancelled || !containerRef.current) return;
        try {
          const { YMap, YMapDefaultSchemeLayer, YMapDefaultFeaturesLayer, YMapListener } = ymaps3;
          const location = calcLocation(collectPoints(latestRef.current, true));
          map = new YMap(containerRef.current, { location });
          map.addChild(new YMapDefaultSchemeLayer({}));
          map.addChild(new YMapDefaultFeaturesLayer({}));
          // Клик по карте: координаты приходят как [lng, lat]
          map.addChild(
            new YMapListener({
              layer: 'any',
              onClick: (object, event) => {
                const handler = latestRef.current.onPick;
                if (!handler || !event || !event.coordinates) return;
                const lat = roundCoord(event.coordinates[1]);
                const lng = roundCoord(normalizeLng(event.coordinates[0]));
                lastClickRef.current = keyOfPoint({ lat, lng });
                handler(lat, lng);
              },
            })
          );
          viewRef.current = { map, pickedKey: keyOfPoint(latestRef.current.pickedPoint) };
        } catch (err) {
          console.error('Ошибка создания карты Яндекса:', err);
          throw new Error('не удалось создать карту', { cause: err });
        }
        setCtx({ ymaps3, map });
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'неизвестная ошибка');
      });

    return () => {
      cancelled = true;
      if (map) {
        try {
          map.destroy();
        } catch {
          /* карта уже уничтожена */
        }
      }
    };
  }, []);

  if (error) {
    return (
      <div className="ymap-error" role="alert">
        Карта недоступна: {error}
      </div>
    );
  }

  const style = height != null ? { height: typeof height === 'number' ? `${height}px` : height } : undefined;
  return (
    <div className="ymap-wrap">
      <div
        ref={containerRef}
        className={onPick ? 'ymap ymap-pickable' : 'ymap'}
        style={style}
        role="region"
        aria-label="Карта"
      />
      {!ctx && <div className="ymap-loading">Загрузка карты…</div>}
    </div>
  );
}
