import { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { fetchRoute, deleteRoute, getErrorMessage } from '../api';
import { useAuth } from '../context/useAuth';
import Spinner from '../components/Spinner';
import ErrorBox from '../components/ErrorBox';
import EmptyState from '../components/EmptyState';
import DifficultyBadge from '../components/DifficultyBadge';
import YandexMap from '../components/YandexMap';
import { isCanceled } from '../utils/parkings';
import { canModifyRoute, formatDistance, getRouteId } from '../utils/routes';
import '../styles/routes.css';
import '../styles/responsive.css';

const formatDate = (value) => new Date(value).toLocaleString('ru-RU');

// Страница одного маршрута: описание, параметры, стоянки маршрута;
// «Редактировать» и «Удалить» — только автору и админу
export default function RouteDetailPage() {
  const { id } = useParams();
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [route, setRoute] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState(null);
  const [retry, setRetry] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState(null);

  const load = useCallback(
    async (signal, isActual) => {
      setLoading(true);
      setError(null);
      setNotFound(false);
      setActionError(null);
      try {
        const res = await fetchRoute(id, { signal });
        if (!isActual()) return;
        setRoute(res.data);
      } catch (err) {
        if (isCanceled(err) || !isActual()) return;
        setRoute(null);
        // 401 — токен недействителен, выходим из аккаунта
        if (err.response && err.response.status === 401) logout();
        if (err.response && err.response.status === 404) setNotFound(true);
        else setError(getErrorMessage(err));
      } finally {
        if (isActual()) setLoading(false);
      }
    },
    [id, logout]
  );

  // При смене id старый запрос отменяется, устаревший ответ не применяется
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    load(controller.signal, () => !cancelled);
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [load, retry]);

  useEffect(() => {
    document.title = route ? `${route.title} — Маршруты — EuroTruck` : 'Маршрут — EuroTruck';
  }, [route]);

  const handleDelete = async () => {
    if (!window.confirm(`Удалить маршрут «${route.title}»? Действие нельзя отменить.`)) return;
    setDeleting(true);
    setActionError(null);
    try {
      await deleteRoute(getRouteId(route));
      navigate('/routes');
    } catch (err) {
      // 401 — выходим из аккаунта; 403 — сессия в порядке, только сообщаем об ошибке
      if (err.response && err.response.status === 401) logout();
      setActionError(getErrorMessage(err));
      setDeleting(false);
    }
  };

  const backLink = (
    <div>
      <Link to="/routes" className="btn btn-secondary btn-sm">
        ← К списку маршрутов
      </Link>
    </div>
  );

  if (loading) {
    return (
      <section className="page module-page">
        <Spinner />
      </section>
    );
  }

  if (notFound) {
    return (
      <section className="page module-page">
        <EmptyState>Маршрут не найден</EmptyState>
        {backLink}
      </section>
    );
  }

  if (error || !route) {
    return (
      <section className="page module-page">
        <ErrorBox message={error || 'Не удалось загрузить маршрут'} onRetry={() => setRetry((n) => n + 1)} />
        {backLink}
      </section>
    );
  }

  const canEdit = canModifyRoute(user, route);
  const parkings = route.parkings || [];

  // Точки для карты: номер маркера — позиция стоянки в списке маршрута (порядок parkingIds),
  // стоянки без координат пропускаются, но своих номеров соседям не отдают
  const mapMarkers = parkings
    .map((p, i) => ({ p, number: i + 1 }))
    .filter(({ p }) => p.latitude != null && p.longitude != null)
    .map(({ p, number }) => ({ id: p.id, lat: p.latitude, lng: p.longitude, title: p.name, label: number }));
  const mapLine = mapMarkers.length > 1 ? mapMarkers.map((m) => ({ lat: m.lat, lng: m.lng })) : undefined;

  return (
    <section className="page module-page">
      <div className="intro">
        <h1>{route.title}</h1>
        <p>
          {route.fromCity} → {route.toCity}
        </p>
      </div>

      <div className="card route-detail">
        <p className="route-description">{route.description}</p>

        <dl className="route-fields">
          <dt>Откуда</dt>
          <dd>{route.fromCity}</dd>
          <dt>Куда</dt>
          <dd>{route.toCity}</dd>
          <dt>Расстояние</dt>
          <dd>{formatDistance(route.distanceKm)}</dd>
          <dt>Сложность</dt>
          <dd>
            <DifficultyBadge difficulty={route.difficulty} />
          </dd>
          <dt>Страны</dt>
          <dd>
            <div className="route-tags">
              {(route.countries || []).map((c) => (
                <span key={c} className="chip">
                  {c}
                </span>
              ))}
            </div>
          </dd>
          <dt>Автор</dt>
          <dd>{route.user ? route.user.username : route.author || 'неизвестен'}</dd>
          <dt>Добавлен</dt>
          <dd>{formatDate(route.createdAt)}</dd>
          {route.updatedAt && route.updatedAt !== route.createdAt && (
            <>
              <dt>Изменён</dt>
              <dd>{formatDate(route.updatedAt)}</dd>
            </>
          )}
        </dl>

        <div>
          <h2 className="route-subtitle">Стоянки на маршруте</h2>
          {parkings.length === 0 ? (
            <p className="route-meta">Стоянки не указаны</p>
          ) : (
            <ol className="route-parkings">
              {parkings.map((p) => (
                <li key={p.id}>
                  <Link to={`/parkings/${p.id}`}>{p.name}</Link>
                  <span className="route-meta">
                    {' '}
                    — {p.city}, {p.country}
                  </span>
                </li>
              ))}
            </ol>
          )}

          {mapMarkers.length > 0 && (
            <div className="route-map">
              <p className="route-meta">
                На карте: {mapMarkers.length} из {parkings.length} стоянок
                {mapMarkers.length < parkings.length && ' (у остальных нет координат)'}
              </p>
              <YandexMap
                markers={mapMarkers}
                line={mapLine}
                onMarkerClick={(parkingId) => navigate(`/parkings/${parkingId}`)}
              />
            </div>
          )}
        </div>

        {actionError && <p className="form-error">{actionError}</p>}

        {canEdit && (
          <div className="form-actions">
            <Link to={`/routes/${getRouteId(route)}/edit`} className="btn btn-secondary">
              Редактировать
            </Link>
            <button type="button" className="btn btn-danger-outline" disabled={deleting} onClick={handleDelete}>
              {deleting ? 'Удаление...' : 'Удалить'}
            </button>
          </div>
        )}
      </div>

      {backLink}
    </section>
  );
}
