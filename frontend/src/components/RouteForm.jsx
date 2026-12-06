import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { fetchParkings, fetchNearbyParkings, createRoute, updateRoute, getErrorMessage } from '../api';
import { useAuth } from '../context/useAuth';
import useDebounce from '../hooks/useDebounce';
import useReverseGeocode from '../hooks/useReverseGeocode';
import MapView from './MapView';
import PlaceSearch from './PlaceSearch';
import Spinner from './Spinner';
import ErrorBox from './ErrorBox';
import { buildRoute } from '../utils/osm';
import { simplifyPathToLimit } from '../utils/geo';
import { isCanceled } from '../utils/parkings';
import {
  ROUTE_LIMITS as L,
  DIFFICULTIES,
  DEFAULT_DIFFICULTY,
  getRouteId,
  formatDistance,
  formatHours,
} from '../utils/routes';
import '../styles/routes.css';
import '../styles/responsive.css';

const EMPTY_FORM = {
  title: '',
  description: '',
  difficulty: DEFAULT_DIFFICULTY,
  countries: [],
  // выбранные стоянки: [{ id, name, city, country, positionKm? }]; порядок — по положению вдоль маршрута
  parkings: [],
};

// Радиус поиска стоянок вдоль маршрута (км): по умолчанию и границы ползунка (как в backend/config/limits.js)
const RADIUS_DEFAULT = 15;
const RADIUS_MIN = 5;
const RADIUS_MAX = 50;
const NEARBY_PATH_POINTS = 500; // путь для запроса прореживается на клиенте до этого числа точек
const SEARCH_ZOOM = 12;

// Постоянный пустой список: новый [] при каждом рендере ломал бы зависимости useMemo
const NO_ITEMS = [];

// Длина строки в символах (как на сервере: считаем кодовые точки, а не UTF-16)
const len = (s) => [...s.trim()].length;

// Добавляет страны из списка строк: trim, без пустых и повторов, не больше лимита.
// Возвращает { list } или { error }.
function addCountries(current, texts) {
  const next = [...current];
  for (const raw of texts) {
    const name = raw.trim();
    if (!name || next.includes(name)) continue;
    if (len(name) > L.COUNTRY_MAX) {
      return { error: `Название страны слишком длинное: максимум ${L.COUNTRY_MAX} символов` };
    }
    if (next.length >= L.COUNTRIES_MAX_COUNT) {
      return { error: `Не более ${L.COUNTRIES_MAX_COUNT} стран на маршруте` };
    }
    next.push(name);
  }
  return { list: next };
}

// Обрезка строки до max символов (кодовых точек): город из OpenStreetMap бывает длинным
const cut = (text, max) => [...String(text || '')].slice(0, max).join('');

// Ключ пары точек: по нему понимаем, для каких точек построен маршрут
const keyOfPoints = (a, b) => (a && b ? `${a.lat},${a.lng};${b.lat},${b.lng}` : '');

// Стоянки по возрастанию положения вдоль маршрута (если оно известно у всех)
const sortByPosition = (list) =>
  list.every((p) => typeof p.positionKm === 'number') ? [...list].sort((a, b) => a.positionKm - b.positionKm) : list;

// Найденная стоянка -> запись выбранной стоянки
const toChosen = (p) => ({ id: p.id, name: p.name, city: p.city, country: p.country, positionKm: p.positionKm });

// Снимок значимых полей формы для проверки «есть несохранённые изменения»
// (положение стоянок вдоль маршрута, уточняемое позже автоматически, в снимок не входит)
const snapshot = (form, a, b) =>
  JSON.stringify([
    form.title,
    form.description,
    form.difficulty,
    form.countries,
    form.parkings.map((p) => p.id),
    a ? [a.lat, a.lng] : null,
    b ? [b.lat, b.lng] : null,
  ]);

