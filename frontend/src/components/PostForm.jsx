import { useState, useEffect } from 'react';
import { addPost, updatePost, getErrorMessage } from '../api';
import { useAuth } from '../context/useAuth';
import Select from './Select';

// Категории и лимиты совпадают с backend/config/limits.js
const POST_CATEGORIES = ['Общее', 'Границы', 'Стоянки', 'Дороги'];
const CATEGORY_OPTIONS = POST_CATEGORIES.map((c) => ({ value: c, label: c }));
const TITLE_MAX = 150;
const CONTENT_MAX = 10000;
const TAG_MAX_LENGTH = 30;
const TAGS_MAX_COUNT = 10;

const EMPTY_FORM = { title: '', content: '', category: 'Общее', tags: '' };

const parseTags = (value) => [
  ...new Set(
    value
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
  ),
];

// Клиентская валидация по правилам backend/utils/postInput.js.
// Возвращает объект { поле: текст ошибки }; пустой объект — форма корректна.
function validate(form) {
  const errors = {};
  const title = form.title.trim();
  const content = form.content.trim();
  if (!title) errors.title = 'Поле «Заголовок» обязательно';
  else if (title.length > TITLE_MAX) errors.title = `Максимум ${TITLE_MAX} символов`;
  if (!content) errors.content = 'Поле «Текст поста» обязательно';
  else if (content.length > CONTENT_MAX) errors.content = `Максимум ${CONTENT_MAX} символов`;

  const tags = parseTags(form.tags);
  if (tags.length > TAGS_MAX_COUNT) errors.tags = `Слишком много тегов: максимум ${TAGS_MAX_COUNT}`;
  else if (tags.some((t) => t.length > TAG_MAX_LENGTH)) errors.tags = `Тег слишком длинный: максимум ${TAG_MAX_LENGTH} символов`;
  return errors;
}

// Ответ API -> значения полей формы (для редактирования)
const toForm = (post) => ({
  title: post.title,
  content: post.content,
  category: post.category,
  tags: (post.tags || []).join(', '),
});

// Форма поста для модального окна: создание (post не передан) и редактирование.
// Сама отправляет запрос; после успеха вызывает onSaved(сохранённый пост).
//   onCancel        — кнопка «Отмена» (модальное окно спрашивает подтверждение при изменениях)
//   onDirtyChange   — сообщает окну, есть ли несохранённые изменения
export default function PostForm({ post = null, onSaved, onCancel, onDirtyChange }) {
  const { logout } = useAuth();
  const isEdit = Boolean(post);

  const [initial] = useState(() => (post ? toForm(post) : EMPTY_FORM));
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  useEffect(() => {
    if (onDirtyChange) onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
    setErrors((prev) => (prev[name] ? { ...prev, [name]: undefined } : prev));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;

    const found = validate(form);
    setErrors(found);
    setSubmitError(null);
    if (Object.keys(found).length > 0) return;

    const data = {
      title: form.title.trim(),
      content: form.content.trim(),
      category: form.category,
      tags: parseTags(form.tags),
    };

    setSubmitting(true);
    try {
      const res = isEdit ? await updatePost(post.id, data) : await addPost(data);
      onSaved(res.data);
    } catch (err) {
      // 401 — токен недействителен, выходим; 403 и остальные ошибки показываем под формой
      if (err.response && err.response.status === 401) logout();
      setSubmitError(getErrorMessage(err));
      setSubmitting(false);
    }
  };

  return (
    <form className="form" onSubmit={handleSubmit} noValidate>
      <div className="form-row">
        <label className="field">
          <span>Заголовок</span>
          <input
            name="title"
            value={form.title}
            onChange={handleChange}
            placeholder="Заголовок"
            aria-invalid={Boolean(errors.title)}
          />
          {errors.title && <small className="form-error">{errors.title}</small>}
        </label>
        <div className="field">
          <span>Категория</span>
          <Select
            label="Категория поста"
            value={form.category}
            options={CATEGORY_OPTIONS}
            onChange={(category) => setForm((prev) => ({ ...prev, category }))}
          />
        </div>
      </div>

      <label className="field">
        <span>Текст поста</span>
        <textarea
          name="content"
          value={form.content}
          onChange={handleChange}
          placeholder="Текст поста"
          rows={6}
          aria-invalid={Boolean(errors.content)}
        />
        {errors.content && <small className="form-error">{errors.content}</small>}
      </label>

      <label className="field">
        <span>Теги</span>
        <input
          name="tags"
          value={form.tags}
          onChange={handleChange}
          placeholder="Теги через запятую (например: граница, важный)"
          aria-invalid={Boolean(errors.tags)}
        />
        {errors.tags && <small className="form-error">{errors.tags}</small>}
      </label>

      {submitError && <p className="form-error">{submitError}</p>}

      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={submitting}>
          {submitting ? 'Сохранение...' : isEdit ? 'Сохранить' : 'Добавить'}
        </button>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          Отмена
        </button>
      </div>
    </form>
  );
}
