import { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { fetchParking, deleteParking, getErrorMessage } from '../api';
import { useAuth } from '../context/useAuth';
import Spinner from '../components/Spinner';
import ErrorBox from '../components/ErrorBox';
import EmptyState from '../components/EmptyState';
import YandexMap from '../components/YandexMap';
import { AMENITIES, canModifyParking, formatPrice, isCanceled } from '../utils/parkings';
import '../styles/parkings.css';
import '../styles/responsive.css';

const formatDate = (value) => new Date(value).toLocaleString('ru-RU');

// Страница одной стоянки: все поля, кнопки «Редактировать» / «Удалить» для владельца и админа
export default function ParkingDetailPage() {
  const { id } = useParams();
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [parking, setParking] = useState(null);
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
        const res = await fetchParking(id, { signal });
        if (!isActual()) return;
        setParking(res.data);
      } catch (err) {
        if (isCanceled(err) || !isActual()) return;
        setParking(null);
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
    document.title = parking ? `${parking.name} — Стоянки — EuroTruck` : 'Стоянка — EuroTruck';
  }, [parking]);

  const handleDelete = async () => {
    if (!window.confirm(`Удалить стоянку «${parking.name}»? Действие нельзя отменить.`)) return;
    setDeleting(true);
    setActionError(null);
    try {
      await deleteParking(parking.id);
      navigate('/parkings');
    } catch (err) {
      // 401 — выходим из аккаунта; 403 — сессия в порядке, только сообщаем об ошибке
      if (err.response && err.response.status === 401) logout();
      setActionError(getErrorMessage(err));
      setDeleting(false);
    }
  };

  const backLink = (
    <div>
      <Link to="/parkings" className="btn btn-secondary btn-sm">
        ← К списку стоянок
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
        <EmptyState>Стоянка не найдена</EmptyState>
        {backLink}
      </section>
    );
  }

  if (error || !parking) {
    return (
      <section className="page module-page">
        <ErrorBox message={error || 'Не удалось загрузить стоянку'} onRetry={() => setRetry((n) => n + 1)} />
        {backLink}
      </section>
    );
  }

  const canEdit = canModifyParking(user, parking);
  // Мини-карта показывается только у стоянок с заданными координатами
  const hasCoords = parking.latitude != null && parking.longitude != null;

  return (
    <section className="page module-page">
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
          <dd>{parking.user ? parking.user.username : 'неизвестен'}</dd>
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
            <Link to={`/parkings/${parking.id}/edit`} className="btn btn-secondary">
              Редактировать
            </Link>
            <button
              type="button"
              className="btn btn-danger-outline"
              disabled={deleting}
              onClick={handleDelete}
            >
              {deleting ? 'Удаление...' : 'Удалить'}
            </button>
          </div>
        )}
      </div>

      {backLink}
    </section>
  );
}