// Клиентская валидация: те же правила и числа, что в backend/utils/routeInput.js.
// ctx: { pointA, pointB, route, routing } — выбранные точки, построенный маршрут и «идёт построение».
// Возвращает объект { поле: текст ошибки }; пустой объект — форма корректна.
function validate(form, ctx) {
  const errors = {};

  const required = (key, label, max) => {
    if (!form[key].trim()) errors[key] = `Поле «${label}» обязательно`;
    else if (len(form[key]) > max) errors[key] = `Максимум ${max} символов`;
  };

  required('title', 'Название', L.TITLE_MAX);
  required('description', 'Описание', L.DESCRIPTION_MAX);

  if (!ctx.pointA || !ctx.pointB) {
    errors.points = 'Укажите начало (A) и конец (B) маршрута: через поиск или кликом по карте';
  } else if (ctx.pointA.pending || ctx.pointB.pending) {
    errors.points = 'Адрес точки ещё определяется — подождите секунду и повторите';
  } else if (!ctx.pointA.city || !ctx.pointB.city) {
    errors.points = 'Для одной из точек не определён населённый пункт. Выберите другую точку';
  } else if (ctx.routing || !ctx.route) {
    errors.points = 'Маршрут ещё строится — подождите несколько секунд и повторите';
  } else if (ctx.route.distanceKm < L.DISTANCE_MIN || ctx.route.distanceKm > L.DISTANCE_MAX) {
    errors.points = `Расстояние маршрута должно быть от ${L.DISTANCE_MIN} до ${L.DISTANCE_MAX} км`;
  }

  if (!DIFFICULTIES.includes(form.difficulty)) errors.difficulty = 'Выберите сложность из списка';

  if (form.countries.length < 1 || form.countries.length > L.COUNTRIES_MAX_COUNT) {
    errors.countries = `Укажите от 1 до ${L.COUNTRIES_MAX_COUNT} стран маршрута`;
  }

  if (form.parkings.length > L.PARKINGS_MAX_COUNT) {
    errors.parkings = `Слишком много стоянок: максимум ${L.PARKINGS_MAX_COUNT}`;
  }

  return errors;
}

// Поля формы, точки и маршрут -> тело запроса к API
function toPayload(form, pointA, pointB, route) {
  return {
    title: form.title.trim(),
    description: form.description.trim(),
    fromCity: cut(pointA.city, L.CITY_MAX),
    toCity: cut(pointB.city, L.CITY_MAX),
    fromPoint: { lat: pointA.lat, lng: pointA.lng },
    toPoint: { lat: pointB.lat, lng: pointB.lng },
    // Ломаная прореживается на клиенте (Рамер — Дуглас — Пекер) до 500 точек
    path: route.path ? simplifyPathToLimit(route.path, NEARBY_PATH_POINTS) : undefined,
    distanceKm: route.distanceKm,
    durationHours: route.durationHours > 0 ? route.durationHours : undefined,
    difficulty: form.difficulty,
    countries: form.countries,
    parkingIds: form.parkings.map((p) => p.id),
  };
}

// Ответ API -> значения полей формы (для редактирования).
// Стоянки берутся из route.parkings: удалённые стоянки сервер уже пропустил.
function toForm(route) {
  return {
    title: route.title,
    description: route.description,
    difficulty: DIFFICULTIES.includes(route.difficulty) ? route.difficulty : DEFAULT_DIFFICULTY,
    countries: [...(route.countries || [])],
    parkings: (route.parkings || []).map((p) => ({ id: p.id, name: p.name, city: p.city, country: p.country })),
  };
}

// Сохранённая точка маршрута -> точка формы (страна и адрес неизвестны, город — из маршрута)
const savedPoint = (point, city) =>
  point ? { lat: point.lat, lng: point.lng, city: city || '', country: '', street: '', displayName: city || '' } : null;


