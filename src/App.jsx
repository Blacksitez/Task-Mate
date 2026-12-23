import { useEffect, useMemo, useState } from 'react'
import { supabase } from './lib/supabase'

const DEFAULT_AVATAR = `${import.meta.env.BASE_URL}profile-default.jpg`
const FILTERS = [
  ['all', 'ทุกงาน'],
  ['open', 'ยังไม่เสร็จ'],
  ['mine', 'งานของฉัน'],
  ['done', 'เสร็จแล้ว'],
]
const MODAL_TITLES = {
  task: 'เพิ่มงาน',
  section: 'เพิ่มหัวข้อ',
  rename: 'เปลี่ยนชื่อลิสต์',
  private: 'สร้างลิสต์ส่วนตัว',
  group: 'ลิสต์กลุ่ม',
  lists: 'ลิสต์ทั้งหมด',
  auth: 'เข้าสู่ระบบ',
  profile: 'โปรไฟล์ของฉัน',
}
const initialList = { id: 'private-default', title: 'ลิสต์ส่วนตัว', room: '', sections: [
  { id: 's1', name: 'งานที่ต้องทำ', desc: 'รายการงานในลิสต์นี้', tasks: [] },
] }

function readLists() {
  try {
    const value = localStorage.getItem('task-mate-lists-v1')
    if (value) {
      const lists = JSON.parse(value).filter(list => list.title?.trim() !== 'ทริปเชียงใหม่')
      return lists.length ? lists : [initialList]
    }
    const old = JSON.parse(localStorage.getItem('task-mate-list-v1') || localStorage.getItem('daylist-v1') || 'null')
    return old && old.title?.trim() !== 'ทริปเชียงใหม่' ? [{ ...old, id: 'private-default' }] : [initialList]
  } catch { return [initialList] }
}

const errorText = error => error?.message || 'เกิดปัญหาในการเชื่อมต่อ ลองอีกครั้ง'
const roomCode = () => String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000))
const normalizeTask = task => ({ id: task.id, sectionId: task.section_id, title: task.title, done: task.done, assignee: task.assignee_name || task.profiles?.display_name || '', assigneeId: task.assignee_id, due: task.due_date || '', note: task.note || '', reminder: task.reminder_days ? String(task.reminder_days) : '', links: (task.task_links || []).map(link => ({ id: link.id, name: link.label, url: link.url })) })

