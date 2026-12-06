import { useOutletContext } from 'react-router-dom';
import PostList from '../components/PostList';
import { useAuth } from '../context/useAuth';
import useDocumentTitle from '../hooks/useDocumentTitle';

// Страница форума: PostList получает props ровно в том виде, как раньше из App.jsx
export default function ForumPage() {
  const { token, user, logout } = useAuth();
  const { socket } = useOutletContext();

  useDocumentTitle('Форум');

  return <PostList token={token} user={user} socket={socket} onAuthLost={logout} />;
}
