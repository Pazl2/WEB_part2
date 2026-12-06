import { useState } from 'react';
import { useAuth } from '../context/useAuth';
import useDocumentTitle from '../hooks/useDocumentTitle';
import useNotice from '../hooks/useNotice';
import StateView from '../components/StateView';
import Notification from '../components/Notification';
import Modal from '../components/Modal';
import ProfileCard from '../components/ProfileCard';
import ProfileForm from '../components/ProfileForm';
import '../styles/profile.css';

// Мой профиль (/profile, маршрут под ProtectedRoute). Профиль берётся из AuthContext:
// он загружается один раз после входа и обновляется после сохранения в окне редактирования.
export default function ProfilePage() {
  const { profile, profileLoading, profileError, updateProfile, retryProfile } = useAuth();
  const [editing, setEditing] = useState(false);
  const { notice, notify, closeNotice } = useNotice();

  useDocumentTitle('Мой профиль');

  // Профиль сохранён: окно закрывается, данные в контексте обновляются, показывается уведомление
  const handleSaved = (saved) => {
    updateProfile(saved);
    setEditing(false);
    notify('Профиль сохранён', 'success');
  };

  return (
    <section className="page page-detail profile-page">
      <Notification notice={notice} onClose={closeNotice} />

      <StateView
        loading={profileLoading || (!profile && !profileError)}
        loadingLabel="Загрузка профиля..."
        error={profileError}
        onRetry={retryProfile}
      >
        {profile && (
          <ProfileCard
            profile={profile}
            own
            actions={
              <button type="button" className="btn btn-secondary" onClick={() => setEditing(true)}>
                Редактировать
              </button>
            }
          />
        )}
      </StateView>

      {editing && profile && (
        <Modal title="Редактирование профиля" onClose={() => setEditing(false)}>
          {({ requestClose, setDirty }) => (
            <ProfileForm profile={profile} onSaved={handleSaved} onCancel={requestClose} onDirtyChange={setDirty} />
          )}
        </Modal>
      )}
    </section>
  );
}
