import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '../styles/map.css';

// Универсальная карта: Leaflet + плитки OpenStreetMap (ключи не нужны).
// Props:
//   markers      [{ id, lat, lng, title, label?, kind? }] — маркеры; label (номер) выводится в кружке,
//                kind задаёт вид: 'parking' (по умолчанию, значок P), 'a', 'b', 'picked'
//   line         [[lat, lng], …] — ломаная (необязательно); lineDashed — пунктиром (прямая «на глаз»)
//   height       высота (число — px, или строка CSS); по умолчанию из map.css (480 / 320 px)
//   onPick(lat, lng)    клик по карте выбирает точку (необязательно)
//   pickedPoints [{ lat, lng, label?, kind? }] — выбранные точки, рисуются отдельными маркерами
//   onMarkerClick(id)   клик по маркеру (необязательно)
//   fitToData    подгонять границы под данные при каждом их изменении (по умолчанию true);
//                false — только при первом показе (формы, где пользователь сам двигает карту)
//   focus        { lat, lng, zoom?, key } или { points: [[lat, lng], …], key } — переместить карту к точке
//                или показать все точки (после выбора места в поиске, после построения маршрута);
//                перемещение происходит при смене key
// Координаты везде [широта, долгота]. Маркеры — L.divIcon (картинки-иконки Leaflet не нужны,
// поэтому нет известной проблемы с путями к ним в Vite).

const TILES_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';
const DEFAULT_CENTER = [50, 15]; // Европа, когда точек ещё нет
const DEFAULT_ZOOM = 4;
const SINGLE_POINT_ZOOM = 11; // уровень «город» для одной точки
const MAX_FIT_ZOOM = 14;
const PIN_SIZE = 34;
const LINE_COLOR = '#d68f0a';

const roundCoord = (n) => Number(n.toFixed(6));

// Долгота при прокрутке карты по горизонтали может выйти за ±180 — возвращаем в диапазон
const wrapLng = (lng) => ((((lng + 180) % 360) + 360) % 360) - 180;

// Значок маркера: кружок с номером, буквой или P (собственный DOM-элемент, стили в map.css)
function createIcon(item, defaultLabel) {
  const el = document.createElement('div');
  el.className = `map-pin map-pin-${item.kind || 'parking'}`;
  el.textContent = item.label != null ? String(item.label) : defaultLabel;
  return L.divIcon({
    html: el,
    className: 'map-pin-wrap',
    iconSize: [PIN_SIZE, PIN_SIZE],
    iconAnchor: [PIN_SIZE / 2, PIN_SIZE / 2],
  });
}

// Точки, под которые подгоняются границы: маркеры, линия и выбранные точки
function collectPoints(markers, line, pickedPoints) {
  return [
    ...markers.map((m) => [m.lat, m.lng]),
    ...(line || []),
    ...(pickedPoints || []).map((p) => [p.lat, p.lng]),
  ];
}

function fitMap(map, points) {
  if (points.length === 0) return;
  const bounds = L.latLngBounds(points);
  if (bounds.getSouthWest().equals(bounds.getNorthEast())) {
    map.setView(bounds.getCenter(), SINGLE_POINT_ZOOM);
  } else {
    map.fitBounds(bounds, { padding: [30, 30], maxZoom: MAX_FIT_ZOOM });
  }
}

// Безопасное удаление слоя (карта к этому моменту могла быть уже уничтожена)
function removeLayer(layer) {
  try {
    layer.remove();
  } catch {
    /* слой уже удалён вместе с картой */
  }
}