// Запасной способ: выбор стоянок из общего списка (fetchParkings({ limit: 50 }) с поиском по названию),
// если стоянки вдоль маршрута не нашлись или нужной среди них нет
function ParkingPicker({ selected, onAdd, error }) {
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 400);
  // Ответ хранится вместе с ключом запроса, для которого он получен: «идёт загрузка» вычисляется
  // из ключей, поэтому setState в теле эффекта не вызывается
  const [result, setResult] = useState({ key: null, items: [], error: null });
  const [retry, setRetry] = useState(0);

  const requestKey = JSON.stringify([debouncedSearch, retry]);
  const loading = result.key !== requestKey;
  const items = result.items;
  const loadError = result.key === requestKey ? result.error : null;

  const full = selected.length >= L.PARKINGS_MAX_COUNT;
  const selectedIds = new Set(selected.map((p) => p.id));

  // Защита от гонки: при новом поиске старый запрос отменяется, устаревший ответ не применяется
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    fetchParkings({ search: debouncedSearch, limit: 50 }, { signal: controller.signal })
      .then((res) => {
        if (!cancelled) setResult({ key: requestKey, items: res.data.items, error: null });
      })
      .catch((err) => {
        if (isCanceled(err) || cancelled) return;
        setResult({ key: requestKey, items: [], error: getErrorMessage(err) });
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [debouncedSearch, requestKey]);

  return (
    <div className="route-picker">
      <label className="field">
        <span>Поиск стоянки по названию</span>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Начните вводить название"
        />
      </label>

      {loading ? (
        <Spinner label="Загрузка стоянок..." />
      ) : loadError ? (
        <ErrorBox message={loadError} onRetry={() => setRetry((n) => n + 1)} />
      ) : items.length === 0 ? (
        <p className="field-hint">Стоянок не найдено</p>
      ) : (
        <ul className="route-picker-list">
          {items.map((p) => (
            <li key={p.id}>
              <span>
                {p.name}
                <span className="route-meta">
                  {' '}
                  — {p.city}, {p.country}
                </span>
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={selectedIds.has(p.id) || full}
                onClick={() => onAdd({ id: p.id, name: p.name, city: p.city, country: p.country })}
              >
                {selectedIds.has(p.id) ? 'Добавлена' : 'Добавить'}
              </button>
            </li>
          ))}
        </ul>
      )}

      {full && <small className="field-hint">Достигнут максимум стоянок — уберите одну, чтобы добавить другую</small>}
      {error && <small className="form-error">{error}</small>}
    </div>
  );
}

