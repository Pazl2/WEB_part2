import { useState, useEffect, useMemo } from 'react';
import { createParking, updateParking, getErrorMessage } from '../api';
import { useAuth } from '../context/useAuth';
import useReverseGeocode from '../hooks/useReverseGeocode';
import MapView from './MapView';
import PlaceSearch from './PlaceSearch';
import { AMENITIES, PARKING_LIMITS as L } from '../utils/parkings';
import '../styles/parkings.css';
import '../styles/responsive.css';

const EMPTY_FORM = {
  name: '',
  country: '',
  city: '',
  address: '',
  description: '',
  pricePerNight: '0',
  capacity: '',
  hasShower: false,
  hasSecurity: false,
  hasCafe: false,
  latitude: '',
  longitude: '',
};

// Пустой список маркеров: в форме карта только выбирает точку
const NO_MARKERS = [];
// Масштаб карты после выбора места в поиске
const SEARCH_ZOOM = 13;

// Длина строки в символах (как на сервере: считаем кодовые точки, а не UTF-16)
const len = (s) => [...s.trim()].length;

// Округление координаты до 6 знаков (как на сервере)
const round6 = (n) => Math.round(n * 1e6) / 1e6;

// Обрезка строки до max символов (кодовых точек) — адрес из OpenStreetMap бывает очень длинным
const cut = (text, max) => [...text].slice(0, max).join('');

// Выбранное место (результат поиска или обратного геокодирования) -> поля формы.
// Адрес — «улица, город», а если улицы нет, то полное название места.
function placeToFields(place) {
  const country = cut(place.country || '', L.COUNTRY_MAX);
  const city = cut(place.city || place.country || '', L.CITY_MAX);
  const address = cut(place.street ? `${place.street}, ${city}` : place.displayName || '', L.ADDRESS_MAX);
  return {
    latitude: String(round6(place.lat)),
    longitude: String(round6(place.lng)),
    country,
    city,
    address,
  };
}

// Клиентская валидация: те же правила и числа, что в backend/utils/parkingInput.js.
// Возвращает объект { поле: текст ошибки }; пустой объект — форма корректна.
function validate(form) {
  const errors = {};

  const required = (key, label, max) => {
    if (!form[key].trim()) errors[key] = `Поле «${label}» обязательно`;
    else if (len(form[key]) > max) errors[key] = `Максимум ${max} символов`;
  };
  const optional = (key, max) => {
    if (len(form[key]) > max) errors[key] = `Максимум ${max} символов`;
  };

  required('name', 'Название', L.NAME_MAX);
  optional('address', L.ADDRESS_MAX);
  optional('description', L.DESCRIPTION_MAX);

  const price = form.pricePerNight.trim().replace(',', '.');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(price)) {
    errors.pricePerNight = 'Введите число (0 — бесплатно), не больше двух знаков после запятой';
  } else if (Number(price) > L.PRICE_MAX) {
    errors.pricePerNight = `Цена за ночь: от 0 до ${L.PRICE_MAX} €`;
  }

  const capacity = form.capacity.trim();
  if (capacity !== '') {
    if (!/^\d{1,5}$/.test(capacity)) {
      errors.capacity = 'Число мест должно быть целым числом';
    } else if (Number(capacity) < L.CAPACITY_MIN || Number(capacity) > L.CAPACITY_MAX) {
      errors.capacity = `Число мест: от ${L.CAPACITY_MIN} до ${L.CAPACITY_MAX}`;
    }
  }

  // Место обязательно: выбирается поиском или кликом по карте, страна и город заполняются сами
  if (form.latitude === '' || form.longitude === '' || !form.country.trim() || !form.city.trim()) {
    errors.place = 'Выберите место стоянки: найдите его через поиск или кликните по карте';
  }

  return errors;
}

// Поля формы -> тело запроса к API
function toPayload(form) {
  return {
    name: form.name.trim(),
    country: form.country.trim(),
    city: form.city.trim(),
    address: form.address.trim(),
    description: form.description.trim(),
    pricePerNight: Number(form.pricePerNight.trim().replace(',', '.')),
    capacity: form.capacity.trim() === '' ? null : Number(form.capacity.trim()),
    hasShower: form.hasShower,
    hasSecurity: form.hasSecurity,
    hasCafe: form.hasCafe,
    latitude: Number(form.latitude),
    longitude: Number(form.longitude),
  };
}

// Ответ API -> значения полей формы (для редактирования)
function toForm(parking) {
  return {
    name: parking.name,
    country: parking.country,
    city: parking.city,
    address: parking.address || '',
    description: parking.description || '',
    pricePerNight: String(parking.pricePerNight),
    capacity: parking.capacity != null ? String(parking.capacity) : '',
    hasShower: Boolean(parking.hasShower),
    hasSecurity: Boolean(parking.hasSecurity),
    hasCafe: Boolean(parking.hasCafe),
    latitude: parking.latitude != null ? String(parking.latitude) : '',
    longitude: parking.longitude != null ? String(parking.longitude) : '',
  };
}

