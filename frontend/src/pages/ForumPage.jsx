import { useOutletContext } from 'react-router-dom';
import PostList from '../components/PostList';
import { useAuth } from '../context/useAuth';

// Страница форума: PostList получает props ровно в том виде, как раньше из App.jsx
export default function ForumPage() {
  const { token, user, logout } = useAuth();
  const { socket } = useOutletContext();

  return <PostList token={token} user={user} socket={socket} onAuthLost={logout} />;
}
