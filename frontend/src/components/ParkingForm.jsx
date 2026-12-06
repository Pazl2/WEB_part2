import { useState, useEffect, useMemo } from 'react';
import { createParking, updateParking, getErrorMessage } from '../api';
import { useAuth } from '../context/useAuth';
import YandexMap from './YandexMap';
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

// Границы координат (как в backend/config/limits.js: PARKING_LAT_MAX, PARKING_LNG_MAX)
const LAT_MAX = 90;
const LNG_MAX = 180;
// Пустой список маркеров: в форме карта только выбирает точку
const NO_MARKERS = [];

// Длина строки в символах (как на сервере: считаем кодовые точки, а не UTF-16)
const len = (s) => [...s.trim()].length;

// Координата из поля формы: пустая строка — не задана (value: null), допускается запятая.
// Возвращает { value } или { error }
function parseCoord(raw, label, max) {
  const text = raw.trim().replace(',', '.');
  if (text === '') return { value: null };
  if (!/^[+-]?\d{1,3}(\.\d{1,15})?$/.test(text)) return { error: `${label}: введите число` };
  const n = Number(text);
  if (n < -max || n > max) return { error: `${label}: от −${max} до ${max}` };
  return { value: n };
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
  required('country', 'Страна', L.COUNTRY_MAX);
  required('city', 'Город', L.CITY_MAX);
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

  // Координаты необязательны, но задаются только парой
  const lat = parseCoord(form.latitude, 'Широта', LAT_MAX);
  const lng = parseCoord(form.longitude, 'Долгота', LNG_MAX);
  if (lat.error) errors.latitude = lat.error;
  if (lng.error) errors.longitude = lng.error;
  if (!lat.error && !lng.error && (lat.value === null) !== (lng.value === null)) {
    const missing = lat.value === null ? 'latitude' : 'longitude';
    errors[missing] = 'Координаты задаются парой: заполните и широту, и долготу';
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
    latitude: parseCoord(form.latitude, 'Широта', LAT_MAX).value,
    longitude: parseCoord(form.longitude, 'Долгота', LNG_MAX).value,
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

  // Точка на карте: только если обе координаты заполнены и корректны
  const pickedPoint = useMemo(() => {
    const lat = parseCoord(form.latitude, 'Широта', LAT_MAX);
    const lng = parseCoord(form.longitude, 'Долгота', LNG_MAX);
    if (lat.error || lng.error || lat.value === null || lng.value === null) return null;
    return { lat: lat.value, lng: lng.value };
  }, [form.latitude, form.longitude]);

  // Клик по карте заполняет оба поля (карта уже округлила значения до 6 знаков)
  const handlePick = (lat, lng) => {
    setForm((prev) => ({ ...prev, latitude: String(lat), longitude: String(lng) }));
    setErrors((prev) => ({ ...prev, latitude: undefined, longitude: undefined }));
  };

  const handleClearCoords = () => {
    setForm((prev) => ({ ...prev, latitude: '', longitude: '' }));
    setErrors((prev) => ({ ...prev, latitude: undefined, longitude: undefined }));
  };

  // Текстовое поле с подписью <label> и сообщением об ошибке
  // wide — поле на всю ширину сетки формы
  const textField = (name, label, extra = {}, wide = false) => (
    <label className={wide ? 'field form-wide' : 'field'}>
      <span>{label}</span>
      <input name={name} value={form[name]} onChange={handleChange} aria-invalid={Boolean(errors[name])} {...extra} />
      {errors[name] && <small className="form-error">{errors[name]}</small>}
    </label>
  );

  return (
    <form className="form form-grid" onSubmit={handleSubmit} noValidate>
      {textField('name', 'Название', { placeholder: 'Например: Парковая зона у трассы E75' }, true)}

      {textField('country', 'Страна')}
      {textField('city', 'Город')}

      {textField('address', 'Адрес (необязательно)', {}, true)}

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

      {textField('latitude', `Широта (от −${LAT_MAX} до ${LAT_MAX}, необязательно)`, {
        inputMode: 'decimal',
        placeholder: '53.9',
      })}
      {textField('longitude', `Долгота (от −${LNG_MAX} до ${LNG_MAX}, необязательно)`, {
        inputMode: 'decimal',
        placeholder: '27.5667',
      })}

      <div className="form-wide parking-map-picker">
        <p className="field-hint">
          Координаты задаются парой. Кликните по карте, чтобы поставить маркер, или введите значения вручную.
        </p>
        <YandexMap markers={NO_MARKERS} pickedPoint={pickedPoint} onPick={handlePick} />
        <button type="button" className="btn btn-secondary btn-sm" onClick={handleClearCoords}>
          Сбросить координаты
        </button>
      </div>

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