// Список стоянок вдоль построенного маршрута: чекбоксы, ползунок радиуса, счётчик «Выбрано N из 10».
// Стоянки идут в порядке положения вдоль маршрута (positionKm).
function NearbyPicker({ items, loading, error, onRetry, selectedIds, full, onToggle, radius, onRadius, selectedCount }) {
  return (
    <div className="route-nearby">
      <span className="route-label">
        Стоянки вдоль маршрута (выбрано {selectedCount} из {L.PARKINGS_MAX_COUNT})
      </span>

      <label className="field">
        <span>Радиус поиска от трассы: {radius} км</span>
        <input
          type="range"
          min={RADIUS_MIN}
          max={RADIUS_MAX}
          step={5}
          value={radius}
          onChange={(e) => onRadius(Number(e.target.value))}
        />
      </label>

      {loading ? (
        <Spinner label="Ищем стоянки вдоль маршрута..." />
      ) : error ? (
        <ErrorBox message={error} onRetry={onRetry} />
      ) : items.length === 0 ? (
        <p className="field-hint">В радиусе {radius} км от маршрута стоянок не найдено. Увеличьте радиус или выберите стоянки вручную ниже.</p>
      ) : (
        <ul className="nearby-list">
          {items.map((p) => {
            const checked = selectedIds.has(p.id);
            return (
              <li key={p.id}>
                <label className="check nearby-item">
                  <input type="checkbox" checked={checked} disabled={!checked && full} onChange={() => onToggle(p)} />
                  <span>
                    {p.name}
                    <span className="route-meta">
                      {' '}
                      — {p.city}, {p.country} · {p.distanceToRouteKm} км от трассы · на {Math.round(p.positionKm)} км пути
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {full && <small className="field-hint">Достигнут максимум стоянок — снимите галочку, чтобы выбрать другую</small>}
    </div>
  );
}

// Форма маршрута для модального окна: создание (route не передан) и редактирование.
// Начало (A) и конец (B) выбираются поиском места или кликом по карте; когда обе точки заданы,
// маршрут строится автоматически (OSRM), города и страны определяет Nominatim, а стоянки вдоль трассы
// предлагает сервер (POST /api/routes/nearby-parkings). Сама отправляет запрос;
// после успеха вызывает onSaved(сохранённый маршрут).
//   onCancel        — кнопка «Отмена» (модальное окно спрашивает подтверждение при изменениях)
//   onDirtyChange   — сообщает окну, есть ли несохранённые изменения
export default function RouteForm({ route = null, onSaved, onCancel, onDirtyChange }) {
  const { logout } = useAuth();
  const isEdit = Boolean(route);

  // Начальные значения считаются один раз: форма живёт, пока открыто окно
  const [initial] = useState(() => {
    const form = route ? toForm(route) : EMPTY_FORM;
    const a = route ? savedPoint(route.fromPoint, route.fromCity) : null;
    const b = route ? savedPoint(route.toPoint, route.toCity) : null;
    return { form, a, b, snapshot: snapshot(form, a, b) };
  });
  const [form, setForm] = useState(initial.form);
  const [pointA, setPointA] = useState(initial.a);
  const [pointB, setPointB] = useState(initial.b);
  const [target, setTarget] = useState(initial.a ? 'b' : 'a'); // какую точку ставит клик по карте
  const [countryInput, setCountryInput] = useState('');
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [focus, setFocus] = useState(null);
  const [radius, setRadius] = useState(RADIUS_DEFAULT);
  const [nearbyTick, setNearbyTick] = useState(0);
  const geoA = useReverseGeocode();
  const geoB = useReverseGeocode();

  const pointsKey = keyOfPoints(pointA, pointB);

  // Построенный маршрут: { key — для каких точек, route, error }. При редактировании сохранённый
  // маршрут (его ломаная) используется как есть и не перестраивается, пока точки не изменены.
  const [routeState, setRouteState] = useState(() =>
    route && route.path && route.fromPoint && route.toPoint
      ? {
          key: keyOfPoints(route.fromPoint, route.toPoint),
          route: { path: route.path, distanceKm: route.distanceKm, durationHours: route.durationHours, approximate: false },
        }
      : { key: '', route: null }
  );
  const [nearbyState, setNearbyState] = useState({ key: '', items: [], error: null });
  const autoSelectRef = useRef(null); // ключ маршрута, для которого надо выбрать ближайшие стоянки
  const latestRef = useRef({ pointA, pointB, routeState });
  useEffect(() => {
    latestRef.current = { pointA, pointB, routeState };
  });

  // Маршрут актуален, только если построен именно для текущих точек
  const currentRoute = routeState.key === pointsKey ? routeState.route : null;
  const routing = pointsKey !== '' && routeState.key !== pointsKey;

  const dirty = snapshot(form, pointA, pointB) !== initial.snapshot || countryInput.trim() !== '';
  useEffect(() => {
    if (onDirtyChange) onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  // Автоматическое построение маршрута: через 500 мс после последнего изменения точек
  const debouncedPointsKey = useDebounce(pointsKey, 500);
  useEffect(() => {
    const { pointA: a, pointB: b, routeState: current } = latestRef.current;
    if (!debouncedPointsKey || !a || !b || current.key === debouncedPointsKey) return undefined;
    if (keyOfPoints(a, b) !== debouncedPointsKey) return undefined;

    const controller = new AbortController();
    let cancelled = false;
    buildRoute([a, b], { signal: controller.signal })
      .then((built) => {
        if (cancelled) return;
        autoSelectRef.current = debouncedPointsKey;
        // Для нового маршрута прежние стоянки не подходят: список заполнится ближайшими к трассе
        setForm((prev) => ({ ...prev, parkings: [] }));
        setRouteState({ key: debouncedPointsKey, route: built });
        setFocus((prev) => ({ points: built.path, key: (prev ? prev.key : 0) + 1 }));
      })
      .catch((err) => {
        if (cancelled || isCanceled(err)) return;
        setRouteState({ key: debouncedPointsKey, route: null });
        setSubmitError(err.message);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [debouncedPointsKey]);

  // Стоянки вдоль маршрута: запрос сразу после построения и при смене радиуса (с задержкой 500 мс)
  const debouncedRadius = useDebounce(radius, 500);
  const nearbyKey = currentRoute ? `${routeState.key}|${debouncedRadius}|${nearbyTick}` : '';
  useEffect(() => {
    const current = latestRef.current.routeState;
    if (!nearbyKey || !current.route) return undefined;
    const pathKey = current.key;
    const controller = new AbortController();
    let cancelled = false;
    fetchNearbyParkings(simplifyPathToLimit(current.route.path, NEARBY_PATH_POINTS), debouncedRadius, {
      signal: controller.signal,
    })
      .then((res) => {
        if (cancelled) return;
        const items = res.data;
        setNearbyState({ key: nearbyKey, items, error: null });
        if (autoSelectRef.current === pathKey) {
          // Новый маршрут: по умолчанию выбираются ближайшие к трассе стоянки (до 10), порядок — вдоль пути
          autoSelectRef.current = null;
          const nearest = [...items]
            .sort((a, b) => a.distanceToRouteKm - b.distanceToRouteKm)
            .slice(0, L.PARKINGS_MAX_COUNT)
            .sort((a, b) => a.positionKm - b.positionKm);
          setForm((prev) => ({ ...prev, parkings: nearest.map(toChosen) }));
        } else {
          // Уже выбранным стоянкам дописываем положение вдоль маршрута (для порядка)
          setForm((prev) => ({
            ...prev,
            parkings: prev.parkings.map((p) => {
              const found = items.find((i) => i.id === p.id);
              return found ? { ...p, positionKm: found.positionKm } : p;
            }),
          }));
        }
      })
      .catch((err) => {
        if (cancelled || isCanceled(err)) return;
        if (err.response && err.response.status === 401) logout();
        setNearbyState({ key: nearbyKey, items: [], error: getErrorMessage(err) });
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [nearbyKey, debouncedRadius, logout]);

  const nearbyLoading = nearbyKey !== '' && nearbyState.key !== nearbyKey;
  const nearbyItems = nearbyState.key === nearbyKey ? nearbyState.items : NO_ITEMS;
  const nearbyError = nearbyState.key === nearbyKey ? nearbyState.error : null;

  const clearError = (name) => setErrors((prev) => (prev[name] ? { ...prev, [name]: undefined } : prev));

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
    clearError(name);
  };

  // ---------- Точки A и B ----------

  const setPoint = (slot, point) => (slot === 'a' ? setPointA(point) : setPointB(point));

  // Страна точки предзаполняет теги стран (дополнить и удалить можно вручную)
  const prefillCountry = (country) => {
    if (!country) return;
    setForm((prev) => {
      const result = addCountries(prev.countries, [country]);
      return result.list ? { ...prev, countries: result.list } : prev;
    });
    clearError('countries');
  };

  // После выбора A курсор переходит на B, если она ещё не задана
  const advanceTarget = (slot) => {
    if (slot === 'a' && !pointB) setTarget('b');
  };

  const applyPlace = (slot, place) => {
    setPoint(slot, place);
    prefillCountry(place.country);
    clearError('points');
    advanceTarget(slot);
  };

  // Место выбрано в результатах поиска: карта перемещается к нему
  const handleSelectPlace = async (slot, place) => {
    const geo = slot === 'a' ? geoA : geoB;
    let full = place;
    // У некоторых результатов нет страны или города — уточняем по координатам
    if (!place.country || !place.city) {
      full = await geo.resolve(place.lat, place.lng);
      if (!full) return;
    }
    applyPlace(slot, { ...full, lat: Math.round(place.lat * 1e6) / 1e6, lng: Math.round(place.lng * 1e6) / 1e6 });
    setFocus((prev) => ({ lat: full.lat, lng: full.lng, zoom: SEARCH_ZOOM, key: (prev ? prev.key : 0) + 1 }));
  };

  // Клик по карте ставит точку A или B (по выбранному переключателю): маркер появляется сразу,
  // адрес определяется в фоне; если не удалось — прежняя точка возвращается
  const handlePick = async (lat, lng) => {
    const slot = target;
    const geo = slot === 'a' ? geoA : geoB;
    const previous = slot === 'a' ? pointA : pointB;
    setPoint(slot, { lat, lng, city: '', country: '', street: '', displayName: '', pending: true });
    const place = await geo.resolve(lat, lng);
    if (place) applyPlace(slot, place);
    else setPoint(slot, previous);
  };

  const resetPoint = (slot) => {
    setPoint(slot, null);
    setTarget(slot);
  };

  // ---------- Страны ----------

  // Страны вводятся тегами: Enter или запятая добавляет, ✕ удаляет
  const commitCountries = (texts) => {
    const result = addCountries(form.countries, texts);
    if (result.error) {
      setErrors((prev) => ({ ...prev, countries: result.error }));
      return false;
    }
    setForm((prev) => ({ ...prev, countries: result.list }));
    clearError('countries');
    return true;
  };

  const handleCountryChange = (e) => {
    const value = e.target.value;
    if (!value.includes(',')) {
      setCountryInput(value);
      return;
    }
    // Всё до последней запятой — готовые страны, остаток остаётся в поле ввода
    const parts = value.split(',');
    const rest = parts.pop();
    if (commitCountries(parts)) setCountryInput(rest);
  };

  const handleCountryKeyDown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); // Enter в поле стран не отправляет форму
    if (commitCountries([countryInput])) setCountryInput('');
  };

  const removeCountry = (name) => {
    setForm((prev) => ({ ...prev, countries: prev.countries.filter((c) => c !== name) }));
    clearError('countries');
  };

  // ---------- Стоянки ----------

  // Галочка у найденной стоянки (и клик по её маркеру на карте): добавить или убрать
  const toggleParking = useCallback((parking) => {
    setForm((prev) => {
      if (prev.parkings.some((p) => p.id === parking.id)) {
        return { ...prev, parkings: prev.parkings.filter((p) => p.id !== parking.id) };
      }
      if (prev.parkings.length >= L.PARKINGS_MAX_COUNT) return prev;
      return { ...prev, parkings: sortByPosition([...prev.parkings, toChosen(parking)]) };
    });
    setErrors((prev) => (prev.parkings ? { ...prev, parkings: undefined } : prev));
  }, []);

  // Запасной способ — добавление из общего списка
  const addParking = (parking) => {
    setForm((prev) =>
      prev.parkings.some((p) => p.id === parking.id) || prev.parkings.length >= L.PARKINGS_MAX_COUNT
        ? prev
        : { ...prev, parkings: sortByPosition([...prev.parkings, parking]) }
    );
    clearError('parkings');
  };

  const removeParking = (parkingId) => {
    setForm((prev) => ({ ...prev, parkings: prev.parkings.filter((p) => p.id !== parkingId) }));
    clearError('parkings');
  };

  const handleMarkerClick = (id) => {
    const found = nearbyItems.find((p) => p.id === id);
    if (found) toggleParking(found);
  };

  // ---------- Отправка ----------

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitError(null);

    // Недописанная страна в поле ввода тоже учитывается
    let current = form;
    if (countryInput.trim()) {
      const result = addCountries(form.countries, [countryInput]);
      if (result.error) {
        setErrors({ countries: result.error });
        return;
      }
      current = { ...form, countries: result.list };
      setForm(current);
      setCountryInput('');
    }

    const found = validate(current, { pointA, pointB, route: currentRoute, routing });
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setSubmitting(true);
    try {
      const payload = toPayload(current, pointA, pointB, currentRoute);
      const res = isEdit ? await updateRoute(getRouteId(route), payload) : await createRoute(payload);
      onSaved(res.data);
    } catch (err) {
      // 401 — токен недействителен, выходим; остальные ошибки (в том числе
      // «Стоянки с id … не найдены») показываем под формой
      if (err.response && err.response.status === 401) logout();
      setSubmitError(getErrorMessage(err));
      setSubmitting(false);
    }
  };

  // ---------- Данные для карты ----------

  const selectedIds = useMemo(() => new Set(form.parkings.map((p) => p.id)), [form.parkings]);

  const mapMarkers = useMemo(
    () =>
      nearbyItems.map((p) => {
        const index = form.parkings.findIndex((c) => c.id === p.id);
        return {
          id: p.id,
          lat: p.latitude,
          lng: p.longitude,
          title: `${p.name} — ${p.distanceToRouteKm} км от трассы (нажмите, чтобы ${index >= 0 ? 'убрать' : 'выбрать'})`,
          label: index >= 0 ? index + 1 : null,
          kind: index >= 0 ? 'selected' : 'parking',
        };
      }),
    [nearbyItems, form.parkings]
  );

  const pickedPoints = useMemo(
    () => [
      ...(pointA ? [{ lat: pointA.lat, lng: pointA.lng, label: 'A', kind: 'start' }] : []),
      ...(pointB ? [{ lat: pointB.lat, lng: pointB.lng, label: 'B', kind: 'end' }] : []),
    ],
    [pointA, pointB]
  );

  // Описание точки под картой: «Минск, Беларусь» или подсказка
  const describePoint = (point, geo) =>
    geo.busy || (point && point.pending)
      ? 'определяем адрес…'
      : point
        ? [point.city, point.country].filter(Boolean).join(', ') || 'выбрана на карте'
        : 'не выбрана';

  // Текстовое поле с подписью <label> и сообщением об ошибке
  // wide — поле на всю ширину сетки формы
  const textField = (name, label, extra = {}, wide = false) => (
    <label className={wide ? 'field form-wide' : 'field'}>
      <span>{label}</span>
      <input name={name} value={form[name]} onChange={handleChange} aria-invalid={Boolean(errors[name])} {...extra} />
      {errors[name] && <small className="form-error">{errors[name]}</small>}
    </label>
  );

  // Поле, заполняемое автоматически: пользователь его видит, но не редактирует
  const readonlyField = (label, value) => (
    <label className="field">
      <span>{label}</span>
      <input value={value} readOnly placeholder="Заполнится после построения маршрута" />
    </label>
  );

  const geoError = geoA.error || geoB.error;

  return (
    <form className="form form-grid" onSubmit={handleSubmit} noValidate>
      {textField('title', 'Название', { placeholder: 'Например: Минск — Берлин через Варшаву' }, true)}

      <label className="field form-wide">
        <span>Описание</span>
        <textarea
          name="description"
          value={form.description}
          onChange={handleChange}
          rows={5}
          aria-invalid={Boolean(errors.description)}
        />
        <small className="field-hint">
          {len(form.description)} / {L.DESCRIPTION_MAX}
        </small>
        {errors.description && <small className="form-error">{errors.description}</small>}
      </label>

      <div className="route-points form-wide">
        <PlaceSearch label="Откуда (точка A)" onSelect={(place) => handleSelectPlace('a', place)} />
        <PlaceSearch label="Куда (точка B)" onSelect={(place) => handleSelectPlace('b', place)} />
      </div>

      <div className="route-map-block form-wide">
        <div className="slot-toggle" role="group" aria-label="Что ставит клик по карте">
          <span>Клик по карте ставит:</span>
          <button
            type="button"
            className={target === 'a' ? 'view-toggle-btn active' : 'view-toggle-btn'}
            aria-pressed={target === 'a'}
            onClick={() => setTarget('a')}
          >
            Точку A
          </button>
          <button
            type="button"
            className={target === 'b' ? 'view-toggle-btn active' : 'view-toggle-btn'}
            aria-pressed={target === 'b'}
            onClick={() => setTarget('b')}
          >
            Точку B
          </button>
        </div>

        <MapView
          markers={mapMarkers}
          line={currentRoute ? currentRoute.path : undefined}
          lineDashed={Boolean(currentRoute && currentRoute.approximate)}
          pickedPoints={pickedPoints}
          onPick={handlePick}
          onMarkerClick={handleMarkerClick}
          fitToData={false}
          focus={focus}
        />

        <div className="route-point-status">
          <span>
            <b>A:</b> {describePoint(pointA, geoA)}
          </span>
          {pointA && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => resetPoint('a')}>
              Сбросить A
            </button>
          )}
          <span>
            <b>B:</b> {describePoint(pointB, geoB)}
          </span>
          {pointB && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => resetPoint('b')}>
              Сбросить B
            </button>
          )}
        </div>

        {geoError && (
          <small className="form-error" role="alert">
            {geoError}
          </small>
        )}
        {errors.points && <small className="form-error">{errors.points}</small>}

        {routing && <Spinner label="Строим маршрут..." />}
        {currentRoute && (
          <p className="route-summary" role="status">
            ≈ {formatDistance(currentRoute.distanceKm)}, ≈ {formatHours(currentRoute.durationHours)} ч в пути
            {currentRoute.approximate && (
              <span className="route-approx">
                {' '}
                — приблизительно: сервис маршрутов недоступен, показана прямая линия
              </span>
            )}
          </p>
        )}
      </div>

      {readonlyField('Город отправления', pointA && pointA.city ? pointA.city : '')}
      {readonlyField('Город назначения', pointB && pointB.city ? pointB.city : '')}
      {readonlyField('Расстояние, км', currentRoute ? String(currentRoute.distanceKm) : '')}
      {readonlyField(
        'Время в пути, ч',
        currentRoute && currentRoute.durationHours ? String(currentRoute.durationHours) : ''
      )}

      <label className="field">
        <span>Сложность</span>
        <select
          className="routes-select"
          name="difficulty"
          value={form.difficulty}
          onChange={handleChange}
          aria-invalid={Boolean(errors.difficulty)}
        >
          {DIFFICULTIES.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
        {errors.difficulty && <small className="form-error">{errors.difficulty}</small>}
      </label>

      <div className="route-countries form-wide">
        <label className="field">
          <span>
            Страны маршрута ({form.countries.length} из {L.COUNTRIES_MAX_COUNT}) — страны точек A и B добавляются
            сами, остальные: Enter или запятая
          </span>
          <input
            value={countryInput}
            onChange={handleCountryChange}
            onKeyDown={handleCountryKeyDown}
            placeholder="Например: Польша"
            aria-invalid={Boolean(errors.countries)}
          />
        </label>
        {form.countries.length > 0 && (
          <div className="route-tags">
            {form.countries.map((c) => (
              <span key={c} className="chip chip-tag">
                {c}
                <button
                  type="button"
                  className="chip-close"
                  aria-label={`Удалить страну «${c}»`}
                  onClick={() => removeCountry(c)}
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        )}
        {errors.countries && <small className="form-error">{errors.countries}</small>}
      </div>

      <div className="route-picker form-wide">
        {currentRoute ? (
          <NearbyPicker
            items={nearbyItems}
            loading={nearbyLoading}
            error={nearbyError}
            onRetry={() => setNearbyTick((n) => n + 1)}
            selectedIds={selectedIds}
            full={form.parkings.length >= L.PARKINGS_MAX_COUNT}
            onToggle={toggleParking}
            radius={radius}
            onRadius={setRadius}
            selectedCount={form.parkings.length}
          />
        ) : (
          <p className="field-hint">Стоянки вдоль трассы появятся после выбора точек A и B и построения маршрута.</p>
        )}

        {form.parkings.length > 0 && (
          <ol className="route-chosen">
            {form.parkings.map((p) => (
              <li key={p.id} className="chip chip-tag">
                <span>
                  {p.name}
                  <span className="route-chip-sub"> · {p.city}</span>
                </span>
                <button
                  type="button"
                  className="chip-close"
                  aria-label={`Убрать стоянку «${p.name}»`}
                  onClick={() => removeParking(p.id)}
                >
                  ✕
                </button>
              </li>
            ))}
          </ol>
        )}
        {errors.parkings && <small className="form-error">{errors.parkings}</small>}

        <details className="route-manual">
          <summary>Выбрать стоянки вручную из общего списка</summary>
          <ParkingPicker selected={form.parkings} onAdd={addParking} />
        </details>
      </div>

      {submitError && <p className="form-error">{submitError}</p>}

      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={submitting}>
          {submitting ? 'Сохранение...' : isEdit ? 'Сохранить' : 'Добавить'}
        </button>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          Отмена
        </button>
      </div>
    </form>
  );
}
