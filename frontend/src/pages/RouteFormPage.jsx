import { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { fetchRoute, fetchParkings, createRoute, updateRoute, getErrorMessage } from '../api';
import { useAuth } from '../context/useAuth';
import useDebounce from '../hooks/useDebounce';
import Spinner from '../components/Spinner';
import { isCanceled } from '../utils/parkings';
import {
  ROUTE_LIMITS as L,
  DIFFICULTIES,
  DEFAULT_DIFFICULTY,
  canModifyRoute,
  getRouteId,
} from '../utils/routes';
import '../styles/routes.css';

const EMPTY_FORM = {
  title: '',
  description: '',
  fromCity: '',
  toCity: '',
  distanceKm: '',
  difficulty: DEFAULT_DIFFICULTY,
  countries: [],
  parkings: [], // выбранные стоянки: [{ id, name, city, country }], порядок = порядок добавления
};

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

// Клиентская валидация: те же правила и числа, что в backend/utils/routeInput.js.
// Возвращает объект { поле: текст ошибки }; пустой объект — форма корректна.
function validate(form) {
  const errors = {};

  const required = (key, label, max) => {
    if (!form[key].trim()) errors[key] = `Поле «${label}» обязательно`;
    else if (len(form[key]) > max) errors[key] = `Максимум ${max} символов`;
  };

  required('title', 'Название', L.TITLE_MAX);
  required('description', 'Описание', L.DESCRIPTION_MAX);
  required('fromCity', 'Город отправления', L.CITY_MAX);
  required('toCity', 'Город назначения', L.CITY_MAX);

  const distance = form.distanceKm.trim().replace(',', '.');
  if (distance === '') {
    errors.distanceKm = 'Поле «Расстояние» обязательно';
  } else if (!/^\d{1,6}(\.\d{1,2})?$/.test(distance)) {
    errors.distanceKm = 'Введите число (километры), не больше двух знаков после запятой';
  } else if (Number(distance) < L.DISTANCE_MIN || Number(distance) > L.DISTANCE_MAX) {
    errors.distanceKm = `Расстояние: от ${L.DISTANCE_MIN} до ${L.DISTANCE_MAX} км`;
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

// Поля формы -> тело запроса к API
function toPayload(form) {
  return {
    title: form.title.trim(),
    description: form.description.trim(),
    fromCity: form.fromCity.trim(),
    toCity: form.toCity.trim(),
    distanceKm: Number(form.distanceKm.trim().replace(',', '.')),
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
    fromCity: route.fromCity,
    toCity: route.toCity,
    distanceKm: String(route.distanceKm),
    difficulty: DIFFICULTIES.includes(route.difficulty) ? route.difficulty : DEFAULT_DIFFICULTY,
    countries: [...(route.countries || [])],
    parkings: (route.parkings || []).map((p) => ({ id: p.id, name: p.name, city: p.city, country: p.country })),
  };
}

// Выбор стоянок из существующих: загрузка fetchParkings({ limit: 50 }) с поиском по названию
function ParkingPicker({ selected, onAdd, onRemove, error }) {
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 400);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [retry, setRetry] = useState(0);

  const full = selected.length >= L.PARKINGS_MAX_COUNT;
  const selectedIds = new Set(selected.map((p) => p.id));

  const load = useCallback(async (text, signal, isActual) => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetchParkings({ search: text, limit: 50 }, { signal });
      if (!isActual()) return;
      setItems(res.data.items);
    } catch (err) {
      if (isCanceled(err) || !isActual()) return;
      setLoadError(getErrorMessage(err));
    } finally {
      if (isActual()) setLoading(false);
    }
  }, []);

  // Защита от гонки: при новом поиске старый запрос отменяется, устаревший ответ не применяется
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    load(debouncedSearch, controller.signal, () => !cancelled);
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [debouncedSearch, load, retry]);

  return (
    <div className="route-picker">
      <span className="route-label">
        Стоянки на маршруте ({selected.length} из {L.PARKINGS_MAX_COUNT})
      </span>

      {selected.length > 0 ? (
        <ol className="route-chosen">
          {selected.map((p) => (
            <li key={p.id} className="chip chip-tag">
              <span>
                {p.name}
                <span className="route-chip-sub"> · {p.city}</span>
              </span>
              <button
                type="button"
                className="chip-close"
                aria-label={`Убрать стоянку «${p.name}»`}
                onClick={() => onRemove(p.id)}
              >
                ✕
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="field-hint">Стоянки не выбраны. Порядок стоянок — порядок добавления.</p>
      )}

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
        <div className="error-box">
          <p>{loadError}</p>
          <button type="button" className="btn btn-danger btn-sm" onClick={() => setRetry((n) => n + 1)}>
            Повторить
          </button>
        </div>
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

// Сама форма. Родитель задаёт key, поэтому при смене режима состояние создаётся заново
function RouteForm({ id, initial }) {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const isEdit = Boolean(id);

  const [form, setForm] = useState(initial);
  const [countryInput, setCountryInput] = useState('');
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const clearError = (name) => setErrors((prev) => (prev[name] ? { ...prev, [name]: undefined } : prev));

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
    clearError(name);
  };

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

  const addParking = (parking) => {
    setForm((prev) =>
      prev.parkings.some((p) => p.id === parking.id) || prev.parkings.length >= L.PARKINGS_MAX_COUNT
        ? prev
        : { ...prev, parkings: [...prev.parkings, parking] }
    );
    clearError('parkings');
  };

  const removeParking = (parkingId) => {
    setForm((prev) => ({ ...prev, parkings: prev.parkings.filter((p) => p.id !== parkingId) }));
    clearError('parkings');
  };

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

    const found = validate(current);
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setSubmitting(true);
    try {
      const payload = toPayload(current);
      const res = isEdit ? await updateRoute(id, payload) : await createRoute(payload);
      navigate(`/routes/${getRouteId(res.data)}`);
    } catch (err) {
      // 401 — токен недействителен, выходим; остальные ошибки (в том числе
      // «Стоянки с id … не найдены») показываем под формой
      if (err.response && err.response.status === 401) logout();
      setSubmitError(getErrorMessage(err));
      setSubmitting(false);
    }
  };

  // Текстовое поле с подписью <label> и сообщением об ошибке
  const textField = (name, label, extra = {}) => (
    <label className="field">
      <span>{label}</span>
      <input name={name} value={form[name]} onChange={handleChange} aria-invalid={Boolean(errors[name])} {...extra} />
      {errors[name] && <small className="form-error">{errors[name]}</small>}
    </label>
  );

  return (
    <section className="page">
      <div className="intro">
        <h1>{isEdit ? `Редактирование маршрута №${id}` : 'Новый маршрут'}</h1>
      </div>

      <form className="card form" onSubmit={handleSubmit} noValidate>
        {textField('title', 'Название', { placeholder: 'Например: Минск — Берлин через Варшаву' })}

        <label className="field">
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

        <div className="route-form-row">
          {textField('fromCity', 'Город отправления')}
          {textField('toCity', 'Город назначения')}
        </div>

        <div className="route-form-row">
          {textField('distanceKm', `Расстояние, км (${L.DISTANCE_MIN}–${L.DISTANCE_MAX})`, { inputMode: 'decimal' })}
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
        </div>

        <div className="route-countries">
          <label className="field">
            <span>
              Страны маршрута ({form.countries.length} из {L.COUNTRIES_MAX_COUNT}) — Enter или запятая добавляет
            </span>
            <input
              value={countryInput}
              onChange={handleCountryChange}
              onKeyDown={handleCountryKeyDown}
              placeholder="Например: Беларусь"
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

        <ParkingPicker selected={form.parkings} onAdd={addParking} onRemove={removeParking} error={errors.parkings} />

        {submitError && <p className="form-error">{submitError}</p>}

        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Сохранение...' : isEdit ? 'Сохранить' : 'Добавить'}
          </button>
          <Link to={isEdit ? `/routes/${id}` : '/routes'} className="btn btn-secondary">
            Отмена
          </Link>
        </div>
      </form>
    </section>
  );
}

// Один компонент для создания (/routes/new) и редактирования (/routes/:id/edit)
export default function RouteFormPage() {
  const { id } = useParams();
  const { token, user, logout, openAuth } = useAuth();
  const isEdit = Boolean(id);

  const [route, setRoute] = useState(null);
  const [loading, setLoading] = useState(isEdit);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState(null);
  const [retry, setRetry] = useState(0);

  // Загрузка маршрута для предзаполнения формы (только при редактировании)
  const load = useCallback(
    async (signal, isActual) => {
      setLoading(true);
      setError(null);
      setNotFound(false);
      try {
        const res = await fetchRoute(id, { signal });
        if (!isActual()) return;
        setRoute(res.data);
      } catch (err) {
        if (isCanceled(err) || !isActual()) return;
        setRoute(null);
        if (err.response && err.response.status === 401) logout();
        if (err.response && err.response.status === 404) setNotFound(true);
        else setError(getErrorMessage(err));
      } finally {
        if (isActual()) setLoading(false);
      }
    },
    [id, logout]
  );

  useEffect(() => {
    if (!isEdit) return undefined;
    const controller = new AbortController();
    let cancelled = false;
    load(controller.signal, () => !cancelled);
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [isEdit, load, retry]);

  useEffect(() => {
    document.title = isEdit ? 'Редактирование маршрута' : 'Новый маршрут';
  }, [isEdit]);

  const backLink = (
    <div>
      <Link to={isEdit ? `/routes/${id}` : '/routes'} className="btn btn-secondary btn-sm">
        ← Назад
      </Link>
    </div>
  );

  // Гость не может ни создавать, ни редактировать
  if (!token) {
    return (
      <section className="page">
        <div className="card empty">
          <p>Чтобы {isEdit ? 'редактировать' : 'добавить'} маршрут, нужно войти в аккаунт</p>
          <button type="button" className="btn btn-primary" onClick={openAuth}>
            Войти
          </button>
        </div>
        {backLink}
      </section>
    );
  }

  // Пока маршрут не загружен (или остался от другого id) — показываем спиннер
  const stale = !route || String(getRouteId(route)) !== String(id);
  if (isEdit && (loading || (stale && !error && !notFound))) {
    return (
      <section className="page">
        <Spinner />
      </section>
    );
  }

  if (isEdit && notFound) {
    return (
      <section className="page">
        <div className="card empty">Маршрут не найден</div>
        {backLink}
      </section>
    );
  }

  if (isEdit && (error || !route)) {
    return (
      <section className="page">
        <div className="error-box">
          <p>{error || 'Не удалось загрузить маршрут'}</p>
          <button type="button" className="btn btn-danger" onClick={() => setRetry((n) => n + 1)}>
            Повторить
          </button>
        </div>
        {backLink}
      </section>
    );
  }

  // Не автор и не admin: форму не показываем (сервер проверяет то же самое)
  if (isEdit && !canModifyRoute(user, route)) {
    return (
      <section className="page">
        <div className="error-box">
          <p>Нет прав: редактировать маршрут может только его автор или админ</p>
        </div>
        {backLink}
      </section>
    );
  }

  return <RouteForm key={isEdit ? `edit-${id}` : 'new'} id={id} initial={isEdit ? toForm(route) : EMPTY_FORM} />;
}
