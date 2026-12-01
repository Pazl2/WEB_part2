import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { fetchRoutes, getErrorMessage } from '../api';
import { useAuth } from '../context/useAuth';
import useDebounce from '../hooks/useDebounce';
import Spinner from '../components/Spinner';
import ErrorBox from '../components/ErrorBox';
import EmptyState from '../components/EmptyState';
import { isCanceled } from '../utils/parkings';
import DifficultyBadge from '../components/DifficultyBadge';
import { DIFFICULTIES, formatDistance, getRouteId } from '../utils/routes';
import '../styles/routes.css';
import '../styles/responsive.css';

const SORT_OPTIONS = [
  { value: 'new', label: 'Сначала новые' },
  { value: 'old', label: 'Сначала старые' },
  { value: 'short', label: 'Сначала короче' },
  { value: 'long', label: 'Сначала длиннее' },
];
const PAGE_SIZE = 9;
const EMPTY_META = { total: 0, totalPages: 1, countries: [] };

export default function RoutesPage() {
  const { token, logout, openAuth } = useAuth();
  const navigate = useNavigate();

  const [routes, setRoutes] = useState([]);
  const [meta, setMeta] = useState(EMPTY_META);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [retry, setRetry] = useState(0);

  const [search, setSearch] = useState('');
  const [country, setCountry] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [sort, setSort] = useState('new');
  const [pageState, setPageState] = useState({ key: '', page: 1 });

  const debouncedSearch = useDebounce(search, 500);

  // Номер страницы привязан к набору фильтров: при смене любого из них
  // страница сама становится первой
  const filtersKey = JSON.stringify([debouncedSearch, country, difficulty, sort]);
  const page = pageState.key === filtersKey ? pageState.page : 1;
  const goToPage = (next) => setPageState({ key: filtersKey, page: next });

  const query = useMemo(
    () => ({ search: debouncedSearch, country, difficulty, sort, page, limit: PAGE_SIZE }),
    [debouncedSearch, country, difficulty, sort, page]
  );

  // Загрузка списка. Защита от гонки: старый запрос отменяется (AbortController),
  // а флаг актуальности (isActual) не даёт применить устаревший ответ
  const load = useCallback(
    async (params, signal, isActual) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchRoutes(params, { signal });
        if (!isActual()) return;
        const { items, total, totalPages, countries } = res.data;
        setRoutes(items);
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
    document.title = 'Маршруты — EuroTruck';
  }, []);

  // Гость вместо перехода получает окно входа
  const handleAdd = () => {
    if (!token) {
      openAuth();
      return;
    }
    navigate('/routes/new');
  };

  // Если выбранной страны уже нет в списке, оставляем её в выпадающем списке
  const countryOptions =
    country && !meta.countries.includes(country) ? [country, ...meta.countries] : meta.countries;

  return (
    <section className="page module-page">
      <div className="intro routes-intro">
        <div>
          <h1>Маршруты</h1>
          <p>Проверенные маршруты рейсов с отметками стоянок</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={handleAdd}>
          Добавить маршрут
        </button>
      </div>

      <div className="card routes-filters">
        <label className="field routes-filter-wide">
          <span>Поиск</span>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Название, описание, города, автор"
          />
        </label>

        <label className="field">
          <span>Страна</span>
          <select className="routes-select" value={country} onChange={(e) => setCountry(e.target.value)}>
            <option value="">Все страны</option>
            {countryOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>Сложность</span>
          <select className="routes-select" value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
            <option value="">Любая</option>
            {DIFFICULTIES.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>Сортировка</span>
          <select className="routes-select" value={sort} onChange={(e) => setSort(e.target.value)}>
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {loading ? (
        <Spinner />
      ) : error ? (
        <ErrorBox message={error} onRetry={() => setRetry((n) => n + 1)} />
      ) : (
        <>
          <div className="stats" aria-live="polite">
            <span className="chip chip-strong">Найдено: {meta.total}</span>
          </div>

          {routes.length === 0 ? (
            <EmptyState>Маршрутов не найдено</EmptyState>
          ) : (
            <ul className="route-grid">
              {routes.map((r) => (
                <li key={getRouteId(r)}>
                  <Link to={`/routes/${getRouteId(r)}`} className="card route-card">
                    <div className="route-card-head">
                      <h3>{r.title}</h3>
                      <DifficultyBadge difficulty={r.difficulty} />
                    </div>
                    <p className="route-cities">
                      {r.fromCity} → {r.toCity}
                    </p>
                    <p className="route-distance">{formatDistance(r.distanceKm)}</p>
                    <div className="route-tags">
                      {(r.countries || []).map((c) => (
                        <span key={c} className="chip">
                          {c}
                        </span>
                      ))}
                    </div>
                    <p className="route-meta">Стоянок: {(r.parkings || []).length}</p>
                    <small className="route-meta">Автор: {r.user ? r.user.username : r.author || 'неизвестен'}</small>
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
