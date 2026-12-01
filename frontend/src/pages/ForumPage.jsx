import { useEffect } from 'react';
import { useOutletContext } from 'react-router-dom';
import PostList from '../components/PostList';
import { useAuth } from '../context/useAuth';

// Страница форума: PostList получает props ровно в том виде, как раньше из App.jsx
export default function ForumPage() {
  const { token, user, logout } = useAuth();
  const { socket } = useOutletContext();

  // Заголовок вкладки в едином формате «Раздел — EuroTruck»
  useEffect(() => {
    document.title = 'Форум — EuroTruck';
  }, []);

  return <PostList token={token} user={user} socket={socket} onAuthLost={logout} />;
}
