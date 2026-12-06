import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { fetchRoute, deleteRoute, getErrorMessage } from '../api';
import { useAuth } from '../context/useAuth';
import useAsyncData from '../hooks/useAsyncData';
import useDocumentTitle from '../hooks/useDocumentTitle';
import useNotice from '../hooks/useNotice';
import StateView from '../components/StateView';
import Notification from '../components/Notification';
import Modal from '../components/Modal';
import RouteForm from '../components/RouteForm';
import UserLink from '../components/UserLink';
import DifficultyBadge from '../components/DifficultyBadge';
import MapView from '../components/MapView';
import { formatDistance, formatHours, getRouteId } from '../utils/routes';
import { canManageRoutes } from '../utils/permissions';
import '../styles/routes.css';
import '../styles/responsive.css';

const formatDate = (value) => new Date(value).toLocaleString('ru-RU');

// Идентификатор маршрута — ObjectId MongoDB (24 hex-символа, так же проверяет сервер);
// адреса вроде /routes/new сразу показываются как «не найдено», без запроса к серверу
const isValidId = (id) => /^[0-9a-fA-F]{24}$/.test(id);

// Страница одного маршрута: описание, параметры, стоянки маршрута;
// «Редактировать» (окно с формой) и «Удалить» — только админу
export default function RouteDetailPage() {
  const { id } = useParams();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const idValid = isValidId(id);

  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState(null);
  const { notice, notify, closeNotice } = useNotice();

  const { data, loading, error, notFound, reload, refresh } = useAsyncData(
    (signal) => fetchRoute(id, { signal }).then((res) => res.data),
    id,
    { enabled: idValid }
  );
  const route = data;

  useDocumentTitle(route && !loading && !notFound ? `${route.title} — Маршруты` : 'Маршрут');

  const handleDelete = async () => {
    if (!window.confirm(`Удалить маршрут «${route.title}»? Действие нельзя отменить.`)) return;
    setDeleting(true);
    setActionError(null);
    try {
      await deleteRoute(getRouteId(route));
      navigate('/routes', { state: { notice: { type: 'success', text: `Маршрут «${route.title}» удалён` } } });
    } catch (err) {
      // 401 — выходим из аккаунта; 403 — сессия в порядке, только сообщаем об ошибке
      if (err.response && err.response.status === 401) logout();
      setActionError(getErrorMessage(err));
      setDeleting(false);
    }
  };

  // Маршрут сохранён: окно закрывается, данные страницы обновляются, показывается уведомление
  const handleSaved = () => {
    setEditing(false);
    notify('Изменения сохранены', 'success');
    refresh();
  };

  const failed = !loading && !notFound && idValid && (error || !route);

  return (
    <section className="page module-page page-detail">
      <Notification notice={notice} onClose={closeNotice} />

      <StateView
        loading={loading}
        notFound={!idValid || notFound}
        notFoundText="Маршрут не найден"
        error={failed ? error || 'Не удалось загрузить маршрут' : null}
        onRetry={reload}
      >
        {route && (
          <RouteDetails
            route={route}
            canEdit={canManageRoutes(user)}
            deleting={deleting}
            actionError={actionError}
            onEdit={() => setEditing(true)}
            onDelete={handleDelete}
          />
        )}
      </StateView>

      <div>
        <Link to="/routes" className="btn btn-secondary btn-sm">
          ← К списку маршрутов
        </Link>
      </div>

      {editing && route && (
        <Modal title="Редактирование маршрута" size="lg" onClose={() => setEditing(false)}>
          {({ requestClose, setDirty }) => (
            <RouteForm route={route} onSaved={handleSaved} onCancel={requestClose} onDirtyChange={setDirty} />
          )}
        </Modal>
      )}
    </section>
  );
}

function RouteDetails({ route, canEdit, deleting, actionError, onEdit, onDelete }) {
  const navigate = useNavigate();
  const parkings = route.parkings || [];

  // Стоянки на карте: номер маркера — позиция стоянки в списке маршрута (порядок parkingIds),
  // стоянки без координат пропускаются, но своих номеров соседям не отдают
  const mapMarkers = parkings
    .map((p, i) => ({ p, number: i + 1 }))
    .filter(({ p }) => p.latitude != null && p.longitude != null)
    .map(({ p, number }) => ({ id: p.id, lat: p.latitude, lng: p.longitude, title: p.name, label: number }));

  // Линия: путь, построенный по дорогам (path); если его нет (старый маршрут) — прямая через стоянки
  const hasPath = Array.isArray(route.path) && route.path.length >= 2;
  const mapLine = hasPath ? route.path : mapMarkers.length > 1 ? mapMarkers.map((m) => [m.lat, m.lng]) : undefined;
  // Начало (A) и конец (B) маршрута
  const ends = [
    route.fromPoint && { lat: route.fromPoint.lat, lng: route.fromPoint.lng, label: 'A', kind: 'a' },
    route.toPoint && { lat: route.toPoint.lat, lng: route.toPoint.lng, label: 'B', kind: 'b' },
  ].filter(Boolean);
  const showMap = mapMarkers.length > 0 || Boolean(mapLine) || ends.length > 0;

  return (
    <>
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
          {route.durationHours != null && (
            <>
              <dt>Время в пути</dt>
              <dd>≈ {formatHours(route.durationHours)} ч</dd>
            </>
          )}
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
          <dd>{route.user ? <UserLink id={route.user.id}>{route.user.username}</UserLink> : route.author || 'неизвестен'}</dd>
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
        </div>

        {showMap && (
          <div className="route-map">
            <h2 className="route-subtitle">Маршрут на карте</h2>
            <p className="route-meta">
              ≈ {formatDistance(route.distanceKm)}
              {route.durationHours != null && `, ≈ ${formatHours(route.durationHours)} ч в пути`}
              {mapMarkers.length < parkings.length && ` · у ${parkings.length - mapMarkers.length} стоянок нет координат`}
              {!hasPath && ' · линия приблизительная (прямая между стоянками)'}
            </p>
            <MapView
              markers={mapMarkers}
              line={mapLine}
              lineDashed={!hasPath}
              pickedPoints={ends}
              onMarkerClick={(parkingId) => navigate(`/parkings/${parkingId}`)}
            />
          </div>
        )}

        {actionError && <p className="form-error">{actionError}</p>}

        {canEdit && (
          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={onEdit}>
              Редактировать
            </button>
            <button type="button" className="btn btn-danger-outline" disabled={deleting} onClick={onDelete}>
              {deleting ? 'Удаление...' : 'Удалить'}
            </button>
          </div>
        )}
      </div>
    </>
  );
}
