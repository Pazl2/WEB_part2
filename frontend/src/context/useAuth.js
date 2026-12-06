import { createContext, useContext } from 'react';

// Контекст авторизации вынесен в обычный .js-файл вместе с хуком, а провайдер лежит
// в AuthContext.jsx: так файл с компонентом экспортирует только компонент
// (требование eslint-plugin-react-refresh).
export const AuthContext = createContext(null);

// Хук доступа к сессии: { token, user, login, logout, authOpen, openAuth, closeAuth,
// profile, profileLoading, profileError, updateProfile, retryProfile }.
// profile — личный профиль (null, пока не загружен или пользователь не вошёл)
export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error('useAuth нужно вызывать внутри <AuthProvider>');
  }
  return value;
}