// Форма стоянки для модального окна: создание (parking не передан) и редактирование.
// Сама отправляет запрос; после успеха вызывает onSaved(сохранённая стоянка).
//   onCancel        — кнопка «Отмена» (модальное окно спрашивает подтверждение при изменениях)
//   onDirtyChange   — сообщает окну, есть ли несохранённые изменения
export default function ParkingForm({ parking = null, onSaved, onCancel, onDirtyChange }) {
  const { logout } = useAuth();
  const isEdit = Boolean(parking);

  // Начальные значения считаются один раз: форма живёт, пока открыто окно
  const [initial] = useState(() => (parking ? toForm(parking) : EMPTY_FORM));
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  // Точка, адрес которой ещё определяется (маркер показывается сразу), и перемещение карты
  const [pending, setPending] = useState(null);
  const [focus, setFocus] = useState(null);
  const { resolve, busy: geocoding, error: geocodeError, clearError } = useReverseGeocode();

  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  useEffect(() => {
    if (onDirtyChange) onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
    // Ошибка поля исчезает, как только пользователь начал его исправлять
    setErrors((prev) => (prev[name] ? { ...prev, [name]: undefined } : prev));
  };

  const handleFlag = (e) => {
    const { name, checked } = e.target;
    setForm((prev) => ({ ...prev, [name]: checked }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;

    const found = validate(form);
    setErrors(found);
    setSubmitError(null);
    if (Object.keys(found).length > 0) return;

    setSubmitting(true);
    try {
      const payload = toPayload(form);
      const res = isEdit ? await updateParking(parking.id, payload) : await createParking(payload);
      onSaved(res.data);
    } catch (err) {
      // 401 — токен недействителен, выходим; остальные ошибки показываем под формой
      if (err.response && err.response.status === 401) logout();
      setSubmitError(getErrorMessage(err));
      setSubmitting(false);
    }
  };

  // Подставляет выбранное место в форму: координаты, адрес, страна и город (только для чтения)
  const applyPlace = (place) => {
    setForm((prev) => ({ ...prev, ...placeToFields(place) }));
    setErrors((prev) => ({ ...prev, place: undefined }));
    clearError();
  };

  // Место выбрано в результатах поиска: карта перемещается к нему
  const handleSelectPlace = async (place) => {
    let full = place;
    // У некоторых результатов (например, у целой страны) нет страны или города — уточняем по координатам
    if (!place.country) {
      full = await resolve(place.lat, place.lng);
      if (!full) return;
    }
    applyPlace(full);
    setFocus((prev) => ({ lat: full.lat, lng: full.lng, zoom: SEARCH_ZOOM, key: (prev ? prev.key : 0) + 1 }));
  };

  // Клик по карте: маркер появляется сразу, адрес определяется в фоне (Nominatim, не чаще раза в секунду).
  // Если адрес определить не удалось (море, пустыня), прежнее место остаётся, ошибка показывается под картой
  const handlePick = async (lat, lng) => {
    setPending({ lat, lng });
    const place = await resolve(lat, lng);
    setPending((prev) => (prev && prev.lat === lat && prev.lng === lng ? null : prev));
    if (place) applyPlace(place);
  };

  // Маркер выбранной точки: ещё не подтверждённая кликом или сохранённая в форме
  const pickedPoints = useMemo(() => {
    if (pending) return [pending];
    if (form.latitude === '' || form.longitude === '') return [];
    return [{ lat: Number(form.latitude), lng: Number(form.longitude) }];
  }, [pending, form.latitude, form.longitude]);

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
  const readonlyField = (name, label, wide = false) => (
    <label className={wide ? 'field form-wide' : 'field'}>
      <span>{label}</span>
      <input name={name} value={form[name]} readOnly placeholder="Заполнится после выбора места" />
      {errors[name] && <small className="form-error">{errors[name]}</small>}
    </label>
  );

  return (
    <form className="form form-grid" onSubmit={handleSubmit} noValidate>
      {textField('name', 'Название', { placeholder: 'Например: Парковая зона у трассы E75' }, true)}

      <div className="form-wide place-block">
        <PlaceSearch label="Место стоянки" onSelect={handleSelectPlace} />
        <MapView pickedPoints={pickedPoints} onPick={handlePick} fitToData={false} focus={focus} markers={NO_MARKERS} />
        {geocoding && (
          <small className="field-hint" role="status">
            Определяем адрес…
          </small>
        )}
        {geocodeError && (
          <small className="form-error" role="alert">
            {geocodeError}
          </small>
        )}
        {errors.place && <small className="form-error">{errors.place}</small>}
        <small className="field-hint">
          Маркер можно переставить: кликните по карте в другом месте. Адрес, страна, город и координаты
          заполняются автоматически и вручную не редактируются.
        </small>
      </div>

      {readonlyField('country', 'Страна')}
      {readonlyField('city', 'Город')}
      {readonlyField('address', 'Адрес', true)}
      {readonlyField('latitude', 'Широта')}
      {readonlyField('longitude', 'Долгота')}

      <label className="field form-wide">
        <span>Описание (необязательно)</span>
        <textarea
          name="description"
          value={form.description}
          onChange={handleChange}
          rows={4}
          aria-invalid={Boolean(errors.description)}
        />
        <small className="field-hint">
          {len(form.description)} / {L.DESCRIPTION_MAX}
        </small>
        {errors.description && <small className="form-error">{errors.description}</small>}
      </label>

      {textField('pricePerNight', 'Цена за ночь, € (0 — бесплатно)', { inputMode: 'decimal' })}
      {textField('capacity', `Мест для фур (${L.CAPACITY_MIN}–${L.CAPACITY_MAX}, необязательно)`, {
        inputMode: 'numeric',
      })}

      <div className="parkings-checks form-wide">
        {AMENITIES.map((a) => (
          <label key={a.key} className="check">
            <input type="checkbox" name={a.key} checked={form[a.key]} onChange={handleFlag} />
            <span>{a.label}</span>
          </label>
        ))}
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
