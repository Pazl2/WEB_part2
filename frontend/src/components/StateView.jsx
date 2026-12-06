import Spinner from './Spinner';
import ErrorBox from './ErrorBox';
import EmptyState from './EmptyState';

// Единый показ состояний данных: загрузка / не найдено / ошибка / пусто / содержимое.
// Порядок приоритета именно такой. Все страницы используют этот компонент,
// поэтому тексты, роли (status/alert) и вид состояний везде одинаковые.
//   loading        — идёт загрузка (Spinner)
//   notFound       — сервер ответил 404 (notFoundText — что написать)
//   error          — текст ошибки; onRetry добавляет кнопку «Повторить»
//   isEmpty        — данных нет (emptyText — что написать, emptyAction — необязательная кнопка)
export default function StateView({
  loading = false,
  loadingLabel,
  notFound = false,
  notFoundText = 'Не найдено',
  error = null,
  onRetry,
  isEmpty = false,
  emptyText = 'Ничего не найдено',
  emptyAction = null,
  children,
}) {
  if (loading) return <Spinner label={loadingLabel} />;
  if (notFound) return <EmptyState>{notFoundText}</EmptyState>;
  if (error) return <ErrorBox message={error} onRetry={onRetry} />;
  if (isEmpty) {
    return (
      <EmptyState>
        <p>{emptyText}</p>
        {emptyAction}
      </EmptyState>
    );
  }
  return children;
}
