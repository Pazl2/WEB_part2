// Единый блок «пусто / не найдено» для всех страниц (классы .card и .empty из App.css).
// children — текст или текст с кнопкой (например, приглашение войти).
export default function EmptyState({ children }) {
  return (
    <div className="card empty" role="status">
      {children}
    </div>
  );
}
