import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { fetchParkings, fetchParkingsMap, getErrorMessage } from '../api';
import { useAuth } from '../context/useAuth';
import useAsyncData from '../hooks/useAsyncData';
import useDocumentTitle from '../hooks/useDocumentTitle';
import useNotice from '../hooks/useNotice';
import useUrlParams from '../hooks/useUrlParams';
import useSyncedInput from '../hooks/useSyncedInput';
import ListLayout from '../components/ListLayout';
import StateView from '../components/StateView';
import Spinner from '../components/Spinner';
import ErrorBox from '../components/ErrorBox';
import EmptyState from '../components/EmptyState';
import Notification from '../components/Notification';
import Modal from '../components/Modal';
import ParkingForm from '../components/ParkingForm';
import UserLink from '../components/UserLink';
import YandexMap from '../components/YandexMap';
import { AMENITIES, PARKING_LIMITS, formatPrice, isCanceled } from '../utils/parkings';
import { canManageParkings } from '../utils/permissions';
import '../styles/parkings.css';
import '../styles/responsive.css';
import '../styles/map.css';

const SORT_OPTIONS = [
  { value: 'new', label: 'Сначала новые' },
  { value: 'old', label: 'Сначала старые' },
  { value: 'price_asc', label: 'Сначала дешевле' },
  { value: 'price_desc', label: 'Сначала дороже' },
];
const PAGE_SIZE = 9;
// Максимум маркеров, который отдаёт GET /api/parkings/map (backend/config/limits.js)
const MAP_LIMIT = 500;

// Фильтры, режим и номер страницы хранятся в адресной строке
const URL_DEFAULTS = {
  search: '',
  country: '',
  maxPrice: '',
  sort: 'new',
  hasShower: false,
  hasSecurity: false,
  hasCafe: false,
  view: 'list',
  page: 1,
};

// Макс. цена: пустая строка — фильтр выключен; допустимо число с точкой/запятой (до 2 знаков)
const normalizePrice = (value) => value.trim().replace(',', '.');
const isPriceValid = (value) =>
  value === '' || (/^\d{1,7}(\.\d{1,2})?$/.test(value) && Number(value) <= PARKING_LIMITS.PRICE_MAX);

