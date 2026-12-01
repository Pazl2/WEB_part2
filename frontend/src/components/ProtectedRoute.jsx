import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/useAuth';

// Защищённый маршрут: без токена отправляет на главную и просит Layout открыть окно входа.
// Откуда пришли (from) передаём в state, чтобы после входа вернуть пользователя назад.
// Это лишь удобство интерфейса: реальные права проверяет сервер.
export default function ProtectedRoute({ children }) {
  const { token } = useAuth();
  const location = useLocation();

  if (!token) {
    return <Navigate to="/" replace state={{ authRequired: true, from: location }} />;
  }
  return children;
}
