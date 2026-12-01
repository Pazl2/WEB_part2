import { useState, useEffect, useCallback, useMemo } from 'react';
import { getMe } from '../api';
import { AuthContext } from './useAuth';

function readStoredUser() {
  try {
    return JSON.parse(localStorage.getItem('user')) || null;
  } catch {
    return null;
  }
}

// Глобальное состояние авторизации: сессия (token, user), вход/выход и окно входа.
// Раньше всё это лежало в App.jsx.
export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem('token'));
  // user = { id, email, username, role }. Роль нужна только для отображения кнопок:
  // реальные права проверяет сервер.
  const [user, setUser] = useState(() => (localStorage.getItem('token') ? readStoredUser() : null));
  const [authOpen, setAuthOpen] = useState(false);

  // Вызывается после успешного подтверждения кода 2FA
  const login = useCallback((newToken, newUser) => {
    localStorage.setItem('token', newToken);
    localStorage.setItem('user', JSON.stringify(newUser));
    setToken(newToken);
    setUser(newUser);
    setAuthOpen(false);
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    setToken(null);
    setUser(null);
  }, []);

  const openAuth = useCallback(() => setAuthOpen(true), []);
  const closeAuth = useCallback(() => setAuthOpen(false), []);

  // При загрузке сверяем сохранённую сессию с сервером: подтягиваем актуальную роль
  // и выходим, если токен просрочен или пользователя удалили.
  useEffect(() => {
    if (!localStorage.getItem('token')) return;
    getMe()
      .then((res) => {
        const fresh = {
          id: res.data.id,
          email: res.data.email,
          username: res.data.username,
          role: res.data.role,
        };
        localStorage.setItem('user', JSON.stringify(fresh));
        setUser(fresh);
      })
      .catch((err) => {
        if (err.response && err.response.status === 401) logout();
      });
  }, [logout]);

  const value = useMemo(
    () => ({ token, user, login, logout, authOpen, openAuth, closeAuth }),
    [token, user, login, logout, authOpen, openAuth, closeAuth]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
