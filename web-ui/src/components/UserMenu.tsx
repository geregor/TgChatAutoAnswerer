import { useState } from 'react'

type User = {
  id?: string
  name?: string
  email?: string
  avatar?: string
  provider?: string
}

type UserMenuProps = {
  user: User | null
  onLogout: () => void
  onLoginGoogle: () => void
  onLoginTelegram: () => void
}

function UserMenu({ user, onLogout, onLoginGoogle, onLoginTelegram }: UserMenuProps) {
  const [open, setOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)

  if (!user) {
    return (
      <div className="user-menu">
        <div className="user-guest">Guest</div>
        <div className="user-auth-actions">
          <button className="button primary" onClick={onLoginGoogle}>
            Войти через Google
          </button>
          <button className="button secondary" onClick={onLoginTelegram}>
            Telegram (скоро)
          </button>
        </div>
      </div>
    )
  }

  const displayName = user.name || user.email || 'User'

  return (
    <div className="user-menu">
      <button className="user-chip" onClick={() => setOpen((prev) => !prev)}>
        {user.avatar ? (
          <img className="user-avatar" src={user.avatar} alt={displayName} />
        ) : (
          <div className="user-avatar placeholder">{displayName.slice(0, 1).toUpperCase()}</div>
        )}
        <div className="user-meta">
          <div className="user-name">{displayName}</div>
          {user.email ? <div className="user-email">{user.email}</div> : null}
        </div>
        <span className="user-caret">▾</span>
      </button>

      {open && (
        <div className="user-dropdown">
          <button
            className="button secondary"
            onClick={() => {
              setProfileOpen(true)
              setOpen(false)
            }}
          >
            Профиль
          </button>
          <button className="button danger" onClick={onLogout}>
            Выйти
          </button>
        </div>
      )}

      {profileOpen && (
        <div className="modal-backdrop" onClick={() => setProfileOpen(false)}>
          <div className="modal-card" onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
              <h3>Профиль</h3>
              <button className="button secondary" onClick={() => setProfileOpen(false)}>
                Закрыть
              </button>
            </div>
            <div className="profile-row">
              <span>Имя</span>
              <strong>{user.name || '—'}</strong>
            </div>
            <div className="profile-row">
              <span>Email</span>
              <strong>{user.email || '—'}</strong>
            </div>
            <div className="profile-row">
              <span>Провайдер</span>
              <strong>{user.provider || '—'}</strong>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default UserMenu
