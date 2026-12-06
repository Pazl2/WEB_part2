import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { fetchPosts, deletePost, getErrorMessage } from '../api';
import useUrlParams from '../hooks/useUrlParams';
import useSyncedInput from '../hooks/useSyncedInput';
import useNotice from '../hooks/useNotice';
import ListLayout from './ListLayout';
import StateView from './StateView';
import EmptyState from './EmptyState';
import Notification from './Notification';
import Select from './Select';
import Comments from './Comments';
import Modal from './Modal';
import PostForm from './PostForm';
import UserLink from './UserLink';

const CATEGORIES = ['Общее', 'Границы', 'Стоянки', 'Дороги'];
const FILTER_OPTIONS = [
  { value: '', label: 'Все категории' },
  ...CATEGORIES.map((c) => ({ value: c, label: c })),
];
const SORT_OPTIONS = [
  { value: 'new', label: 'Сначала новые' },
  { value: 'old', label: 'Сначала старые' },
];
const PAGE_SIZE = 10;
const EMPTY_META = { total: 0, totalPages: 1, categoryCounts: {} };

// Фильтры и номер страницы хранятся в адресной строке: ?search=...&category=...&sort=...&tag=...&page=2
const URL_DEFAULTS = { search: '', category: '', sort: 'new', tag: '', page: 1 };