function App() {
  const [localLists, setLocalLists] = useState(readLists)
  const [selectedLocalId, setSelectedLocalId] = useState(() => localStorage.getItem('task-mate-selected-v1') || 'private-default')
  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(() => { try { return JSON.parse(localStorage.getItem('task-mate-profile-v1') || '{"display_name":"","avatar_url":""}') } catch { return { display_name: '', avatar_url: '' } } })
  const [remoteBoards, setRemoteBoards] = useState([])
  const [remoteBoard, setRemoteBoard] = useState(null)
  const [selectedRemoteId, setSelectedRemoteId] = useState('')
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [modal, setModal] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  const [avatarPreview, setAvatarPreview] = useState('')
  const [notificationsEnabled, setNotificationsEnabled] = useState(() => localStorage.getItem('task-mate-notifications-v1') === 'true')
  const message = notice?.text || ''
  function setMessage(text, type = 'success') {
    setNotice(text ? { text, type } : null)
  }
  const [authEmail, setAuthEmail] = useState('')
  const [authSent, setAuthSent] = useState(false)
  const [editingTask, setEditingTask] = useState(null)
  const [editingSection, setEditingSection] = useState(null)
  const isShared = Boolean(selectedRemoteId)
  const board = isShared ? remoteBoard : (localLists.find(list => list.id === selectedLocalId) || localLists[0])
  const tasks = (board?.sections || []).flatMap(section => section.tasks || [])
  const complete = tasks.filter(task => task.done).length
  const progress = tasks.length ? Math.round(complete / tasks.length * 100) : 0

  useEffect(() => { localStorage.setItem('task-mate-lists-v1', JSON.stringify(localLists)) }, [localLists])
  useEffect(() => { localStorage.setItem('task-mate-selected-v1', selectedLocalId) }, [selectedLocalId])
  useEffect(() => { localStorage.setItem('task-mate-notifications-v1', String(notificationsEnabled)) }, [notificationsEnabled])
  useEffect(() => { if (!session) localStorage.setItem('task-mate-profile-v1', JSON.stringify(profile)) }, [profile, session])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), notice.type === 'error' ? 7000 : 4500)
    return () => window.clearTimeout(timer)
  }, [notice])
  useEffect(() => () => {
    if (avatarPreview.startsWith('blob:')) URL.revokeObjectURL(avatarPreview)
  }, [avatarPreview])
  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => setSession(nextSession))
    return () => listener.subscription.unsubscribe()
  }, [])

  async function loadProfile(userId) {
    const { data } = await supabase.from('profiles').select('display_name, avatar_url').eq('id', userId).maybeSingle()
    setProfile(data || { display_name: '', avatar_url: '' })
  }

  async function loadBoards(userId) {
    const { data, error } = await supabase.from('task_boards').select('id, name, invite_code').order('created_at')
    if (error) throw error
    setRemoteBoards(data || [])
    if (data?.length && !data.some(item => item.id === selectedRemoteId)) await openRemoteBoard(data[0].id, data[0])
    if (!data?.length) { setSelectedRemoteId(''); setRemoteBoard(null) }
    await loadProfile(userId)
  }

  async function openRemoteBoard(id, boardInfo = null) {
    const { data, error } = await supabase.from('sections').select('id, board_id, name, description, position, tasks(id, section_id, title, note, assignee_name, assignee_id, done, due_date, reminder_days, position, task_links(id, label, url))').eq('board_id', id).order('position')
    if (error) throw error
    let selected = boardInfo || remoteBoards.find(item => item.id === id)
    if (!selected) {
      const result = await supabase.from('task_boards').select('id, name, invite_code').eq('id', id).single()
      if (result.error) throw result.error
      selected = result.data
    }
    setSelectedRemoteId(id)
    setRemoteBoard({ id, title: selected?.name || '', room: selected?.invite_code || '', sections: (data || []).map(section => ({ id: section.id, name: section.name, desc: section.description, tasks: (section.tasks || []).map(normalizeTask) })) })
  }

  useEffect(() => {
    if (!session?.user?.id || !supabase) return
    loadBoards(session.user.id).catch(error => setMessage(errorText(error), 'error'))
  }, [session?.user?.id])

  useEffect(() => {
    if (!isShared || !selectedRemoteId || !supabase) return
    const channel = supabase.channel(`board-${selectedRemoteId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sections', filter: `board_id=eq.${selectedRemoteId}` }, () => openRemoteBoard(selectedRemoteId).catch(error => setMessage(errorText(error), 'error')))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, () => openRemoteBoard(selectedRemoteId).catch(error => setMessage(errorText(error), 'error')))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_links' }, () => openRemoteBoard(selectedRemoteId).catch(error => setMessage(errorText(error), 'error')))
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [isShared, selectedRemoteId, session?.user?.id])

  useEffect(() => {
    if (!notificationsEnabled || !('Notification' in window) || Notification.permission !== 'granted') return
    const checkReminders = () => {
      const today = new Date(); today.setHours(0, 0, 0, 0)
      tasks.forEach(task => {
        if (task.done || !task.due || !task.reminder) return
        const due = new Date(`${task.due}T00:00:00`)
        const days = Math.round((due - today) / 86400000)
        const key = `task-mate-reminder-${task.id}-${task.due}-${task.reminder}`
        if (days === Number(task.reminder) && !localStorage.getItem(key)) {
          new Notification('งานใกล้ถึงกำหนด', { body: `${task.title} ครบกำหนด ${due.toLocaleDateString('th-TH')}` })
          localStorage.setItem(key, '1')
        }
      })
    }
    checkReminders()
    const timer = window.setInterval(checkReminders, 60000)
    return () => window.clearInterval(timer)
  }, [tasks, notificationsEnabled])

  const visibleSections = useMemo(() => (board?.sections || []).map(section => ({ ...section, visibleTasks: section.tasks.filter(task => {
    const matches = filter === 'all' || (filter === 'open' && !task.done) || (filter === 'done' && task.done) || (filter === 'mine' && task.assignee === (profile.display_name || 'แพรว') && !task.done)
    return matches && (!search || `${task.title} ${task.note}`.toLowerCase().includes(search.toLowerCase()))
  }) })).filter(section => filter === 'all' || section.visibleTasks.length), [board, filter, search, profile.display_name])

  function updateLocal(mutator) { setLocalLists(current => current.map(item => item.id === selectedLocalId ? mutator(item) : item)) }

  async function sendLogin(event) {
    event.preventDefault(); setBusy(true); setMessage('')
    const { error } = await supabase.auth.signInWithOtp({ email: authEmail, options: { emailRedirectTo: `${window.location.origin}${import.meta.env.BASE_URL}` } })
    setBusy(false)
    if (error) setMessage(errorText(error), 'error'); else setAuthSent(true)
  }

  async function ensureGuestSession(displayName) {
    if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase')

    let activeSession = session
    if (!activeSession) {
      const { data, error } = await supabase.auth.getSession()
      if (error) throw error
      activeSession = data.session
    }

    if (!activeSession) {
      const { data, error } = await supabase.auth.signInAnonymously({
        options: { data: { display_name: displayName } },
      })
      if (error) throw error
      activeSession = data.session
      setSession(activeSession)
    }

    const avatarUrl = activeSession.user.is_anonymous ? '' : profile.avatar_url || ''
    const { error } = await supabase.from('profiles').upsert({
      id: activeSession.user.id,
      display_name: displayName,
      avatar_url: avatarUrl,
      updated_at: new Date().toISOString(),
    })
    if (error) throw error

    setProfile({ display_name: displayName, avatar_url: avatarUrl })
    return activeSession
  }

  async function createBoard(event) {
    event.preventDefault()
    setBusy(true)
    try {
      const form = new FormData(event.currentTarget)
      const name = String(form.get('name')).trim()
      const displayName = String(form.get('displayName')).trim()
      const activeSession = await ensureGuestSession(displayName)
      const { data, error } = await supabase
        .from('task_boards')
        .insert({ name, invite_code: roomCode(), owner_id: activeSession.user.id })
        .select('id, name, invite_code')
        .single()
      if (error) throw error

      const { error: memberError } = await supabase.from('board_members').insert({
        board_id: data.id,
        user_id: activeSession.user.id,
        role: 'owner',
      })
      if (memberError) throw memberError

      const { error: sectionError } = await supabase.from('sections').insert({
        board_id: data.id,
        name: 'งานที่ต้องทำ',
        description: 'รายการงานในลิสต์นี้',
        position: 0,
      })
      if (sectionError) throw sectionError

      setRemoteBoards(current => [...current, data])
      setModal('')
      await openRemoteBoard(data.id, data)
      setMessage(`สร้างลิสต์แล้ว รหัสเชิญ ${data.invite_code}`)
    } catch (error) {
      setMessage(errorText(error), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function joinBoard(event) {
    event.preventDefault()
    setBusy(true)
    try {
      const form = new FormData(event.currentTarget)
      const code = String(form.get('code')).trim().toUpperCase()
      const displayName = String(form.get('displayName')).trim()
      const activeSession = await ensureGuestSession(displayName)
      const { data: id, error } = await supabase.rpc('join_board_by_code', {
        invite_code_input: code,
      })
      if (error) throw error

      await loadBoards(activeSession.user.id)
      await openRemoteBoard(id)
      setModal('')
      setMessage('เข้าร่วมลิสต์กลุ่มแล้ว')
    } catch (error) {
      setMessage(errorText(error), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function saveProfile(event) {
    event.preventDefault()
    const form = event.currentTarget; const name = String(new FormData(form).get('name')).trim(); const image = form.elements.avatar.files[0]
    let avatarUrl = profile.avatar_url || ''
    if (!session) {
      if (image) {
        if (image.size > 2 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(image.type)) { setMessage('เลือกรูป JPG, PNG หรือ WebP ขนาดไม่เกิน 2 MB', 'error'); return }
        avatarUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(image) })
      }
      setProfile({ display_name: name, avatar_url: avatarUrl }); setModal(''); setAvatarPreview(''); setMessage('บันทึกโปรไฟล์ในอุปกรณ์นี้แล้ว'); return
    }
    setBusy(true)
    if (image) {
      if (image.size > 2 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(image.type)) { setMessage('เลือกรูป JPG, PNG หรือ WebP ขนาดไม่เกิน 2 MB', 'error'); setBusy(false); return }
      const path = `${session.user.id}/avatar-${Date.now()}.${image.type.split('/')[1]}`
      const { error: uploadError } = await supabase.storage.from('profile-avatars').upload(path, image)
      if (uploadError) { setMessage(errorText(uploadError), 'error'); setBusy(false); return }
      avatarUrl = supabase.storage.from('profile-avatars').getPublicUrl(path).data.publicUrl
    }
    const { error } = await supabase.from('profiles').upsert({ id: session.user.id, display_name: name, avatar_url: avatarUrl, updated_at: new Date().toISOString() })
    if (error) setMessage(errorText(error), 'error'); else { setProfile({ display_name: name, avatar_url: avatarUrl }); setModal(''); setAvatarPreview(''); setMessage('บันทึกโปรไฟล์แล้ว') }
    setBusy(false)
  }

  async function addTask(event) {
    event.preventDefault(); const form = new FormData(event.currentTarget); const sectionId = form.get('section'); const title = String(form.get('title')).trim()
    const links = String(form.get('links') || '').split('\n').map(line => { const [name, url] = line.split(',').map(value => value.trim()); return name && url ? { name, url: /^https?:\/\//i.test(url) ? url : `https://${url}` } : null }).filter(Boolean)
    const taskData = { title, note: form.get('note') || '', due: form.get('due') || '', reminder: form.get('reminder') || '', assignee: form.get('assignee') || profile.display_name || 'แพรว', links }
    if (!isShared) {
      updateLocal(item => {
        let task = editingTask ? { ...editingTask, ...taskData } : { id: crypto.randomUUID(), ...taskData, done: false }
        return { ...item, sections: item.sections.map(section => ({ ...section, tasks: [...section.tasks.filter(current => current.id !== editingTask?.id), ...(section.id === sectionId ? [task] : [])] })) }
      })
    } else {
      const values = { section_id: sectionId, title, note: taskData.note, assignee_name: taskData.assignee, due_date: taskData.due || null, reminder_days: taskData.reminder || null, assignee_id: taskData.assignee === profile.display_name ? session.user.id : null }
      let taskId = editingTask?.id
      if (editingTask) {
        const { error } = await supabase.from('tasks').update(values).eq('id', taskId)
        if (error) { setMessage(errorText(error), 'error'); return }
        const { error: linkError } = await supabase.from('task_links').delete().eq('task_id', taskId)
        if (linkError) { setMessage(errorText(linkError), 'error'); return }
      } else {
        const { data, error } = await supabase.from('tasks').insert({ ...values, created_by: session.user.id }).select('id').single()
        if (error) { setMessage(errorText(error), 'error'); return }
        taskId = data.id
      }
      if (links.length) { const { error: linkError } = await supabase.from('task_links').insert(links.map(link => ({ task_id: taskId, label: link.name, url: link.url, created_by: session.user.id }))); if (linkError) setMessage(errorText(linkError), 'error') }
      await openRemoteBoard(selectedRemoteId)
    }
    setModal(''); setEditingTask(null); setMessage(editingTask ? 'บันทึกการแก้ไขแล้ว' : 'บันทึกงานแล้ว')
  }

  async function toggleTask(task) {
    if (!isShared) updateLocal(item => ({ ...item, sections: item.sections.map(section => ({ ...section, tasks: section.tasks.map(current => current.id === task.id ? { ...current, done: !current.done } : current) })) }))
    else { const { error } = await supabase.from('tasks').update({ done: !task.done }).eq('id', task.id); if (error) setMessage(errorText(error), 'error'); else await openRemoteBoard(selectedRemoteId) }
  }

  async function deleteTask(task) {
    if (!window.confirm(`ลบงาน "${task.title}" หรือไม่`)) return
    setBusy(true)
    if (!isShared) updateLocal(item => ({ ...item, sections: item.sections.map(section => ({ ...section, tasks: section.tasks.filter(current => current.id !== task.id) })) }))
    else {
      const { error } = await supabase.from('tasks').delete().eq('id', task.id)
      if (error) { setMessage(errorText(error), 'error'); setBusy(false); return }
      await openRemoteBoard(selectedRemoteId)
    }
    setBusy(false); setModal(''); setEditingTask(null); setMessage('ลบงานแล้ว')
  }

  async function addSection(event) {
    event.preventDefault(); const form = new FormData(event.currentTarget); const name = String(form.get('name')).trim(); const desc = String(form.get('desc')).trim()
    if (!isShared) updateLocal(item => ({ ...item, sections: editingSection ? item.sections.map(section => section.id === editingSection.id ? { ...section, name, desc } : section) : [...item.sections, { id: crypto.randomUUID(), name, desc, tasks: [] }] }))
    else if (editingSection) { const { error } = await supabase.from('sections').update({ name, description: desc }).eq('id', editingSection.id); if (error) setMessage(errorText(error), 'error'); else await openRemoteBoard(selectedRemoteId) }
    else { const { error } = await supabase.from('sections').insert({ board_id: selectedRemoteId, name, description: desc, position: board.sections.length }); if (error) setMessage(errorText(error), 'error'); else await openRemoteBoard(selectedRemoteId) }
    setModal(''); setEditingSection(null); setMessage(editingSection ? 'บันทึกหัวข้อแล้ว' : 'เพิ่มหัวข้อแล้ว')
  }

  async function renameBoard(event) {
    event.preventDefault(); const name = String(new FormData(event.currentTarget).get('name')).trim()
    if (!isShared) updateLocal(item => ({ ...item, title: name }))
    else { const { error } = await supabase.from('task_boards').update({ name }).eq('id', selectedRemoteId); if (error) setMessage(errorText(error), 'error'); else { setRemoteBoards(current => current.map(item => item.id === selectedRemoteId ? { ...item, name } : item)); setRemoteBoard(current => ({ ...current, title: name })) } }
    setModal('')
  }

  function createPrivateList(event) {
    event.preventDefault(); const name = String(new FormData(event.currentTarget).get('name')).trim(); const list = { ...initialList, id: crypto.randomUUID(), title: name, sections: [{ id: crypto.randomUUID(), name: 'งานที่ต้องทำ', desc: 'รายการงานในลิสต์นี้', tasks: [] }] }
    setLocalLists(current => [...current, list]); setSelectedLocalId(list.id); setSelectedRemoteId(''); setRemoteBoard(null); setModal('')
  }

  async function deleteBoard() {
    if (!board || !window.confirm(`ลบลิสต์ "${board.title}" และงานทั้งหมดในลิสต์นี้หรือไม่`)) return
    if (!isShared) {
      const remaining = localLists.filter(item => item.id !== selectedLocalId)
      const nextLists = remaining.length ? remaining : [initialList]
      setLocalLists(nextLists); setSelectedLocalId(nextLists[0].id); setSelectedRemoteId(''); setRemoteBoard(null)
      setMessage('ลบลิสต์แล้ว')
      return
    }
    setBusy(true)
    const { error } = await supabase.from('task_boards').delete().eq('id', selectedRemoteId)
    setBusy(false)
    if (error) { setMessage(errorText(error), 'error'); return }
    const remaining = remoteBoards.filter(item => item.id !== selectedRemoteId)
    setRemoteBoards(remaining); setSelectedRemoteId(''); setRemoteBoard(null)
    setMessage('ลบลิสต์กลุ่มแล้ว')
  }

  async function copyRoom() { await navigator.clipboard?.writeText(board?.room || ''); setMessage('คัดลอกรหัสห้องแล้ว') }
  async function toggleNotifications() {
    if (notificationsEnabled) {
      setNotificationsEnabled(false)
      setMessage('ปิดการแจ้งเตือนแล้ว')
      return
    }
    if (!('Notification' in window)) {
      setMessage('เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือน', 'warning')
      return
    }

    const permission = Notification.permission === 'default'
      ? await Notification.requestPermission()
      : Notification.permission
    if (permission === 'granted') {
      setNotificationsEnabled(true)
      setMessage('เปิดการแจ้งเตือนแล้ว')
    } else {
      setMessage('ยังไม่ได้รับอนุญาต โปรดเปิดการแจ้งเตือนในการตั้งค่าเบราว์เซอร์', 'warning')
    }
  }

  const userName = profile.display_name || session?.user?.email?.split('@')[0] || 'โปรไฟล์'
  function openProfile() {
    setAvatarPreview(profile.avatar_url || DEFAULT_AVATAR)
    setModal('profile')
  }
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">TM</span>
          <span>Task Mate</span>
        </div>
        <section className="sidebar-section">
          <div className="sidebar-section-heading">
            <p className="nav-label">ลิสต์ส่วนตัว</p>
            <button className="sidebar-add" aria-label="สร้างลิสต์ส่วนตัว" onClick={() => setModal('private')}>เพิ่ม</button>
          </div>
          <div className="sidebar-list">
            {localLists.map(list => (
              <button
                className={`nav-item ${!isShared && list.id === selectedLocalId ? 'selected' : ''}`}
                key={list.id}
                onClick={() => {
                  setSelectedLocalId(list.id)
                  setSelectedRemoteId('')
                  setRemoteBoard(null)
                }}
              >
                {list.title}
              </button>
            ))}
          </div>
        </section>

        <section className="sidebar-section shared-sidebar-section">
          <div className="sidebar-section-heading">
            <p className="nav-label">ลิสต์กลุ่ม</p>
            <button className="sidebar-add" aria-label="สร้างหรือเข้าร่วมลิสต์กลุ่ม" onClick={() => setModal('group')}>จัดการ</button>
          </div>
          <div className="sidebar-list">
            {remoteBoards.map(item => (
              <button
                className={`nav-item ${selectedRemoteId === item.id ? 'selected' : ''}`}
                key={item.id}
                onClick={() => openRemoteBoard(item.id).catch(error => setMessage(errorText(error), 'error'))}
              >
                {item.name}
              </button>
            ))}
            {!remoteBoards.length && <p className="sidebar-empty">ยังไม่มีลิสต์กลุ่ม</p>}
          </div>
        </section>
        <button className="profile-button" onClick={openProfile}>
          <img className="avatar" src={profile.avatar_url || DEFAULT_AVATAR} alt="รูปโปรไฟล์" />
          <span>
            <b>{userName}</b>
            <small>{session?.user?.is_anonymous ? 'สมาชิกแบบไม่ใช้อีเมล' : session ? 'บัญชี Supabase' : 'โปรไฟล์ในอุปกรณ์นี้'}</small>
          </span>
        </button>
      </aside>

      <main className="main">
        <header className="topbar">
          <span>พื้นที่งาน {board?.title || 'ลิสต์ส่วนตัว'}</span>
          <div className="top-actions">
            <button
              className={`secondary notification-toggle ${notificationsEnabled ? 'is-on' : 'is-off'}`}
              aria-pressed={notificationsEnabled}
              onClick={toggleNotifications}
            >
              {notificationsEnabled ? 'ปิดการแจ้งเตือน' : 'เปิดการแจ้งเตือน'}
            </button>
            {isShared && <button className="secondary" onClick={copyRoom}>คัดลอกรหัสเชิญ</button>}
          </div>
        </header>

        <section className="board-bar">
          <span className="board-icon">ลิสต์</span>
          <div className="board-heading">
            <b>{board?.title || 'ลิสต์ส่วนตัว'}</b>
            <small>
              {isShared ? `ลิสต์กลุ่ม รหัส ${board?.room || ''}` : 'ลิสต์ส่วนตัว บันทึกในอุปกรณ์นี้'}
            </small>
          </div>
          <button className="text-button" onClick={() => setModal('rename')}>เปลี่ยนชื่อ</button>
          <button className="text-button delete-list-button" disabled={busy} onClick={deleteBoard}>
            ลบลิสต์
          </button>
        </section>

        <section className="welcome">
          <div>
            <span className="overline">ภาพรวม</span>
            <h1>{board?.title || 'ลิสต์ส่วนตัว'}</h1>
            <p>{isShared ? 'สมาชิกในกลุ่มแก้ไขรายการนี้ร่วมกันได้' : 'จัดงานส่วนตัวไว้ในที่เดียว แล้วทำทีละรายการ'}</p>
          </div>
          <div className="welcome-actions">
            <button className="secondary" onClick={() => setModal('section')}>เพิ่มหัวข้อ</button>
            <button className="primary" onClick={() => setModal('task')}>เพิ่มงาน</button>
          </div>
        </section>

        <section className="summary-grid">
          <div className={`summary progress-summary ${progress === 100 ? 'is-complete' : 'is-progress'}`}>
            <div className="progress-summary-heading">
              <div>
                <small>ความคืบหน้าทั้งหมด</small>
                <b>{complete} จาก {tasks.length} งาน</b>
              </div>
              <strong>{progress}%</strong>
            </div>
            <div
              className="progress-meter"
              role="progressbar"
              aria-label="ความคืบหน้าทั้งหมด"
              aria-valuemin="0"
              aria-valuemax="100"
              aria-valuenow={progress}
              aria-valuetext={`${progress}% เสร็จแล้ว`}
            >
              <span style={{ width: `${progress}%` }} />
            </div>
          </div>
          <div className="summary metric-summary complete-summary">
            <div>
              <small>เสร็จแล้ว</small>
              <b>{complete} งาน</b>
            </div>
          </div>
          <div className="summary metric-summary pending-summary">
            <div>
              <small>ยังไม่เสร็จ</small>
              <b>{tasks.length - complete} งาน</b>
            </div>
          </div>
        </section>

        <div className="toolbar">
          <div className="filters">
            {FILTERS.map(([value, label]) => (
              <button
                className={filter === value ? 'active' : ''}
                key={value}
                onClick={() => setFilter(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <input
            className="search"
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="ค้นหางาน"
            aria-label="ค้นหางาน"
          />
        </div>

        <div className="section-list">
          {visibleSections.map(section => {
            const sectionDone = section.tasks.filter(task => task.done).length
            const sectionProgress = section.tasks.length
              ? Math.round(sectionDone / section.tasks.length * 100)
              : 0

            return (
              <section className="task-section" key={section.id}>
                <header>
                  <div className="section-heading">
                    <b>{section.name}</b>
                    <small>{section.desc}</small>
                  </div>
                  <span className="section-progress-label">{sectionDone} จาก {section.tasks.length} งาน</span>
                  <strong className={`section-percent ${sectionProgress === 100 ? 'is-complete' : 'is-progress'}`}>
                    {sectionProgress}%
                  </strong>
                  <button
                    className="text-button"
                    onClick={() => {
                      setEditingSection(section)
                      setModal('section')
                    }}
                  >
                    แก้ไขหัวข้อ
                  </button>
                </header>

                <div
                  className={`section-progress-meter ${sectionProgress === 100 ? 'is-complete' : 'is-progress'}`}
                  role="progressbar"
                  aria-label={`ความคืบหน้าหัวข้อ ${section.name}`}
                  aria-valuemin="0"
                  aria-valuemax="100"
                  aria-valuenow={sectionProgress}
                  aria-valuetext={`${sectionProgress}% เสร็จแล้ว`}
                >
                  <span style={{ width: `${sectionProgress}%` }} />
                </div>

                <div className="task-list">
                  {section.visibleTasks.map(task => (
                    <article className={`task-row ${task.done ? 'is-done' : ''}`} key={task.id}>
                      <input
                        aria-label={`ทำ ${task.title} เสร็จแล้ว`}
                        type="checkbox"
                        checked={task.done}
                        onChange={() => toggleTask(task)}
                      />
                      <div className="task-body">
                        <b>{task.title}</b>
                        {task.note && <small>{task.note}</small>}
                        {!!task.links?.length && (
                          <div className="task-links">
                            {task.links.map(link => (
                              <a key={link.url} href={link.url} target="_blank" rel="noreferrer">
                                {link.name}
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                      {task.due && (
                        <time>
                          {new Date(`${task.due}T00:00:00`).toLocaleDateString('th-TH', {
                            day: 'numeric',
                            month: 'short',
                          })}
                        </time>
                      )}
                      <span className="task-owner">{task.assignee?.slice(0, 1) || ' '}</span>
                      <button
                        className="text-button"
                        onClick={() => {
                          setEditingTask({ ...task, sectionId: section.id })
                          setModal('task')
                        }}
                      >
                        แก้ไข
                      </button>
                    </article>
                  ))}
                </div>
              </section>
            )
          })}
          {!visibleSections.length && <div className="empty">ไม่มีงานในมุมมองนี้</div>}
        </div>

        {isShared && <p className="setup-message">ซิงก์รายการกลุ่มผ่าน Supabase Realtime</p>}
        {!!message && (
          <div className={`toast toast-${notice.type}`} role={notice.type === 'error' ? 'alert' : 'status'} aria-live={notice.type === 'error' ? 'assertive' : 'polite'}>
            <span className="toast-indicator" aria-hidden="true" />
            <div className="toast-content">
              <b>{notice.type === 'error' ? 'เกิดปัญหา' : notice.type === 'warning' ? 'โปรดทราบ' : 'เรียบร้อย'}</b>
              <span>{message}</span>
            </div>
            <button aria-label="ปิดการแจ้งเตือน" onClick={() => setMessage('')}>ปิด</button>
          </div>
        )}
      </main>

      <nav className="mobile-nav">
        <button className={filter === 'all' ? 'selected' : ''} aria-current={filter === 'all' ? 'page' : undefined} onClick={() => setFilter('all')}>ภาพรวม</button>
        <button onClick={() => setModal('lists')}>ลิสต์</button>
        <button className={filter === 'mine' ? 'selected' : ''} aria-current={filter === 'mine' ? 'page' : undefined} onClick={() => setFilter('mine')}>งานของฉัน</button>
        <button onClick={() => setModal('task')}>เพิ่มงาน</button>
        <button className="mobile-profile-button" onClick={openProfile}>
          <img className="avatar mobile-avatar" src={profile.avatar_url || DEFAULT_AVATAR} alt="" />
          <small>โปรไฟล์</small>
        </button>
      </nav>

      {modal && (
        <div
          className="modal-backdrop"
          onMouseDown={event => event.target === event.currentTarget && setModal('')}
        >
          <div className="modal">
            <div className="modal-top">
              <h2>{MODAL_TITLES[modal]}</h2>
              <button type="button" className="close" onClick={() => setModal('')}>ปิด</button>
            </div>

            {modal === 'task' && (
              <form onSubmit={addTask}>
                <label>
                  ชื่องาน
                  <input name="title" required autoFocus defaultValue={editingTask?.title || ''} />
                </label>
                <label>
                  หัวข้อ
                  <select name="section" defaultValue={editingTask?.sectionId || board?.sections?.[0]?.id}>
                    {(board?.sections || []).map(section => (
                      <option value={section.id} key={section.id}>{section.name}</option>
                    ))}
                  </select>
                </label>
                <div className="form-row">
                  <label>
                    ผู้รับผิดชอบ
                    <input name="assignee" defaultValue={editingTask?.assignee || profile.display_name || 'แพรว'} />
                  </label>
                  <label>
                    วันครบกำหนด
                    <input name="due" type="date" defaultValue={editingTask?.due || ''} />
                  </label>
                </div>
                <label>
                  โน้ต
                  <textarea name="note" rows="2" defaultValue={editingTask?.note || ''} />
                </label>
                <label>
                  ลิงก์แนบ
                  <textarea
                    name="links"
                    rows="2"
                    placeholder="ชื่อ, https://..."
                    defaultValue={(editingTask?.links || []).map(link => `${link.name}, ${link.url}`).join('\n')}
                  />
                </label>
                <label>
                  แจ้งเตือนก่อนกำหนด
                  <select name="reminder" defaultValue={editingTask?.reminder || ''}>
                    <option value="">ไม่ตั้งเตือน</option>
                    <option value="1">1 วัน</option>
                    <option value="2">2 วัน</option>
                    <option value="7">1 อาทิตย์</option>
                    <option value="30">1 เดือน</option>
                  </select>
                </label>
                <div className="modal-actions">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setModal('')
                      setEditingTask(null)
                    }}
                  >
                    ยกเลิก
                  </button>
                  {editingTask && (
                    <button
                      type="button"
                      className="danger-button"
                      disabled={busy}
                      onClick={() => deleteTask(editingTask)}
                    >
                      ลบงาน
                    </button>
                  )}
                  <button className="primary" disabled={busy}>
                    {editingTask ? 'บันทึกการแก้ไข' : 'บันทึกงาน'}
                  </button>
                </div>
              </form>
            )}

            {modal === 'section' && (
              <form onSubmit={addSection}>
                <label>
                  ชื่อหัวข้อ
                  <input name="name" required autoFocus defaultValue={editingSection?.name || ''} />
                </label>
                <label>
                  คำอธิบาย
                  <input name="desc" defaultValue={editingSection?.desc || ''} />
                </label>
                <div className="modal-actions">
                  <button type="button" className="secondary" onClick={() => {
                    setModal('')
                    setEditingSection(null)
                  }}>ยกเลิก</button>
                  <button className="primary">บันทึกหัวข้อ</button>
                </div>
              </form>
            )}

            {modal === 'rename' && (
              <form onSubmit={renameBoard}>
                <label>ชื่อลิสต์<input name="name" defaultValue={board?.title} required autoFocus /></label>
                <div className="modal-actions">
                  <button type="button" className="secondary" onClick={() => setModal('')}>ยกเลิก</button>
                  <button className="primary">บันทึกชื่อ</button>
                </div>
              </form>
            )}

            {modal === 'private' && (
              <form onSubmit={createPrivateList}>
                <label>ชื่อลิสต์<input name="name" required autoFocus placeholder="เช่น งานประจำสัปดาห์" /></label>
                <div className="modal-actions">
                  <button type="button" className="secondary" onClick={() => setModal('')}>ยกเลิก</button>
                  <button className="primary">สร้างลิสต์</button>
                </div>
              </form>
            )}

            {modal === 'lists' && (
              <div className="list-manager">
                <section className="list-manager-section">
                  <div className="list-manager-heading">
                    <h3>ลิสต์ส่วนตัว</h3>
                    <button type="button" className="secondary" onClick={() => setModal('private')}>สร้างลิสต์</button>
                  </div>
                  <div className="list-manager-items">
                    {localLists.map(item => (
                      <button
                        type="button"
                        className={`list-manager-item ${!isShared && selectedLocalId === item.id ? 'selected' : ''}`}
                        aria-current={!isShared && selectedLocalId === item.id ? 'page' : undefined}
                        key={item.id}
                        onClick={() => {
                          setSelectedLocalId(item.id)
                          setSelectedRemoteId('')
                          setRemoteBoard(null)
                          setModal('')
                        }}
                      >
                        <span>{item.title}</span>
                        <small>บันทึกในอุปกรณ์นี้</small>
                      </button>
                    ))}
                  </div>
                </section>

                <section className="list-manager-section">
                  <div className="list-manager-heading">
                    <h3>ลิสต์กลุ่ม</h3>
                    <button type="button" className="primary" onClick={() => setModal('group')}>สร้างหรือเข้าร่วม</button>
                  </div>
                  <div className="list-manager-items">
                    {remoteBoards.map(item => (
                      <button
                        type="button"
                        className={`list-manager-item ${selectedRemoteId === item.id ? 'selected' : ''}`}
                        aria-current={selectedRemoteId === item.id ? 'page' : undefined}
                        key={item.id}
                        onClick={() => openRemoteBoard(item.id).then(() => setModal('')).catch(error => setMessage(errorText(error), 'error'))}
                      >
                        <span>{item.name}</span>
                        <small>รหัสเชิญ {item.invite_code}</small>
                      </button>
                    ))}
                    {!remoteBoards.length && <p className="list-manager-empty">ยังไม่มีลิสต์กลุ่ม สร้างลิสต์หรือใส่รหัสเพื่อเข้าร่วมได้</p>}
                  </div>
                </section>
              </div>
            )}

            {modal === 'group' && (
              <div className="group-actions">
                <form onSubmit={createBoard}>
                  <h3>สร้างลิสต์กลุ่ม</h3>
                  <p>ตั้งชื่อลิสต์และชื่อของคุณ ระบบจะสร้างรหัส 6 หลักให้อัตโนมัติ</p>
                  <label>ชื่อลิสต์<input name="name" required maxLength="80" placeholder="เช่น วางแผนวันหยุด" /></label>
                  <label>ชื่อของคุณ<input name="displayName" required maxLength="80" defaultValue={profile.display_name} placeholder="ชื่อที่เพื่อนเห็น" /></label>
                  <button className="primary" disabled={busy}>สร้างลิสต์และรับรหัสเชิญ</button>
                </form>
                <form onSubmit={joinBoard}>
                  <h3>เข้าร่วมลิสต์กลุ่ม</h3>
                  <p>ใส่รหัส 6 หลักและชื่อที่ต้องการแสดงในกลุ่ม</p>
                  <label>รหัสเชิญ<input name="code" required inputMode="numeric" pattern="[0-9]{6}" maxLength="6" placeholder="000000" /></label>
                  <label>ชื่อของคุณ<input name="displayName" required maxLength="80" defaultValue={profile.display_name} placeholder="ชื่อที่เพื่อนเห็น" /></label>
                  <button className="secondary" disabled={busy}>เข้าร่วมกลุ่ม</button>
                </form>
                <p className="guest-note">เข้าร่วมได้ทันทีโดยไม่ต้องใช้อีเมล บันทึกการเข้าถึงไว้ในอุปกรณ์นี้</p>
              </div>
            )}

            {modal === 'auth' && (
              <form onSubmit={sendLogin}>
                <p className="modal-help">ใส่อีเมล แล้วเปิดลิงก์ที่ส่งไปให้เพื่อเข้าสู่ระบบ</p>
                <label>
                  อีเมล
                  <input
                    type="email"
                    value={authEmail}
                    onChange={event => setAuthEmail(event.target.value)}
                    required
                    autoFocus
                  />
                </label>
                {authSent && <p className="modal-help">ส่งลิงก์แล้ว ตรวจกล่องจดหมายของคุณ</p>}
                {message && <p className="modal-help">{message}</p>}
                <div className="modal-actions">
                  <button type="button" className="secondary" onClick={() => setModal('')}>ปิด</button>
                  <button className="primary" disabled={busy}>ส่งลิงก์เข้าสู่ระบบ</button>
                </div>
              </form>
            )}

            {modal === 'profile' && (
              <form className="profile-form" onSubmit={saveProfile}>
                <div className="profile-card">
                  <img className="profile-preview" src={avatarPreview || profile.avatar_url || DEFAULT_AVATAR} alt="รูปโปรไฟล์ปัจจุบัน" />
                  <div>
                    <b>{profile.display_name || 'ตั้งชื่อโปรไฟล์ของคุณ'}</b>
                    <p>ชื่อนี้จะแสดงให้สมาชิกในลิสต์กลุ่มเห็น</p>
                  </div>
                </div>
                <label>
                  ชื่อที่แสดง
                  <input name="name" defaultValue={profile.display_name} required maxLength="80" autoFocus />
                </label>
                <label className="profile-image-label">
                  รูปโปรไฟล์
                  <input
                    name="avatar"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={event => {
                      const file = event.currentTarget.files?.[0]
                      setAvatarPreview(file ? URL.createObjectURL(file) : profile.avatar_url || DEFAULT_AVATAR)
                    }}
                  />
                  <small>เลือกไฟล์ JPG, PNG หรือ WebP ขนาดไม่เกิน 2 MB</small>
                </label>
                {session?.user?.is_anonymous && (
                  <p className="profile-session-note">ลิสต์กลุ่มจะเปิดได้จากเบราว์เซอร์นี้ โปรดอย่าล้างข้อมูลเว็บไซต์</p>
                )}
                <div className="modal-actions">
                  {session && !session.user.is_anonymous && (
                    <button type="button" className="secondary" onClick={() => supabase.auth.signOut()}>
                      ออกจากระบบ
                    </button>
                  )}
                  <button type="button" className="secondary" onClick={() => { setModal(''); setAvatarPreview('') }}>ยกเลิก</button>
                  <button className="primary" disabled={busy}>บันทึกโปรไฟล์</button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export default App
