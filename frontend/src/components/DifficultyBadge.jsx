import { DIFFICULTY_VIEW } from '../utils/routes';

// Бейдж сложности маршрута: цвет плюс значки ▲ (уровень читается и в чёрно-белом виде)
export default function DifficultyBadge({ difficulty }) {
  const view = DIFFICULTY_VIEW[difficulty] || DIFFICULTY_VIEW['Средний'];
  return (
    <span className={`route-diff ${view.className}`}>
      <span aria-hidden="true">{view.mark}</span> {difficulty}
    </span>
  );
}
