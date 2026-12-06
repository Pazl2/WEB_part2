import { Link, useParams } from 'react-router-dom';
import { getUserProfile, fetchPosts } from '../api';
import { useAuth } from '../context/useAuth';
import useAsyncData from '../hooks/useAsyncData';
import useDocumentTitle from '../hooks/useDocumentTitle';
import StateView from '../components/StateView';
import ProfileCard from '../components/ProfileCard';
import '../styles/profile.css';

const RECENT_POSTS = 5;
const SNIPPET_MAX = 160;

// id пользователя — целое число (так же проверяет сервер); остальное сразу «не найден», без запроса
const isValidId = (id) => /^[1-9]\d{0,9}$/.test(id);

const snippet = (text) => (text.length > SNIPPET_MAX ? `${text.slice(0, SNIPPET_MAX).trimEnd()}…` : text);

// Последние посты пользователя: GET /api/posts?userId=…&limit=5 (новые сверху)
function RecentPosts({ userId }) {
  const { data, loading, error, reload } = useAsyncData(
    (signal) => fetchPosts({ userId, sort: 'new', page: 1, limit: RECENT_POSTS }, { signal }).then((res) => res.data),
    userId
  );
  const posts = data ? data.items : [];

  return (
    <section className="profile-posts" aria-labelledby="profile-posts-title">
      <h2 id="profile-posts-title">Последние посты{data && data.total > 0 ? ` (${data.total})` : ''}</h2>
      <StateView
        loading={loading}
        loadingLabel="Загрузка постов..."
        error={error}
        onRetry={reload}
        isEmpty={posts.length === 0}
        emptyText="Постов пока нет"
      >
        <ul className="profile-post-list">
          {posts.map((p) => (
            <li key={p.id} className="card profile-post">
              <div className="post-head">
                <h3>{p.title}</h3>
                <span className="badge">{p.category}</span>
              </div>
              <p className="post-text">{snippet(p.content)}</p>
              <small className="profile-muted">
                {new Date(p.createdAt).toLocaleDateString('ru-RU')} · комментариев: {(p.comments || []).length}
              </small>
            </li>
          ))}
        </ul>
        {data && data.total > posts.length && (
          <p className="profile-muted">Показаны последние {posts.length} из {data.total}</p>
        )}
      </StateView>
    </section>
  );
}

// Публичный профиль (/users/:id): без email и даты рождения (сервер их не отдаёт)
export default function UserPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const idValid = isValidId(id);

  const { data, loading, error, notFound, reload } = useAsyncData(
    (signal) => getUserProfile(id, { signal }).then((res) => res.data),
    id,
    { enabled: idValid }
  );
  const profile = data;
  const missing = !idValid || notFound;

  useDocumentTitle(missing ? 'Пользователь не найден' : profile && !loading ? `${profile.username} — Профиль` : 'Профиль');

  const isOwn = Boolean(user) && idValid && user.id === Number(id);

  return (
    <section className="page page-detail profile-page">
      <StateView
        loading={loading}
        notFound={missing}
        notFoundText="Пользователь не найден"
        error={!missing && !loading && (error || !profile) ? error || 'Не удалось загрузить профиль' : null}
        onRetry={reload}
      >
        {profile && (
          <>
            <ProfileCard
              profile={profile}
              actions={
                isOwn ? (
                  <Link to="/profile" className="btn btn-secondary">
                    Это вы — к моему профилю
                  </Link>
                ) : null
              }
            />
            <RecentPosts userId={id} />
          </>
        )}
      </StateView>

      <div>
        <Link to="/" className="btn btn-secondary btn-sm">
          ← К ленте постов
        </Link>
      </div>
    </section>
  );
}
