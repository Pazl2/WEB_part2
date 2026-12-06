import Avatar from './Avatar';
import RelativeTime from './RelativeTime';
import { formatYears, formatDate, karmaLevel } from '../utils/profile';
import '../styles/profile.css';

// Значок кармы: цвет и знак зависят от уровня, число — сумма лайков под комментариями
function Karma({ value }) {
  const level = karmaLevel(value);
  return (
    <span className={`karma karma-${level.key}`} title={`${level.label}: сумма лайков под комментариями`}>
      <span aria-hidden="true">{level.key === 'none' ? '☆' : '★'}</span> {value}
    </span>
  );
}

// Карточка профиля — общая для своего (/profile) и публичного (/users/:id) профиля.
//   profile  — ответ GET /api/users/:id/profile или /api/users/me/profile
//   own      — свой профиль: дополнительно email, а «на сайте с» заменено датой регистрации
//   actions  — кнопки справа от ника (например, «Редактировать»)
export default function ProfileCard({ profile, own = false, actions = null }) {
  const isAdmin = profile.role === 'admin';

  return (
    <section className="card profile-card" aria-labelledby="profile-name">
      <div className="profile-head">
        <Avatar src={profile.avatar} name={profile.username} id={profile.id} size="lg" />
        <div className="profile-main">
          <div className="profile-title">
            <h1 id="profile-name">{profile.username}</h1>
            {isAdmin && <span className="profile-badge-admin">админ</span>}
          </div>
          {profile.status ? (
            <p className="profile-status">{profile.status}</p>
          ) : (
            <p className="profile-status profile-muted">Статус не указан</p>
          )}
          <p className="profile-since">
            {own ? 'Дата регистрации' : 'На сайте с'} {formatDate(profile.createdAt)}
          </p>
        </div>
        {actions && <div className="profile-actions">{actions}</div>}
      </div>

      <dl className="profile-fields">
        {own && (
          <>
            <dt>Email</dt>
            <dd>{profile.email}</dd>
          </>
        )}
        <dt>Возраст</dt>
        <dd>{profile.age != null ? formatYears(profile.age) : <span className="profile-muted">не указан</span>}</dd>
        <dt>Водительский стаж</dt>
        <dd>
          {profile.drivingExperience != null ? (
            formatYears(profile.drivingExperience)
          ) : (
            <span className="profile-muted">не указан</span>
          )}
        </dd>
        <dt>Карма</dt>
        <dd>
          <Karma value={profile.karma} />
        </dd>
        <dt>Последнее сообщение в чате</dt>
        <dd>
          {profile.lastMessage ? (
            <div className="profile-last-message">
              <p>{profile.lastMessage.text}</p>
              <small>
                <RelativeTime value={profile.lastMessage.createdAt} />
              </small>
            </div>
          ) : (
            <span className="profile-muted">сообщений пока нет</span>
          )}
        </dd>
      </dl>
    </section>
  );
}