// Режим «Карта»: маркеры из GET /api/parkings/map с учётом страны и удобств;
// по клику на маркер под картой появляется краткая карточка стоянки
function ParkingsMapView({ country, flags, refreshKey }) {
  // Результат последнего завершённого запроса; key — для какого набора фильтров он получен.
  // Пока key не совпал с текущим requestKey, идёт загрузка, а прежние маркеры остаются на карте
  const [result, setResult] = useState({ key: null, items: null, error: null });
  const [retry, setRetry] = useState(0);
  const [selectedId, setSelectedId] = useState(null);

  const requestKey = JSON.stringify([country, flags, retry, refreshKey]);

  // Защита от гонки: при новом запросе старый отменяется, устаревший ответ не применяется
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    fetchParkingsMap({ country, ...flags }, { signal: controller.signal })
      .then((res) => {
        if (!cancelled) setResult({ key: requestKey, items: res.data, error: null });
      })
      .catch((err) => {
        if (isCanceled(err) || cancelled) return;
        setResult((prev) => ({ key: requestKey, items: prev.items, error: getErrorMessage(err) }));
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [country, flags, requestKey]);

  const { items, error } = result;
  const loading = result.key !== requestKey;

  const markers = useMemo(
    () =>
      (items || []).map((p) => ({ id: p.id, lat: p.latitude, lng: p.longitude, title: p.name })),
    [items]
  );

  if (!loading && error) return <ErrorBox message={error} onRetry={() => setRetry((n) => n + 1)} />;
  if (items === null) return <Spinner />;

  // Если выбранная стоянка пропала после смены фильтров, карточка скрывается сама
  const selected = items.find((p) => p.id === selectedId) || null;

  return (
    <>
      <div className="stats" aria-live="polite">
        <span className="chip chip-strong">На карте: {items.length}</span>
        {items.length >= MAP_LIMIT && <span className="chip">показаны первые {MAP_LIMIT}</span>}
        {loading && <span className="chip">Обновление…</span>}
      </div>

      {items.length === 0 ? (
        <EmptyState>Стоянок с координатами не найдено</EmptyState>
      ) : (
        <>
          <YandexMap markers={markers} onMarkerClick={setSelectedId} />
          {selected && (
            <div className="card map-parking-card">
              <h3>{selected.name}</h3>
              <p className="parking-place">
                {selected.country}, {selected.city}
              </p>
              <p className="parking-price">{formatPrice(selected.pricePerNight)}</p>
              <div>
                <Link to={`/parkings/${selected.id}`} className="btn btn-primary btn-sm">
                  Открыть стоянку
                </Link>
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}

export default function ParkingsPage() {
  const { user } = useAuth();
  const isAdmin = canManageParkings(user);
  useDocumentTitle('Стоянки');

  const [params, updateParams] = useUrlParams(URL_DEFAULTS);
  const { search, country, page } = params;
  // Значения из адреса проверяем: неизвестная сортировка, режим или цена заменяются на обычные
  const sort = SORT_OPTIONS.some((o) => o.value === params.sort) ? params.sort : 'new';
  const view = params.view === 'map' ? 'map' : 'list';
  const maxPrice = isPriceValid(params.maxPrice) ? params.maxPrice : '';
  const flags = useMemo(
    () => ({ hasShower: params.hasShower, hasSecurity: params.hasSecurity, hasCafe: params.hasCafe }),
    [params.hasShower, params.hasSecurity, params.hasCafe]
  );

  const [formOpen, setFormOpen] = useState(false);
  const [mapRefresh, setMapRefresh] = useState(0);
  const { notice, notify, closeNotice } = useNotice();

  const [searchInput, onSearchChange] = useSyncedInput(
    search,
    useCallback((value) => updateParams({ search: value.trim() }), [updateParams])
  );
  const [priceInput, onPriceChange] = useSyncedInput(
    maxPrice,
    useCallback(
      (raw) => {
        // В адрес попадает только корректное значение цены
        const value = normalizePrice(raw);
        if (isPriceValid(value)) updateParams({ maxPrice: value });
      },
      [updateParams]
    )
  );
  const priceValid = isPriceValid(normalizePrice(priceInput));

  const query = useMemo(
    () => ({ search, country, ...flags, maxPrice, sort, page, limit: PAGE_SIZE }),
    [search, country, flags, maxPrice, sort, page]
  );

  const { data, loading, error, reload, refresh } = useAsyncData(
    (signal) => fetchParkings(query, { signal }).then((res) => res.data),
    query
  );
  const parkings = data ? data.items : [];
  const total = data ? data.total : 0;
  const totalPages = data ? data.totalPages : 1;
  const countries = data && data.countries ? data.countries : [];

  // Страница из адреса больше, чем есть на самом деле (старая ссылка, удалённые стоянки)
  useEffect(() => {
    if (!loading && !error && data && data.totalPages >= 1 && page > data.totalPages) {
      updateParams({ page: data.totalPages });
    }
  }, [loading, error, data, page, updateParams]);

  const handleSaved = () => {
    setFormOpen(false);
    notify('Стоянка добавлена', 'success');
    refresh();
    setMapRefresh((n) => n + 1);
  };

  // Если выбранной страны уже нет в списке (все её стоянки удалены), оставляем её в выпадающем списке
  const countryOptions = country && !countries.includes(country) ? [country, ...countries] : countries;

  const activeFilters = [
    search,
    country,
    maxPrice,
    sort !== 'new',
    flags.hasShower,
    flags.hasSecurity,
    flags.hasCafe,
  ].filter(Boolean).length;
  const resetFilters = () =>
    updateParams({
      search: '',
      country: '',
      maxPrice: '',
      sort: 'new',
      hasShower: false,
      hasSecurity: false,
      hasCafe: false,
    });

  const filters = (
    <>
      <label className="field">
        <span>Поиск</span>
        <input
          type="search"
          disabled={view === 'map'}
          value={searchInput}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Название, город, адрес, описание"
        />
      </label>

      <label className="field">
        <span>Страна</span>
        <select
          className="parkings-select"
          value={country}
          onChange={(e) => updateParams({ country: e.target.value })}
        >
          <option value="">Все страны</option>
          {countryOptions.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>

      <label className="field">
        <span>Макс. цена за ночь, €</span>
        <input
          type="text"
          inputMode="decimal"
          disabled={view === 'map'}
          value={priceInput}
          onChange={(e) => onPriceChange(e.target.value)}
          placeholder="Без ограничения"
          aria-invalid={!priceValid}
        />
        {!priceValid && (
          <small className="form-error">
            Число от 0 до {PARKING_LIMITS.PRICE_MAX}, не больше двух знаков после запятой
          </small>
        )}
      </label>

      <label className="field">
        <span>Сортировка</span>
        <select
          className="parkings-select"
          disabled={view === 'map'}
          value={sort}
          onChange={(e) => updateParams({ sort: e.target.value })}
        >
          {SORT_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>

      <fieldset className="filters-group">
        <legend>Удобства</legend>
        {AMENITIES.map((a) => (
          <label key={a.key} className="check">
            <input
              type="checkbox"
              checked={flags[a.key]}
              onChange={() => updateParams({ [a.key]: !flags[a.key] })}
            />
            <span>{a.label}</span>
          </label>
        ))}
      </fieldset>

      {view === 'map' && (
        <small className="field-hint">
          На карте работают фильтры страны и удобств; поиск, цена и сортировка действуют в режиме списка
        </small>
      )}
    </>
  );

  return (
    <section className="page module-page">
      <Notification notice={notice} onClose={closeNotice} />

      <div className="intro page-intro">
        <div>
          <h1>Стоянки</h1>
          <p>Места для ночёвки и отдыха в рейсе</p>
        </div>
        {isAdmin && (
          <button type="button" className="btn btn-primary" onClick={() => setFormOpen(true)}>
            Добавить стоянку
          </button>
        )}
      </div>

      <ListLayout filters={filters} activeCount={activeFilters} onReset={resetFilters} scrollable>
        <div className="view-toggle" role="group" aria-label="Режим отображения">
          <button
            type="button"
            className={view === 'list' ? 'view-toggle-btn active' : 'view-toggle-btn'}
            aria-pressed={view === 'list'}
            onClick={() => updateParams({ view: 'list' })}
          >
            Список
          </button>
          <button
            type="button"
            className={view === 'map' ? 'view-toggle-btn active' : 'view-toggle-btn'}
            aria-pressed={view === 'map'}
            onClick={() => updateParams({ view: 'map' }, { replace: false })}
          >
            Карта
          </button>
        </div>

        {view === 'map' ? (
          <ParkingsMapView country={country} flags={flags} refreshKey={mapRefresh} />
        ) : (
          <StateView
            loading={loading}
            error={error}
            onRetry={reload}
            isEmpty={parkings.length === 0}
            emptyText="Стоянок не найдено"
          >
            <div className="stats" aria-live="polite">
              <span className="chip chip-strong">Найдено: {total}</span>
            </div>

            <ul className="parking-grid">
              {parkings.map((p) => (
                <li key={p.id}>
                  {/* Карточка — не ссылка целиком: внутри есть ссылка на автора (вложенные ссылки недопустимы),
                      поэтому ссылка на стоянку «растянута» на всю карточку через .card-link::after */}
                  <div className="card parking-card card-linked">
                    <h3>
                      <Link to={`/parkings/${p.id}`} className="card-link">
                        {p.name}
                      </Link>
                    </h3>
                    <p className="parking-place">
                      {p.country}, {p.city}
                    </p>
                    <p className="parking-price">{formatPrice(p.pricePerNight)}</p>
                    <div className="parking-badges">
                      {AMENITIES.filter((a) => p[a.key]).map((a) => (
                        <span key={a.key} className="badge">
                          {a.label}
                        </span>
                      ))}
                    </div>
                    <p className="parking-meta">
                      Мест для фур: {p.capacity != null ? p.capacity : 'не указано'}
                    </p>
                    <small className="parking-meta">
                      Автор: {p.user ? <UserLink id={p.user.id}>{p.user.username}</UserLink> : 'неизвестен'}
                    </small>
                  </div>
                </li>
              ))}
            </ul>

            {totalPages > 1 && (
              <div className="pager" role="navigation" aria-label="Страницы списка">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={page <= 1}
                  onClick={() => updateParams({ page: page - 1 }, { replace: false })}
                >
                  ← Назад
                </button>
                <span className="pager-info">
                  Страница {page} из {totalPages}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={page >= totalPages}
                  onClick={() => updateParams({ page: page + 1 }, { replace: false })}
                >
                  Вперёд →
                </button>
              </div>
            )}
          </StateView>
        )}
      </ListLayout>

      {formOpen && (
        <Modal title="Новая стоянка" size="lg" onClose={() => setFormOpen(false)}>
          {({ requestClose, setDirty }) => (
            <ParkingForm onSaved={handleSaved} onCancel={requestClose} onDirtyChange={setDirty} />
          )}
        </Modal>
      )}
    </section>
  );
}
