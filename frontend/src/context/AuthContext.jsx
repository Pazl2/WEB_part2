import { useState, useEffect, useCallback, useMemo } from 'react';
import { getMe, getMyProfile, getErrorMessage } from '../api';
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
  // Профиль загружается один раз после входа и хранится здесь. token в состоянии нужен,
  // чтобы профиль прежнего пользователя не показывался после выхода или смены аккаунта.
  const [profileState, setProfileState] = useState({ token: null, data: null, error: null });
  const [profileTick, setProfileTick] = useState(0);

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

  // Загрузка своего профиля: при входе, при восстановлении сессии и по кнопке «Повторить»
  useEffect(() => {
    if (!token) return undefined;
    let cancelled = false;
    getMyProfile()
      .then((res) => {
        if (!cancelled) setProfileState({ token, data: res.data, error: null });
      })
      .catch((err) => {
        if (cancelled) return;
        if (err.response && err.response.status === 401) logout();
        setProfileState({ token, data: null, error: getErrorMessage(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [token, profileTick, logout]);

  const isCurrent = Boolean(token) && profileState.token === token;
  const profile = isCurrent ? profileState.data : null;
  const profileError = isCurrent ? profileState.error : null;
  // Пока ответ для текущего токена не получен, профиль считается загружаемым
  const profileLoading = Boolean(token) && !isCurrent;

  // Профиль сохранён: подставляем ответ сервера, повторная загрузка не нужна
  const updateProfile = useCallback(
    (data) => setProfileState({ token: localStorage.getItem('token'), data, error: null }),
    []
  );

  // Повторная загрузка после ошибки: состояние сбрасывается, и запрос идёт заново
  const retryProfile = useCallback(() => {
    setProfileState({ token: null, data: null, error: null });
    setProfileTick((n) => n + 1);
  }, []);

  const value = useMemo(
    () => ({
      token,
      user,
      login,
      logout,
      authOpen,
      openAuth,
      closeAuth,
      profile,
      profileLoading,
      profileError,
      updateProfile,
      retryProfile,
    }),
    [token, user, login, logout, authOpen, openAuth, closeAuth, profile, profileLoading, profileError, updateProfile, retryProfile]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
