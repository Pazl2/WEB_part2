import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { fetchParking, deleteParking, getErrorMessage } from '../api';
import { useAuth } from '../context/useAuth';
import useAsyncData from '../hooks/useAsyncData';
import useDocumentTitle from '../hooks/useDocumentTitle';
import useNotice from '../hooks/useNotice';
import StateView from '../components/StateView';
import Notification from '../components/Notification';
import Modal from '../components/Modal';
import ParkingForm from '../components/ParkingForm';
import UserLink from '../components/UserLink';
import YandexMap from '../components/YandexMap';
import { AMENITIES, formatPrice } from '../utils/parkings';
import { canManageParkings } from '../utils/permissions';
import '../styles/parkings.css';
import '../styles/responsive.css';

const formatDate = (value) => new Date(value).toLocaleString('ru-RU');

// Идентификатор стоянки — целое число (так же проверяет сервер); адреса вроде /parkings/new
// сразу показываются как «не найдено», без запроса к серверу
const isValidId = (id) => /^\d+$/.test(id);

// Страница одной стоянки: все поля; «Редактировать» (окно с формой) и «Удалить» — только админу
export default function ParkingDetailPage() {
  const { id } = useParams();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const idValid = isValidId(id);

  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState(null);
  const { notice, notify, closeNotice } = useNotice();

  const { data, loading, error, notFound, reload, refresh } = useAsyncData(
    (signal) => fetchParking(id, { signal }).then((res) => res.data),
    id,
    { enabled: idValid }
  );
  const parking = data;

  useDocumentTitle(parking && !loading && !notFound ? `${parking.name} — Стоянки` : 'Стоянка');

  const handleDelete = async () => {
    if (!window.confirm(`Удалить стоянку «${parking.name}»? Действие нельзя отменить.`)) return;
    setDeleting(true);
    setActionError(null);
    try {
      await deleteParking(parking.id);
      navigate('/parkings', { state: { notice: { type: 'success', text: `Стоянка «${parking.name}» удалена` } } });
    } catch (err) {
      // 401 — выходим из аккаунта; 403 — сессия в порядке, только сообщаем об ошибке
      if (err.response && err.response.status === 401) logout();
      setActionError(getErrorMessage(err));
      setDeleting(false);
    }
  };

  // Стоянка сохранена: окно закрывается, данные страницы обновляются, показывается уведомление
  const handleSaved = () => {
    setEditing(false);
    notify('Изменения сохранены', 'success');
    refresh();
  };

  const backLink = (
    <div>
      <Link to="/parkings" className="btn btn-secondary btn-sm">
        ← К списку стоянок
      </Link>
    </div>
  );

  const failed = !loading && !notFound && idValid && (error || !parking);

  return (
    <section className="page module-page page-detail">
      <Notification notice={notice} onClose={closeNotice} />

      <StateView
        loading={loading}
        notFound={!idValid || notFound}
        notFoundText="Стоянка не найдена"
        error={failed ? error || 'Не удалось загрузить стоянку' : null}
        onRetry={reload}
      >
        {parking && (
          <ParkingDetails
            parking={parking}
            canEdit={canManageParkings(user)}
            deleting={deleting}
            actionError={actionError}
            onEdit={() => setEditing(true)}
            onDelete={handleDelete}
          />
        )}
      </StateView>

      {backLink}

      {editing && parking && (
        <Modal title="Редактирование стоянки" size="lg" onClose={() => setEditing(false)}>
          {({ requestClose, setDirty }) => (
            <ParkingForm parking={parking} onSaved={handleSaved} onCancel={requestClose} onDirtyChange={setDirty} />
          )}
        </Modal>
      )}
    </section>
  );
}

function ParkingDetails({ parking, canEdit, deleting, actionError, onEdit, onDelete }) {
  // Мини-карта показывается только у стоянок с заданными координатами
  const hasCoords = parking.latitude != null && parking.longitude != null;

  return (
    <>
      <div className="intro">
        <h1>{parking.name}</h1>
        <p>
          {parking.country}, {parking.city}
        </p>
      </div>

      <div className="card parking-detail">
        <dl className="parking-fields">
          <dt>Страна</dt>
          <dd>{parking.country}</dd>
          <dt>Город</dt>
          <dd>{parking.city}</dd>
          <dt>Адрес</dt>
          <dd>{parking.address || 'не указан'}</dd>
          <dt>Цена</dt>
          <dd>{formatPrice(parking.pricePerNight)}</dd>
          <dt>Мест для фур</dt>
          <dd>{parking.capacity != null ? parking.capacity : 'не указано'}</dd>
          <dt>Удобства</dt>
          <dd>
            <div className="parking-badges">
              {AMENITIES.map((a) => (
                <span key={a.key} className={parking[a.key] ? 'badge' : 'badge badge-off'}>
                  {a.label}: {parking[a.key] ? 'есть' : 'нет'}
                </span>
              ))}
            </div>
          </dd>
          <dt>Описание</dt>
          <dd className="parking-description">{parking.description || 'Описания нет'}</dd>
          <dt>Автор</dt>
          <dd>{parking.user ? <UserLink id={parking.user.id}>{parking.user.username}</UserLink> : 'неизвестен'}</dd>
          <dt>Добавлена</dt>
          <dd>{formatDate(parking.createdAt)}</dd>
          {parking.updatedAt !== parking.createdAt && (
            <>
              <dt>Изменена</dt>
              <dd>{formatDate(parking.updatedAt)}</dd>
            </>
          )}
        </dl>

        {hasCoords && (
          <div>
            <h2 className="map-title">Расположение на карте</h2>
            <YandexMap
              markers={[{ id: parking.id, lat: parking.latitude, lng: parking.longitude, title: parking.name }]}
              height={320}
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
