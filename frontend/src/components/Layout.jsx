import { useEffect, useRef, useCallback } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import Header from './Header';
import AuthModal from './AuthModal';
import Chat from './Chat';
import useSocket from '../hooks/useSocket';
import { useAuth } from '../context/useAuth';
import '../styles/nav.css';
import '../styles/layout.css';
import '../styles/states.css';

// Общий каркас всех страниц: шапка с навигацией, содержимое маршрута, окно входа и чат.
export default function Layout() {
  const { token, user, authOpen, openAuth, closeAuth, login, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  // Страница, на которую нужно вернуться после входа (её запомнил ProtectedRoute)
  const returnToRef = useRef(null);

  // WebSocket-соединение живёт, пока пользователь вошёл. Если сервер отказал из-за
  // токена (просрочен, пользователь удалён), выходим из аккаунта, как и при 401 в REST.
  const { socket, status } = useSocket(token, logout);

  // ProtectedRoute прислал authRequired: открываем окно входа и запоминаем, куда вернуться.
  // state очищаем, чтобы окно не открывалось снова при обновлении страницы.
  useEffect(() => {
    const state = location.state;
    if (!state || !state.authRequired) return;
    navigate(location.pathname + location.search, { replace: true, state: null });
    if (!token) {
      returnToRef.current = state.from || null;
      openAuth();
    }
  }, [location, token, navigate, openAuth]);

  const handleLogin = useCallback(
    (newToken, newUser) => {
      login(newToken, newUser);
      const from = returnToRef.current;
      returnToRef.current = null;
      if (from) navigate(`${from.pathname}${from.search || ''}${from.hash || ''}`, { replace: true });
    },
    [login, navigate]
  );

  // Окно закрыли без входа — возвращаться некуда
  const handleClose = useCallback(() => {
    returnToRef.current = null;
    closeAuth();
  }, [closeAuth]);

  return (
    <>
      <Header />
      <main className="container">
        <Outlet context={{ socket }} />
      </main>
      {authOpen && <AuthModal onClose={handleClose} onLogin={handleLogin} />}
      {token && user && <Chat socket={socket} status={status} user={user} />}
    </>
  );
}
