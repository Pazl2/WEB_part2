import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { fetchRoutes } from '../api';
import { useAuth } from '../context/useAuth';
import useAsyncData from '../hooks/useAsyncData';
import useDocumentTitle from '../hooks/useDocumentTitle';
import useNotice from '../hooks/useNotice';
import useUrlParams from '../hooks/useUrlParams';
import useSyncedInput from '../hooks/useSyncedInput';
import ListLayout from '../components/ListLayout';
import StateView from '../components/StateView';
import Notification from '../components/Notification';
import Modal from '../components/Modal';
import RouteForm from '../components/RouteForm';
import UserLink from '../components/UserLink';
import DifficultyBadge from '../components/DifficultyBadge';
import { DIFFICULTIES, formatDistance, getRouteId } from '../utils/routes';
import { canManageRoutes } from '../utils/permissions';
import '../styles/routes.css';
import '../styles/responsive.css';

const SORT_OPTIONS = [
  { value: 'new', label: 'Сначала новые' },
  { value: 'old', label: 'Сначала старые' },
  { value: 'short', label: 'Сначала короче' },
  { value: 'long', label: 'Сначала длиннее' },
];
const PAGE_SIZE = 9;

// Фильтры и номер страницы хранятся в адресной строке
const URL_DEFAULTS = { search: '', country: '', difficulty: '', sort: 'new', page: 1 };

export default function RoutesPage() {
  const { user } = useAuth();
  const isAdmin = canManageRoutes(user);
  useDocumentTitle('Маршруты');

  const [params, updateParams] = useUrlParams(URL_DEFAULTS);
  const { search, country, page } = params;
  // Значения из адреса проверяем: неизвестная сортировка или сложность заменяются на «любая» / «новые»
  const sort = SORT_OPTIONS.some((o) => o.value === params.sort) ? params.sort : 'new';
  const difficulty = DIFFICULTIES.includes(params.difficulty) ? params.difficulty : '';

  const [formOpen, setFormOpen] = useState(false);
  const { notice, notify, closeNotice } = useNotice();

  const [searchInput, onSearchChange] = useSyncedInput(
    search,
    useCallback((value) => updateParams({ search: value.trim() }), [updateParams])
  );

  const query = useMemo(
    () => ({ search, country, difficulty, sort, page, limit: PAGE_SIZE }),
    [search, country, difficulty, sort, page]
  );

  const { data, loading, error, reload, refresh } = useAsyncData(
    (signal) => fetchRoutes(query, { signal }).then((res) => res.data),
    query
  );
  const routes = data ? data.items : [];
  const total = data ? data.total : 0;
  const totalPages = data ? data.totalPages : 1;
  const countries = data && data.countries ? data.countries : [];

  // Страница из адреса больше, чем есть на самом деле (старая ссылка, удалённые маршруты)
  useEffect(() => {
    if (!loading && !error && data && data.totalPages >= 1 && page > data.totalPages) {
      updateParams({ page: data.totalPages });
    }
  }, [loading, error, data, page, updateParams]);

  // Маршрут сохранён: окно закрывается, список обновляется, показывается уведомление
  const handleSaved = () => {
    setFormOpen(false);
    notify('Маршрут добавлен', 'success');
    refresh();
  };

  // Если выбранной страны уже нет в списке, оставляем её в выпадающем списке
  const countryOptions = country && !countries.includes(country) ? [country, ...countries] : countries;

  const activeFilters = [search, country, difficulty, sort !== 'new'].filter(Boolean).length;
  const resetFilters = () => updateParams({ search: '', country: '', difficulty: '', sort: 'new' });

  const filters = (
    <>
      <label className="field">
        <span>Поиск</span>
        <input
          type="search"
          value={searchInput}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Название, описание, города, автор"
        />
      </label>

      <label className="field">
        <span>Страна</span>
        <select className="routes-select" value={country} onChange={(e) => updateParams({ country: e.target.value })}>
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
        <select
          className="routes-select"
          value={difficulty}
          onChange={(e) => updateParams({ difficulty: e.target.value })}
        >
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
        <select className="routes-select" value={sort} onChange={(e) => updateParams({ sort: e.target.value })}>
          {SORT_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    </>
  );

  return (
    <section className="page module-page">
      <Notification notice={notice} onClose={closeNotice} />

      <div className="intro page-intro">
        <div>
          <h1>Маршруты</h1>
          <p>Проверенные маршруты рейсов с отметками стоянок</p>
        </div>
        {isAdmin && (
          <button type="button" className="btn btn-primary" onClick={() => setFormOpen(true)}>
            Добавить маршрут
          </button>
        )}
      </div>

      <ListLayout filters={filters} activeCount={activeFilters} onReset={resetFilters} scrollable>
        <StateView
          loading={loading}
          error={error}
          onRetry={reload}
          isEmpty={routes.length === 0}
          emptyText="Маршрутов не найдено"
        >
          <div className="stats" aria-live="polite">
            <span className="chip chip-strong">Найдено: {total}</span>
          </div>

          <ul className="route-grid">
            {routes.map((r) => (
              <li key={getRouteId(r)}>
                {/* Карточка — не ссылка целиком: внутри есть ссылка на автора (вложенные ссылки недопустимы),
                    поэтому ссылка на маршрут «растянута» на всю карточку через .card-link::after */}
                <div className="card route-card card-linked">
                  <div className="route-card-head">
                    <h3>
                      <Link to={`/routes/${getRouteId(r)}`} className="card-link">
                        {r.title}
                      </Link>
                    </h3>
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
                  <small className="route-meta">
                    Автор: {r.user ? <UserLink id={r.user.id}>{r.user.username}</UserLink> : r.author || 'неизвестен'}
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
      </ListLayout>

      {formOpen && (
        <Modal title="Новый маршрут" size="lg" onClose={() => setFormOpen(false)}>
          {({ requestClose, setDirty }) => (
            <RouteForm onSaved={handleSaved} onCancel={requestClose} onDirtyChange={setDirty} />
          )}
        </Modal>
      )}
    </section>
  );
}
