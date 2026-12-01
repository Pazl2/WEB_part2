// Единый блок ошибки для всех страниц: сообщение и (необязательно) кнопка «Повторить».
// Внешний вид задаёт класс .error-box из App.css.
export default function ErrorBox({ message, onRetry }) {
  return (
    <div className="error-box" role="alert">
      <p>{message}</p>
      {onRetry && (
        <button type="button" className="btn btn-danger" onClick={onRetry}>
          Повторить
        </button>
      )}
    </div>
  );
}
