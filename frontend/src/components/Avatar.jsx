import { useState } from 'react';
import { getInitials } from '../utils/profile';
import '../styles/profile.css';

// Аватар пользователя. Размеры: sm (28 px), md (48 px), lg (112 px).
//   src   — data URL аватара; нет картинки (или она не загрузилась) — кружок с инициалами;
//   name  — ник: из него берутся инициалы и подпись для скринридера;
//   id    — id пользователя: от него зависит цвет кружка (у одного человека он всегда один и тот же).
const SIZES = ['sm', 'md', 'lg'];

// Оттенок по id: умножение на «золотой» угол даёт заметно разные цвета у соседних id.
// Насыщенность и яркость подобраны так, чтобы белые буквы читались на любом оттенке.
const colorOf = (id) => {
  const n = Number.isFinite(Number(id)) ? Math.abs(Number(id)) : 0;
  return `hsl(${Math.round(n * 137.508) % 360}, 52%, 38%)`;
};

export default function Avatar({ src, name, id, size = 'md', className = '' }) {
  // Запоминаем адрес, который не загрузился, чтобы вместо битой картинки показать инициалы
  const [failedSrc, setFailedSrc] = useState(null);
  const sizeClass = SIZES.includes(size) ? size : 'md';
  const showImage = Boolean(src) && failedSrc !== src;
  const label = name ? `Аватар пользователя ${name}` : 'Аватар пользователя';

  return (
    <span
      className={`avatar avatar-${sizeClass} ${className}`.trim()}
      style={showImage ? undefined : { backgroundColor: colorOf(id) }}
      role="img"
      aria-label={label}
    >
      {showImage ? (
        <img src={src} alt="" onError={() => setFailedSrc(src)} />
      ) : (
        <span className="avatar-initials" aria-hidden="true">
          {getInitials(name)}
        </span>
      )}
    </span>
  );
}
