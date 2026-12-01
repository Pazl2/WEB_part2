import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { fetchParkings, fetchParkingsMap, getErrorMessage } from '../api';
import { useAuth } from '../context/useAuth';
import useDebounce from '../hooks/useDebounce';
import Spinner from '../components/Spinner';
import ErrorBox from '../components/ErrorBox';
import EmptyState from '../components/EmptyState';
import YandexMap from '../components/YandexMap';
import { AMENITIES, PARKING_LIMITS, formatPrice, isCanceled } from '../utils/parkings';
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
const EMPTY_META = { total: 0, totalPages: 1, countries: [] };
// Максимум маркеров, который отдаёт GET /api/parkings/map (backend/config/limits.js)
const MAP_LIMIT = 500;

// Макс. цена: пустая строка — фильтр выключен; допустимо число с точкой/запятой (до 2 знаков)
const normalizePrice = (value) => value.trim().replace(',', '.');
const isPriceValid = (value) =>
  value === '' || (/^\d{1,7}(\.\d{1,2})?$/.test(value) && Number(value) <= PARKING_LIMITS.PRICE_MAX);

// Режим «Карта»: маркеры из GET /api/parkings/map с учётом страны и удобств;
// по клику на маркер под картой появляется краткая карточка стоянки
function ParkingsMapView({ country, flags }) {
  // Результат последнего завершённого запроса; key — для какого набора фильтров он получен.
  // Пока key не совпал с текущим requestKey, идёт загрузка, а прежние маркеры остаются на карте
  const [result, setResult] = useState({ key: null, items: null, error: null });
  const [retry, setRetry] = useState(0);
  const [selectedId, setSelectedId] = useState(null);

  const requestKey = JSON.stringify([country, flags, retry]);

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
  const { token, logout, openAuth } = useAuth();
  const navigate = useNavigate();

  const [parkings, setParkings] = useState([]);
  const [meta, setMeta] = useState(EMPTY_META);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [retry, setRetry] = useState(0);

  const [search, setSearch] = useState('');
  const [country, setCountry] = useState('');
  const [flags, setFlags] = useState({ hasShower: false, hasSecurity: false, hasCafe: false });
  const [maxPriceInput, setMaxPriceInput] = useState('');
  const [sort, setSort] = useState('new');
  const [pageState, setPageState] = useState({ key: '', page: 1 });
  const [view, setView] = useState('list'); // 'list' | 'map'

  const debouncedSearch = useDebounce(search, 500);
  const debouncedPrice = useDebounce(normalizePrice(maxPriceInput), 500);
  const priceValid = isPriceValid(normalizePrice(maxPriceInput));
  // В запрос уходит только корректное значение цены
  const maxPrice = isPriceValid(debouncedPrice) ? debouncedPrice : '';

  // Номер страницы привязан к набору фильтров: при смене любого из них
  // страница сама становится первой (как в PostList)
  const filtersKey = JSON.stringify([debouncedSearch, country, flags, maxPrice, sort]);
  const page = pageState.key === filtersKey ? pageState.page : 1;
  const goToPage = (next) => setPageState({ key: filtersKey, page: next });

  const query = useMemo(
    () => ({
      search: debouncedSearch,
      country,
      ...flags,
      maxPrice,
      sort,
      page,
      limit: PAGE_SIZE,
    }),
    [debouncedSearch, country, flags, maxPrice, sort, page]
  );

  // Загрузка списка. Защита от гонки: при новом запросе старый отменяется (AbortController),
  // а флаг актуальности (isActual) не даёт применить устаревший ответ
  const load = useCallback(
    async (params, signal, isActual) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchParkings(params, { signal });
        if (!isActual()) return;
        const { items, total, totalPages, countries } = res.data;
        setParkings(items);
        setMeta({ total, totalPages, countries: countries || [] });
      } catch (err) {
        if (isCanceled(err) || !isActual()) return;
        // 401 — токен недействителен, выходим из аккаунта
        if (err.response && err.response.status === 401) logout();
        setError(getErrorMessage(err));
      } finally {
        if (isActual()) setLoading(false);
      }
    },
    [logout]
  );

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    load(query, controller.signal, () => !cancelled);
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [query, load, retry]);

  useEffect(() => {
    document.title = 'Стоянки — EuroTruck';
  }, []);

  const toggleFlag = (key) => setFlags((prev) => ({ ...prev, [key]: !prev[key] }));

  // Гость вместо перехода получает окно входа
  const handleAdd = () => {
    if (!token) {
      openAuth();
      return;
    }
    navigate('/parkings/new');
  };

  // Если выбранной страны уже нет в списке (все её стоянки удалены), оставляем её в выпадающем списке
  const countryOptions =
    country && !meta.countries.includes(country) ? [country, ...meta.countries] : meta.countries;

  return (
    <section className="page module-page">
      <div className="intro parkings-intro">
        <div>
          <h1>Стоянки</h1>
          <p>Места для ночёвки и отдыха в рейсе</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={handleAdd}>
          Добавить стоянку
        </button>
      </div>

      <div className="view-toggle" role="group" aria-label="Режим отображения">
        <button
          type="button"
          className={view === 'list' ? 'view-toggle-btn active' : 'view-toggle-btn'}
          aria-pressed={view === 'list'}
          onClick={() => setView('list')}
        >
          Список
        </button>
        <button
          type="button"
          className={view === 'map' ? 'view-toggle-btn active' : 'view-toggle-btn'}
          aria-pressed={view === 'map'}
          onClick={() => setView('map')}
        >
          Карта
        </button>
      </div>

      <div className="card parkings-filters">
        <label className="field parkings-filter-wide">
          <span>Поиск</span>
          <input
            type="search"
            disabled={view === 'map'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Название, город, адрес, описание"
          />
        </label>

        <label className="field">
          <span>Страна</span>
          <select className="parkings-select" value={country} onChange={(e) => setCountry(e.target.value)}>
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
            value={maxPriceInput}
            onChange={(e) => setMaxPriceInput(e.target.value)}
            placeholder="Без ограничения"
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
            onChange={(e) => setSort(e.target.value)}
          >
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        <div className="parkings-checks parkings-filter-wide">
          {AMENITIES.map((a) => (
            <label key={a.key} className="check">
              <input type="checkbox" checked={flags[a.key]} onChange={() => toggleFlag(a.key)} />
              <span>{a.label}</span>
            </label>
          ))}
        </div>

        {view === 'map' && (
          <small className="field-hint parkings-filter-wide">
            На карте работают фильтры страны и удобств; поиск, цена и сортировка действуют в режиме списка
          </small>
        )}
      </div>

      {view === 'map' ? (
        <ParkingsMapView country={country} flags={flags} />
      ) : loading ? (
        <Spinner />
      ) : error ? (
        <ErrorBox message={error} onRetry={() => setRetry((n) => n + 1)} />
      ) : (
        <>
          <div className="stats" aria-live="polite">
            <span className="chip chip-strong">Найдено: {meta.total}</span>
          </div>

          {parkings.length === 0 ? (
            <EmptyState>Стоянок не найдено</EmptyState>
          ) : (
            <ul className="parking-grid">
              {parkings.map((p) => (
                <li key={p.id}>
                  <Link to={`/parkings/${p.id}`} className="card parking-card">
                    <h3>{p.name}</h3>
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
                    <small className="parking-meta">Автор: {p.user ? p.user.username : 'неизвестен'}</small>
                  </Link>
                </li>
              ))}
            </ul>
          )}

          {meta.totalPages > 1 && (
            <div className="pager" role="navigation" aria-label="Страницы списка">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={page <= 1}
                onClick={() => goToPage(page - 1)}
              >
                ← Назад
              </button>
              <span className="pager-info">
                Страница {page} из {meta.totalPages}
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={page >= meta.totalPages}
                onClick={() => goToPage(page + 1)}
              >
                Вперёд →
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
