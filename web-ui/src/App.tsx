import { useEffect, useState } from 'react'
import './App.css'
import ChatPage from './chat/ChatPage'
import ModelPage from './model/ModelPage'
import GalleryPage from './gallery/GalleryPage'
import { apiFetch } from './api'
import UserMenu from './components/UserMenu'

type AppTab = 'chat' | 'model' | 'gallery'
type AuthUser = {
  id?: string
  name?: string
  email?: string
  avatar?: string
  provider?: string
}

function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('chat')
  const [user, setUser] = useState<AuthUser | null>(null)

  useEffect(() => {
    apiFetch<{ user: AuthUser | null }>('/api/auth/me')
      .then((data) => setUser(data.user || null))
      .catch(() => setUser(null))
  }, [])

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' })
    } finally {
      setUser(null)
    }
  }

  const handleLoginGoogle = async () => {
    try {
      const data = await apiFetch<{ url?: string }>('/api/auth/google/login')
      if (data.url) {
        window.location.href = data.url
      }
    } catch (error) {
      console.error(error)
    }
  }

  const handleLoginTelegram = () => {
    alert('Telegram login скоро появится.')
  }

  return (
    <div className={`app ${activeTab === 'chat' ? '' : 'model-mode'}`}>
      <div className="app-tabs">
        <div className="app-tabs-left">
          <button
            className={`button secondary ${activeTab === 'chat' ? 'active' : ''}`}
            onClick={() => setActiveTab('chat')}
          >
            Chat
          </button>
          <button
            className={`button secondary ${activeTab === 'model' ? 'active' : ''}`}
            onClick={() => setActiveTab('model')}
          >
            AI Model
          </button>
          <button
            className={`button secondary ${activeTab === 'gallery' ? 'active' : ''}`}
            onClick={() => setActiveTab('gallery')}
          >
            Gallery
          </button>
        </div>
        <div className="app-tabs-right">
          <UserMenu
            user={user}
            onLogout={handleLogout}
            onLoginGoogle={handleLoginGoogle}
            onLoginTelegram={handleLoginTelegram}
          />
        </div>
      </div>

      {activeTab === 'chat' && <ChatPage isGuest={!user} />}
      {activeTab === 'model' && <ModelPage />}
      {activeTab === 'gallery' && <GalleryPage />}
    </div>
  )
}

export default App