export default function PostList({ token, user, socket, onAuthLost }) {
  const [params, updateParams] = useUrlParams(URL_DEFAULTS);
  // Значения из адреса проверяем: неизвестная категория или сортировка заменяются на «все» / «новые»
  const category = CATEGORIES.includes(params.category) ? params.category : '';
  const sort = SORT_OPTIONS.some((o) => o.value === params.sort) ? params.sort : 'new';
  const { search, tag, page } = params;

  const [posts, setPosts] = useState([]);
  const [meta, setMeta] = useState(EMPTY_META);
  // Ключ последнего применённого ответа и ошибка загрузки (с ключом запроса, для которого она возникла).
  // Признак «идёт загрузка» вычисляется из ключей, поэтому setState в теле эффекта не вызывается.
  const [loadedKey, setLoadedKey] = useState(null);
  const [errorState, setErrorState] = useState({ key: null, message: null });
  const [retryTick, setRetryTick] = useState(0); // увеличивается кнопкой «Повторить»
  // null — окно закрыто; { post: null } — новый пост; { post } — редактирование
  const [modal, setModal] = useState(null);
  const { notice, notify, closeNotice } = useNotice();

  const requestId = useRef(0);

  const [searchInput, onSearchChange] = useSyncedInput(
    search,
    useCallback((value) => updateParams({ search: value.trim() }), [updateParams])
  );

  const query = useMemo(
    () => ({ search, tag, category, sort, page, limit: PAGE_SIZE }),
    [search, tag, category, sort, page]
  );

  // Ключ текущего запроса: меняется при смене фильтров, страницы и при нажатии «Повторить»
  const requestKey = useMemo(() => JSON.stringify([query, retryTick]), [query, retryTick]);
  const loading = loadedKey !== requestKey && errorState.key !== requestKey;
  const error = errorState.key === requestKey ? errorState.message : null;

  // Применение ответа сервера (вызывается только из колбэков промиса, не из тела эффекта)
  const applyPage = useCallback(
    (data, requestParams, key) => {
      const { items, total, totalPages, categoryCounts } = data;
      setPosts(items);
      setMeta({ total, totalPages, categoryCounts });
      setLoadedKey(key);
      setErrorState((prev) => (prev.key === null ? prev : { key: null, message: null }));
      // Страница из адреса больше, чем есть на самом деле (старая ссылка, удалённые посты)
      if (totalPages >= 1 && requestParams.page > totalPages) updateParams({ page: totalPages });
    },
    [updateParams]
  );

  // Тихое обновление без спиннера (после сохранения, удаления и событий сокета);
  // key — ключ запроса, для которого грузим данные
  const load = useCallback(
    async (requestParams, key) => {
      const id = ++requestId.current;
      try {
        const res = await fetchPosts(requestParams);
        if (id !== requestId.current) return;
        applyPage(res.data, requestParams, key);
      } catch {
        // при тихом обновлении ошибку не показываем: на экране остаются прежние данные
      }
    },
    [applyPage]
  );

  // Основная загрузка при смене фильтров, страницы и по кнопке «Повторить».
  // Состояние меняется только в колбэках промиса; устаревший ответ отбрасывается по requestId.
  useEffect(() => {
    const id = ++requestId.current;
    fetchPosts(query)
      .then((res) => {
        if (id === requestId.current) applyPage(res.data, query, requestKey);
      })
      .catch((err) => {
        if (id === requestId.current) setErrorState({ key: requestKey, message: getErrorMessage(err) });
      });
  }, [query, requestKey, applyPage]);

  // Актуальные значения для обработчиков сокета (чтобы не переподписываться при каждом вводе)
  const queryRef = useRef(query);
  const requestKeyRef = useRef(requestKey);
  const modalRef = useRef(modal);
  useEffect(() => {
    queryRef.current = query;
    requestKeyRef.current = requestKey;
    modalRef.current = modal;
  });

  // Уведомления в реальном времени (WebSocket). Комментарии и лайки применяются к ленте
  // «точечно» (изменения идемпотентны: повторное событие ничего не ломает), а при
  // изменении постов лента тихо перечитывается с сервера с текущими фильтрами и страницей.
  useEffect(() => {
    if (!socket) return undefined;
    let timer = null;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => load(queryRef.current, requestKeyRef.current), 300);
    };
    const info = (e, text) => {
      if (!user || e.actorId !== user.id) notify(text, 'info');
    };
    const patchPost = (postId, change) =>
      setPosts((prev) => prev.map((p) => (p.id === postId ? change(p) : p)));

    const handlers = {
      'post:created': (e) => {
        info(e, `Новый пост от ${e.author}: «${e.title}»`);
        refresh();
      },
      'post:updated': (e) => {
        info(e, `Пост «${e.title}» изменён`);
        refresh();
      },
      'post:deleted': (e) => {
        // Пост, который сейчас редактируется в окне, удалили — закрываем окно
        const current = modalRef.current;
        if (current && current.post && current.post.id === e.id) setModal(null);
        info(e, `Пост «${e.title}» удалён`);
        refresh();
      },
      'comment:added': (e) => {
        patchPost(e.postId, (p) => {
          const comments = p.comments || [];
          return comments.some((c) => c.id === e.comment.id) ? p : { ...p, comments: [...comments, e.comment] };
        });
        info(e, `${e.comment.author} прокомментировал пост «${e.postTitle}»`);
      },
      'comment:deleted': (e) =>
        patchPost(e.postId, (p) => ({ ...p, comments: (p.comments || []).filter((c) => c.id !== e.commentId) })),
      'comment:liked': (e) =>
        patchPost(e.postId, (p) => ({
          ...p,
          comments: (p.comments || []).map((c) => (c.id === e.commentId ? { ...c, likes: e.likes } : c)),
        })),
      'content:refresh': refresh,
    };

    for (const [event, handler] of Object.entries(handlers)) socket.on(event, handler);
    return () => {
      clearTimeout(timer);
      for (const [event, handler] of Object.entries(handlers)) socket.off(event, handler);
    };
  }, [socket, user, load, notify]);

  const handleFailure = (err, prefix) => {
    // 401 — токен недействителен, выходим из аккаунта.
    // 403 — «нет прав на это действие»: сессия при этом в порядке, только сообщаем об ошибке.
    const status = err.response && err.response.status;
    if (status === 401) onAuthLost();
    notify(`${prefix}: ${getErrorMessage(err)}`);
  };

  const closeModal = useCallback(() => setModal(null), []);

  // Пост сохранён: окно закрывается, лента обновляется, показывается уведомление
  const handleSaved = () => {
    const wasEdit = Boolean(modal && modal.post);
    setModal(null);
    notify(wasEdit ? 'Изменения сохранены' : 'Пост добавлен', 'success');
    // Новый пост попадает в начало первой страницы — переходим к ней
    if (!wasEdit && page !== 1) updateParams({ page: 1 });
    else load(query, requestKey);
  };

  const updatePostInList = (updated) => {
    setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  };

  const removePost = async (id) => {
    const index = posts.findIndex((p) => p.id === id);
    const removed = posts[index];
    setPosts((prev) => prev.filter((p) => p.id !== id));

    try {
      await deletePost(id);
      notify('Пост удалён', 'success');
      if (posts.length === 1 && page > 1) {
        updateParams({ page: page - 1 }); // удалили последний пост страницы — переходим на предыдущую
      } else {
        load(query, requestKey);
      }
    } catch (err) {
      setPosts((prev) => {
        const next = [...prev];
        next.splice(Math.min(index, next.length), 0, removed);
        return next;
      });
      handleFailure(err, 'Не удалось удалить пост');
    }
  };

  // Редактировать и удалять может автор поста или админ (сервер проверяет то же самое)
  const canModify = (post) =>
    Boolean(user) &&
    (user.role === 'admin' || (post.userId != null && post.userId === user.id));

  // Счётчики приходят с сервера: на клиенте загружена только одна страница
  const countByCategory = CATEGORIES.map((c) => ({
    name: c,
    count: meta.categoryCounts[c] || 0,
  }));
  const allCount = countByCategory.reduce((sum, c) => sum + c.count, 0);

  const activeFilters = [search, category, tag, sort !== 'new'].filter(Boolean).length;
  const resetFilters = () => updateParams({ search: '', category: '', sort: 'new', tag: '' });

  const filters = (
    <>
      <label className="field">
        <span>Поиск</span>
        <input
          type="search"
          value={searchInput}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Поиск по постам"
        />
      </label>
      <div className="field">
        <span>Категория</span>
        <Select
          label="Категория"
          value={category}
          options={FILTER_OPTIONS}
          onChange={(value) => updateParams({ category: value })}
        />
      </div>
      <div className="field">
        <span>Сортировка</span>
        <Select label="Сортировка" value={sort} options={SORT_OPTIONS} onChange={(value) => updateParams({ sort: value })} />
      </div>
      {tag && (
        <div className="field">
          <span>Тег</span>
          <span className="chip chip-tag filters-tag">
            #{tag}
            <button
              type="button"
              className="chip-close"
              aria-label="Сбросить фильтр по тегу"
              onClick={() => updateParams({ tag: '' })}
            >
              ×
            </button>
          </span>
        </div>
      )}
    </>
  );

  return (
    <div className="page forum-page">
      <Notification notice={notice} onClose={closeNotice} />

      <section className="intro page-intro">
        <div>
          <h1>Лента постов</h1>
          <p>Делитесь опытом с коллегами: границы, стоянки, дороги.</p>
        </div>
        {token && (
          <button type="button" className="btn btn-primary" onClick={() => setModal({ post: null })}>
            Новый пост
          </button>
        )}
      </section>

      <ListLayout filters={filters} activeCount={activeFilters} onReset={resetFilters}>
        <StateView
          loading={loading}
          error={error}
          onRetry={() => setRetryTick((n) => n + 1)}
        >
          <div className="stats">
            <span className="chip chip-strong">Всего: {allCount}</span>
            <span className="chip chip-strong">Найдено: {meta.total}</span>
            {countByCategory.map((c) => (
              <span key={c.name} className="chip">
                {c.name}: {c.count}
              </span>
            ))}
          </div>

          {posts.length === 0 ? (
            <EmptyState>Постов нет</EmptyState>
          ) : (
            <ul className="list">
              {posts.map((p) => (
                <li key={p.id} className="card post">
                  <div className="post-head">
                    <h3>{p.title}</h3>
                    <span className="badge">{p.category}</span>
                  </div>
                  <p className="post-text">{p.content}</p>
                  {p.tags && p.tags.length > 0 && (
                    <div className="tags">
                      {p.tags.map((t) => (
                        <button
                          key={t}
                          type="button"
                          className={t === tag ? 'tag tag-active' : 'tag'}
                          onClick={() => updateParams({ tag: t === tag ? '' : t })}
                        >
                          #{t}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="post-foot">
                    <small>
                      <UserLink id={p.userId}>{p.author}</UserLink> · {new Date(p.createdAt).toLocaleDateString('ru-RU')}
                    </small>
                    {token && canModify(p) && (
                      <div className="post-buttons">
                        <button className="btn btn-secondary btn-sm" onClick={() => setModal({ post: p })}>
                          Редактировать
                        </button>
                        <button className="btn btn-danger-outline btn-sm" onClick={() => removePost(p.id)}>
                          Удалить
                        </button>
                      </div>
                    )}
                  </div>
                  <Comments
                    post={p}
                    token={token}
                    user={user}
                    disabled={false}
                    onUpdate={updatePostInList}
                    onFailure={handleFailure}
                  />
                </li>
              ))}
            </ul>
          )}

          {meta.totalPages > 1 && (
            <div className="pager" role="navigation" aria-label="Страницы ленты">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={page <= 1}
                onClick={() => updateParams({ page: page - 1 }, { replace: false })}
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
                onClick={() => updateParams({ page: page + 1 }, { replace: false })}
              >
                Вперёд →
              </button>
            </div>
          )}
        </StateView>
      </ListLayout>

      {modal && (
        <Modal title={modal.post ? 'Редактирование поста' : 'Новый пост'} onClose={closeModal}>
          {({ requestClose, setDirty }) => (
            <PostForm post={modal.post} onSaved={handleSaved} onCancel={requestClose} onDirtyChange={setDirty} />
          )}
        </Modal>
      )}
    </div>
  );
}
