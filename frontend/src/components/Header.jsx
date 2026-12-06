import { NavLink, Link } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import Avatar from './Avatar';

const NAV_ITEMS = [
  { to: '/', label: 'Форум', end: true },
  { to: '/routes', label: 'Маршруты' },
  { to: '/parkings', label: 'Стоянки' },
];

// Активный пункт получает класс nav-link-active
const linkClass = ({ isActive }) => (isActive ? 'nav-link nav-link-active' : 'nav-link');

export default function Header() {
  const { token, user, profile, openAuth, logout } = useAuth();

  return (
    <header className="header">
      <div className="header-inner">
        <div className="brand">
          <svg className="brand-mark" viewBox="0 0 48 32" aria-hidden="true">
            <rect x="1" y="4" width="28" height="18" rx="2" fill="currentColor" />
            <path d="M31 10h9l7 8v6H31z" fill="currentColor" />
            <circle cx="11" cy="26" r="4.5" fill="#1b1f2a" stroke="currentColor" strokeWidth="2.5" />
            <circle cx="38" cy="26" r="4.5" fill="#1b1f2a" stroke="currentColor" strokeWidth="2.5" />
          </svg>
          <div className="brand-text">
            <span className="brand-name">EuroTruck</span>
            <span className="brand-sub">Опыт дальнобойщиков</span>
          </div>
        </div>
        <nav className="nav" aria-label="Основная навигация">
          {NAV_ITEMS.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className={linkClass}>
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="header-user">
          {token ? (
            <>
              {/* Аватарка и ник ведут на страницу «Мой профиль» */}
              <Link
                to="/profile"
                className="header-profile"
                aria-label={`Мой профиль: ${user ? user.username || '' : ''}`}
                title="Мой профиль"
              >
                <Avatar
                  src={profile ? profile.avatar : null}
                  name={user ? user.username : ''}
                  id={user ? user.id : null}
                  size="sm"
                />
                <span className="user-email" title={user ? user.username || '' : ''}>
                  {user ? user.username || '' : ''}
                </span>
              </Link>
              {user && user.role === 'admin' && <span className="user-role">админ</span>}
              <button type="button" className="btn btn-outline-light" onClick={logout}>
                Выйти
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-primary" onClick={openAuth}>
              Войти
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