export default function MapView({
  markers = [],
  line,
  lineDashed = false,
  height,
  onPick,
  pickedPoints,
  onMarkerClick,
  fitToData = true,
  focus,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const fittedRef = useRef(false); // первая подгонка границ для текущей карты уже выполнена
  const [tilesFailed, setTilesFailed] = useState(false);

  // Последние значения props: эффекты читают их отсюда и перестраиваются только при реальном
  // изменении данных (ключи ниже), а не из-за нового массива на каждом рендере родителя
  const latestRef = useRef({ markers, line, pickedPoints, onPick, onMarkerClick, focus });
  useEffect(() => {
    latestRef.current = { markers, line, pickedPoints, onPick, onMarkerClick, focus };
  });

  const clickable = Boolean(onMarkerClick);
  const markersKey = JSON.stringify(markers.map((m) => [m.id, m.lat, m.lng, m.label ?? null, m.title ?? null, m.kind ?? null]));
  const lineKey = JSON.stringify(line || null);
  const pickedKey = JSON.stringify((pickedPoints || []).map((p) => [p.lat, p.lng, p.label ?? null, p.kind ?? null]));
  const focusKey = focus ? focus.key : null;

  // Создание и уничтожение карты. Объявлен первым: на монтировании карта появляется раньше слоёв,
  // которые добавляют эффекты ниже. StrictMode запускает эффект дважды: cleanup делает map.remove(),
  // поэтому на странице остаётся ровно одна карта.
  useEffect(() => {
    const map = L.map(containerRef.current, { center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM, minZoom: 2, worldCopyJump: true });
    const tiles = L.tileLayer(TILES_URL, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(map);
    // Если плитки не загружаются (нет сети), об этом сообщается подписью над картой
    tiles.on('tileerror', () => setTilesFailed(true));
    tiles.on('tileload', () => setTilesFailed(false));

    // Клик по карте выбирает точку; маркеры без onMarkerClick не интерактивны и клик пропускают
    map.on('click', (e) => {
      const handler = latestRef.current.onPick;
      if (handler) handler(roundCoord(e.latlng.lat), roundCoord(wrapLng(e.latlng.lng)));
    });

    // Карта в модальном окне и на скрытых вкладках: при изменении размера контейнера пересчитываем
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => map.invalidateSize()) : null;
    if (observer) observer.observe(containerRef.current);
    const frame = requestAnimationFrame(() => map.invalidateSize());

    mapRef.current = map;
    fittedRef.current = false;
    return () => {
      cancelAnimationFrame(frame);
      if (observer) observer.disconnect();
      mapRef.current = null;
      map.remove();
    };
  }, []);

  // Маркеры
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const layers = latestRef.current.markers.map((marker) => {
      const item = L.marker([marker.lat, marker.lng], {
        icon: createIcon(marker, 'P'),
        title: marker.title || undefined,
        alt: marker.title || 'Маркер на карте',
        interactive: clickable,
        keyboard: clickable,
      }).addTo(map);
      if (clickable) {
        item.on('click', () => {
          const handler = latestRef.current.onMarkerClick;
          if (handler) handler(marker.id);
        });
      }
      return item;
    });
    return () => layers.forEach(removeLayer);
  }, [markersKey, clickable]);

  // Ломаная
  useEffect(() => {
    const map = mapRef.current;
    const current = latestRef.current.line;
    if (!map || !current || current.length < 2) return undefined;
    const layer = L.polyline(current, {
      color: LINE_COLOR,
      weight: 5,
      opacity: 0.9,
      dashArray: lineDashed ? '8 10' : undefined,
    }).addTo(map);
    return () => removeLayer(layer);
  }, [lineKey, lineDashed]);

  // Выбранные точки (режим выбора кликом или поиском)
  useEffect(() => {
    const map = mapRef.current;
    const points = latestRef.current.pickedPoints;
    if (!map || !points || points.length === 0) return undefined;
    const layers = points.map((point) =>
      L.marker([point.lat, point.lng], {
        icon: createIcon({ kind: 'picked', ...point }, '✓'),
        interactive: false,
        keyboard: false,
      }).addTo(map)
    );
    return () => layers.forEach(removeLayer);
  }, [pickedKey]);

  // Подгонка границ: при первом показе всегда, дальше — только если включён fitToData
  useEffect(() => {
    const map = mapRef.current;
    if (!map || (fittedRef.current && !fitToData)) return;
    const { markers: m, line: l, pickedPoints: p } = latestRef.current;
    const points = collectPoints(m, l, p);
    if (points.length === 0) return;
    fittedRef.current = true;
    fitMap(map, points);
  }, [markersKey, lineKey, pickedKey, fitToData]);

  // Перемещение карты по запросу родителя (после выбора места в поиске)
  useEffect(() => {
    const map = mapRef.current;
    const target = latestRef.current.focus;
    if (!map || !target) return;
    if (target.points) fitMap(map, target.points);
    else map.setView([target.lat, target.lng], target.zoom || 12);
  }, [focusKey]);

  const style = height != null ? { height: typeof height === 'number' ? `${height}px` : height } : undefined;
  return (
    <div className="map-wrap">
      <div
        ref={containerRef}
        className={onPick ? 'map-view map-pickable' : 'map-view'}
        style={style}
        role="region"
        aria-label="Карта"
      />
      {tilesFailed && (
        <div className="map-notice" role="status">
          Не удаётся загрузить карту. Проверьте подключение к интернету
        </div>
      )}
    </div>
  );
}
