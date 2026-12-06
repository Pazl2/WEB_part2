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
import YandexMap from '../components/YandexMap';
import { formatDistance, getRouteId } from '../utils/routes';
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

  // Точки для карты: номер маркера — позиция стоянки в списке маршрута (порядок parkingIds),
  // стоянки без координат пропускаются, но своих номеров соседям не отдают
  const mapMarkers = parkings
    .map((p, i) => ({ p, number: i + 1 }))
    .filter(({ p }) => p.latitude != null && p.longitude != null)
    .map(({ p, number }) => ({ id: p.id, lat: p.latitude, lng: p.longitude, title: p.name, label: number }));
  const mapLine = mapMarkers.length > 1 ? mapMarkers.map((m) => ({ lat: m.lat, lng: m.lng })) : undefined;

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
