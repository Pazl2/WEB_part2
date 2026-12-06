import { useState, useEffect } from 'react';
import { updateMyProfile, getErrorMessage } from '../api';
import { useAuth } from '../context/useAuth';
import Avatar from './Avatar';
import { compressAvatar, AVATAR_SIZE } from '../utils/image';
import { PROFILE_LIMITS as L, calcAge, dataUrlBytes } from '../utils/profile';
import '../styles/profile.css';

// Длина строки в символах (как на сервере: считаем кодовые точки, а не UTF-16)
const len = (s) => [...s].length;

// Клиентская валидация: те же правила и числа, что в backend/utils/profileInput.js.
// Возвращает объект { поле: текст ошибки }; пустой объект — форма корректна.
function validate(form) {
  const errors = {};

  if (len(form.status.trim()) > L.STATUS_MAX) errors.status = `Максимум ${L.STATUS_MAX} символов`;

  if (form.birthDate) {
    const age = calcAge(form.birthDate);
    if (age === null) errors.birthDate = 'Укажите дату в формате ГГГГ-ММ-ДД';
    else if (age < L.AGE_MIN || age > L.AGE_MAX) {
      errors.birthDate = `Возраст должен быть от ${L.AGE_MIN} до ${L.AGE_MAX} лет`;
    }
  }

  const experience = form.drivingExperience.trim();
  if (experience !== '') {
    if (!/^\d{1,3}$/.test(experience)) {
      errors.drivingExperience = 'Введите целое число лет';
    } else if (Number(experience) < L.EXPERIENCE_MIN || Number(experience) > L.EXPERIENCE_MAX) {
      errors.drivingExperience = `Водительский стаж: от ${L.EXPERIENCE_MIN} до ${L.EXPERIENCE_MAX} лет`;
    }
  }

  return errors;
}

// Личный профиль -> значения полей формы
const toForm = (profile) => ({
  avatar: profile.avatar || null,
  status: profile.status || '',
  birthDate: profile.birthDate ? String(profile.birthDate).slice(0, 10) : '',
  drivingExperience: profile.drivingExperience != null ? String(profile.drivingExperience) : '',
});

// Сегодняшняя дата «ГГГГ-ММ-ДД» (местная) — верхняя граница в поле даты рождения
const todayString = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// Форма редактирования профиля для модального окна.
// Сама отправляет PUT /api/users/me/profile; после успеха вызывает onSaved(новый профиль).
//   onCancel        — кнопка «Отмена» (окно спрашивает подтверждение при изменениях)
//   onDirtyChange   — сообщает окну, есть ли несохранённые изменения
export default function ProfileForm({ profile, onSaved, onCancel, onDirtyChange }) {
  const { logout } = useAuth();

  const [initial] = useState(() => toForm(profile));
  const [form, setForm] = useState(initial);
  const [maxDate] = useState(todayString);
  const [errors, setErrors] = useState({});
  const [avatarError, setAvatarError] = useState(null);
  const [compressing, setCompressing] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  useEffect(() => {
    if (onDirtyChange) onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
    // Ошибка поля исчезает, как только пользователь начал его исправлять
    setErrors((prev) => (prev[name] ? { ...prev, [name]: undefined } : prev));
  };

  // Выбор файла: сжатие на клиенте до 256×256 JPEG, итоговый размер проверяется внутри compressAvatar
  const handleFile = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = ''; // чтобы тот же файл можно было выбрать повторно
    if (!file) return;
    setAvatarError(null);
    setCompressing(true);
    try {
      const dataUrl = await compressAvatar(file);
      setForm((prev) => ({ ...prev, avatar: dataUrl }));
    } catch (err) {
      setAvatarError(err.message);
    } finally {
      setCompressing(false);
    }
  };

  const handleRemoveAvatar = () => {
    setAvatarError(null);
    setForm((prev) => ({ ...prev, avatar: null }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting || compressing) return;

    const found = validate(form);
    setErrors(found);
    setSubmitError(null);
    if (Object.keys(found).length > 0) return;

    const experience = form.drivingExperience.trim();
    // Отправляются все четыре поля: null сбрасывает значение на сервере
    const payload = {
      avatar: form.avatar,
      status: form.status.trim() || null,
      birthDate: form.birthDate || null,
      drivingExperience: experience === '' ? null : Number(experience),
    };

    setSubmitting(true);
    try {
      const res = await updateMyProfile(payload);
      onSaved(res.data);
    } catch (err) {
      // 401 — токен недействителен, выходим; остальные ошибки сервера показываем под формой
      if (err.response && err.response.status === 401) logout();
      setSubmitError(getErrorMessage(err));
      setSubmitting(false);
    }
  };

  return (
    <form className="form profile-form" onSubmit={handleSubmit} noValidate>
      <div className="profile-avatar-edit">
        <Avatar src={form.avatar} name={profile.username} id={profile.id} size="lg" />
        <div className="profile-avatar-controls">
          <div className="profile-avatar-buttons">
            <label className={compressing ? 'btn btn-secondary file-btn file-btn-disabled' : 'btn btn-secondary file-btn'}>
              {compressing ? 'Обработка...' : 'Выбрать файл'}
              <input type="file" accept="image/*" className="visually-hidden" disabled={compressing} onChange={handleFile} />
            </label>
            {form.avatar && (
              <button type="button" className="btn btn-danger-outline" onClick={handleRemoveAvatar}>
                Удалить аватар
              </button>
            )}
          </div>
          <small className="field-hint">
            Картинка сожмётся до {AVATAR_SIZE}×{AVATAR_SIZE} (JPEG), итог — не более {L.AVATAR_MAX_BYTES / 1024} КБ.
            {form.avatar && form.avatar !== initial.avatar && ` Размер после сжатия: ${Math.ceil(dataUrlBytes(form.avatar) / 1024)} КБ.`}
          </small>
          {avatarError && <small className="form-error">{avatarError}</small>}
        </div>
      </div>

      <label className="field">
        <span>Статус (необязательно)</span>
        <input
          name="status"
          value={form.status}
          onChange={handleChange}
          placeholder="Например: еду по маршруту Минск — Берлин"
          aria-invalid={Boolean(errors.status)}
        />
        <small className="field-hint">
          {len(form.status.trim())} / {L.STATUS_MAX}
        </small>
        {errors.status && <small className="form-error">{errors.status}</small>}
      </label>

      <div className="profile-form-row">
        <label className="field">
          <span>Дата рождения (необязательно)</span>
          <input
            type="date"
            name="birthDate"
            value={form.birthDate}
            max={maxDate}
            onChange={handleChange}
            aria-invalid={Boolean(errors.birthDate)}
          />
          <small className="field-hint">
            Возраст от {L.AGE_MIN} до {L.AGE_MAX} лет. На сайте показывается только возраст.
          </small>
          {errors.birthDate && <small className="form-error">{errors.birthDate}</small>}
        </label>

        <label className="field">
          <span>Водительский стаж, лет (необязательно)</span>
          <input
            name="drivingExperience"
            value={form.drivingExperience}
            onChange={handleChange}
            inputMode="numeric"
            placeholder={`${L.EXPERIENCE_MIN}–${L.EXPERIENCE_MAX}`}
            aria-invalid={Boolean(errors.drivingExperience)}
          />
          {errors.drivingExperience && <small className="form-error">{errors.drivingExperience}</small>}
        </label>
      </div>

      {submitError && <p className="form-error">{submitError}</p>}

      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={submitting || compressing}>
          {submitting ? 'Сохранение...' : 'Сохранить'}
        </button>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          Отмена
        </button>
      </div>
    </form>
  );
}
