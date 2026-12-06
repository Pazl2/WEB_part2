import { Link } from 'react-router-dom';

// Ник пользователя со ссылкой на его публичный профиль (/users/:id).
// У старых и демо-записей id автора нет — тогда выводится обычный текст.
export default function UserLink({ id, children, className = '' }) {
  if (id == null) return <span className={className || undefined}>{children}</span>;
  return (
    <Link to={`/users/${id}`} className={`user-link ${className}`.trim()}>
      {children}
    </Link>
  );
}
