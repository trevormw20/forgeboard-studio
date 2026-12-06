import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react'
import {
  AlertTriangle, Bell, Bot, Bug, Check, ChevronDown, ChevronRight, Clock3, FileText, Flag,
  FolderKanban, Image, Inbox, LayoutDashboard, Lightbulb, ListTodo, Menu,
  MessageSquareText, NotebookPen, Palette, Plus, RefreshCw, Repeat2, Search, Settings, Sparkles, Wifi, WifiOff, X,
} from 'lucide-react'
import { useForgeboard } from './hooks/useForgeboard'
import { useAppScale } from './hooks/useAppScale'
import { DisplaySettings } from './components/DisplaySettings'
import { ManagerDashboard, ReviewPanel, type ManagerSection } from './components/ManagerDashboard'
import { PersonalNotes } from './components/PersonalNotes'
import { ActivityToastStack, NotificationCenter } from './components/NotificationCenter'
import { deriveActivityNotifications, type ActivityNotification } from './lib/notifications'
import { useActivityToasts } from './hooks/useActivityToasts'
import './components/manager.css'
import { fromLocalInputValue, toLocalInputValue } from './lib/ids'
import { daysUntil, effectivePriority, priorityRank } from './lib/priority'
import { boardLabel, practicalTip } from './lib/routing'
import { BOARD_DEFINITIONS, type BoardKey, type ConnectionConfig, type Project, type StartingPriority, type Task, type TaskColor } from './types'
import './App.css'

type View = { type: 'overview' } | { type: 'project'; projectId: string } | { type: 'reports' } | { type: 'notes'; projectId?: string } | { type: 'notifications' }
type ModalName = 'capture' | 'project' | 'task' | 'deadline' | 'settings' | 'connection' | 'shortcuts' | 'reschedule' | null

const boardIcons: Record<BoardKey, typeof Bug> = { bugs: Bug, aiTodo: Bot, myTodo: ListTodo, ideas: Lightbulb, playtest: MessageSquareText, assets: Image }
const stages = [['prototype', 'Prototype'], ['in-development', 'In development'], ['polish', 'Polish'], ['submitted', 'Submitted'], ['released', 'Released']] as const
const taskColors: { value: TaskColor; label: string; hex: string }[] = [
  { value: 'slate', label: 'Slate', hex: '#8b98a8' },
  { value: 'blue', label: 'Blue', hex: '#6ea8fe' },
  { value: 'violet', label: 'Violet', hex: '#b58cff' },
  { value: 'pink', label: 'Pink', hex: '#f783ac' },
  { value: 'red', label: 'Red', hex: '#ff7b72' },
  { value: 'orange', label: 'Orange', hex: '#ffb45d' },
  { value: 'green', label: 'Green', hex: '#65d6a6' },
  { value: 'yellow', label: 'Yellow', hex: '#e5c95d' },
]
const taskColorHex = Object.fromEntries(taskColors.map((color) => [color.value, color.hex])) as Record<TaskColor, string>

function Modal({ title, description, onClose, children, wide = false }: { title: string; description?: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])
  return <div className="modal-layer" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose() }}><section className={`modal-card ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby="modal-title"><header className="modal-header"><div><h2 id="modal-title">{title}</h2>{description && <p>{description}</p>}</div><button className="icon-button" type="button" onClick={onClose} aria-label="Close"><X size={20} /></button></header>{children}</section></div>
}

function PriorityBadge({ value }: { value: string }) { return <span className={`priority priority-${value}`}>{value}</span> }
function ProjectDot({ project }: { project: Project }) { return <span className="project-dot" style={{ background: project.color }} aria-hidden="true" /> }

function TaskColorSelect({ value, onChange }: { value?: TaskColor; onChange: (color?: TaskColor) => void }) {
  const hex = value ? taskColorHex[value] : undefined
  return <label className="task-color-select" title="Set task color">
    {hex ? <span className="task-color-swatch" style={{ background: hex }} /> : <Palette size={13} />}
    <select aria-label="Task color" value={value ?? ''} onChange={(event) => onChange((event.target.value || undefined) as TaskColor | undefined)}>
      <option value="">No color</option>
      {taskColors.map((color) => <option key={color.value} value={color.value}>● {color.label}</option>)}
    </select>
  </label>
}

function TaskRow({ task, project, onToggle, onReschedule, onAddSubtask, onToggleSubtask, onColorChange, showProject = false }: {
  task: Task
  project?: Project
  onToggle: () => void
  onReschedule: () => void
  onAddSubtask: (title: string) => void
  onToggleSubtask: (subtaskId: string) => void
  onColorChange: (color?: TaskColor) => void
  showProject?: boolean
}) {
  const [addingSubtask, setAddingSubtask] = useState(false)
  const [subtaskTitle, setSubtaskTitle] = useState('')
  const priority = effectivePriority(task, project)
  const when = task.scheduledAt ?? task.dueAt
  const subtasks = (task.subtasks ?? []).filter((subtask) => !subtask.deletedAt)
  const completedSubtasks = subtasks.filter((subtask) => subtask.completedAt).length
  const addSubtask = (event: FormEvent) => {
    event.preventDefault()
    if (!subtaskTitle.trim()) return
    onAddSubtask(subtaskTitle)
    setSubtaskTitle('')
    setAddingSubtask(false)
  }
  const taskStyle = task.color ? { '--task-color': taskColorHex[task.color] } as CSSProperties : undefined
  return <article className={`task-row ${task.submission ? 'submitted-task' : ''} ${task.completedAt ? 'task-done' : ''} ${task.color ? 'has-task-color' : ''}`} style={taskStyle}>
    <button type="button" className="check-button" onClick={onToggle} disabled={!task.completedAt && subtasks.some((step) => !step.completedAt)} title={subtasks.some((step) => !step.completedAt) ? 'Check all steps before finishing the parent task' : undefined} aria-label={task.completedAt ? `Reopen ${task.title}` : `Complete ${task.title}`}>{task.completedAt && <Check size={15} strokeWidth={3} />}</button>
    <div className="task-copy"><div className="task-title-line"><span className="task-title">{task.title}</span>{task.kind === 'scheduled' && <Clock3 size={14} aria-label="Scheduled item" />}{task.recurrence && <Repeat2 size={14} aria-label="Recurring item" />}</div>
      <div className="task-meta">{showProject && project && <span className="project-label"><ProjectDot project={project} />{project.name}</span>}<span>{boardLabel(task.board)}</span>{when && <span className={daysUntil(when) < 0 && !task.completedAt ? 'overdue' : ''}>{new Date(when).toLocaleString([], { month: 'short', day: 'numeric', hour: task.kind === 'scheduled' ? 'numeric' : undefined, minute: task.kind === 'scheduled' ? '2-digit' : undefined })}</span>}{task.rescheduleLog.length > 0 && <button type="button" className="push-count" onClick={onReschedule}>{task.rescheduleLog.length}× pushed</button>}</div>
      {!task.completedAt && <details className="tip-line"><summary><Sparkles size={13} /> Quick finish tip</summary><p>{task.tip ?? practicalTip(task)}</p></details>}
    </div>
    <div className="task-actions"><TaskColorSelect value={task.color} onChange={onColorChange} /><PriorityBadge value={priority} />{task.kind === 'scheduled' && !task.completedAt && <button type="button" className="small-button" onClick={onReschedule}>Move</button>}</div>
    <div className="subtask-area">
      {task.submission && <div className="submission-heading"><Inbox size={14} /><span>Submitted checklist · {task.submission.date}</span></div>}
      {subtasks.length > 0 && <div className="subtask-list" aria-label={`Subtasks for ${task.title}`}>{subtasks.map((subtask) => <div className={`subtask-row ${subtask.completedAt ? 'subtask-done' : ''}`} key={subtask.id}><button type="button" onClick={() => onToggleSubtask(subtask.id)} aria-label={subtask.completedAt ? `Reopen ${subtask.title}` : `Complete ${subtask.title}`}>{subtask.completedAt && <Check size={12} strokeWidth={3} />}</button><span>{subtask.title}</span></div>)}</div>}
      <div className="subtask-footer"><button type="button" className="subtask-add-toggle" onClick={() => setAddingSubtask((open) => !open)} aria-expanded={addingSubtask}><Plus size={13} /><span>Sub</span></button>{subtasks.length > 0 && <span className="subtask-progress">{completedSubtasks}/{subtasks.length} done</span>}</div>
      {addingSubtask && <form className="subtask-form" onSubmit={addSubtask}><input autoFocus value={subtaskTitle} onChange={(event) => setSubtaskTitle(event.target.value)} placeholder="Add a smaller step…" aria-label={`New subtask for ${task.title}`} /><button type="submit" disabled={!subtaskTitle.trim()}><Check size={14} /> Add</button><button type="button" className="subtask-cancel" onClick={() => { setAddingSubtask(false); setSubtaskTitle('') }} aria-label="Cancel adding subtask"><X size={14} /></button></form>}
    </div>
  </article>
}

function DeadlineCard({ deadline, project }: { deadline: ReturnType<typeof useForgeboard>['workspace']['deadlines'][number]; project?: Project }) {
  const days = daysUntil(deadline.dueAt)
  return <article className={`deadline-card ${days < 0 ? 'deadline-overdue' : ''}`}><div className="deadline-icon"><Flag size={20} /></div><div className="deadline-copy"><div className="eyebrow-row"><span>{deadline.external ? 'External deadline' : 'Deadline'}</span><span className={`deadline-kind ${deadline.hard ? 'hard' : 'soft'}`}>{deadline.hard ? 'Hard' : 'Soft'}</span></div><h3>{deadline.title}</h3><p>{project ? project.name : 'All projects'} · {new Date(deadline.dueAt).toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</p></div><div className="countdown"><strong>{days < 0 ? Math.abs(days) : days}</strong><span>{days < 0 ? 'days late' : days === 1 ? 'day left' : days === 0 ? 'due today' : 'days left'}</span></div></article>
}

function EmptyState({ icon, title, copy }: { icon: ReactNode; title: string; copy: string }) { return <div className="empty-state"><span>{icon}</span><strong>{title}</strong><p>{copy}</p></div> }

function GlobalView({ forge, onProject, onTask, onDeadline, onReschedule }: { forge: ReturnType<typeof useForgeboard>; onProject: (id: string) => void; onTask: () => void; onDeadline: () => void; onReschedule: (task: Task) => void }) {
  const { workspace } = forge
  const [tab, setTab] = useState<ManagerSection>('today')
  const [taskSearch, setTaskSearch] = useState('')
  const [taskProject, setTaskProject] = useState('')
  const projects = workspace.projects.filter((project) => !project.deletedAt)
  const projectMap = new Map(projects.map((project) => [project.id, project]))
  const openTasks = workspace.tasks.filter((task) => !task.completedAt && !task.deletedAt).sort((left, right) => priorityRank(effectivePriority(right, projectMap.get(right.projectId))) - priorityRank(effectivePriority(left, projectMap.get(left.projectId))) || new Date(left.scheduledAt ?? left.dueAt ?? '9999').getTime() - new Date(right.scheduledAt ?? right.dueAt ?? '9999').getTime())
  const deadlines = workspace.deadlines.filter((deadline) => !deadline.completedAt && !deadline.deletedAt).sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime())
  const filteredTasks = openTasks.filter((task) => (!taskProject || task.projectId === taskProject) && `${task.title} ${projectMap.get(task.projectId)?.name ?? ''}`.toLowerCase().includes(taskSearch.trim().toLowerCase()))
  const tabs: { key: ManagerSection; label: string; count?: number }[] = [
    { key: 'today', label: 'Today' }, { key: 'tasks', label: 'All tasks', count: openTasks.length },
    { key: 'progress', label: 'Project progress', count: projects.length },
    { key: 'handoffs', label: 'From chats', count: workspace.handoffSummaries?.length ?? 0 },
    { key: 'checkpoints', label: 'Checkpoints' },
  ]
  return <div className="page-stack">
    <header className="page-heading split-heading"><div><p className="eyebrow">Your workspace</p><h1>A little clarity. Then one next step.</h1><p>Focus on today, or switch tabs to find the rest.</p></div><div className="heading-actions"><button className="secondary-button" type="button" onClick={onDeadline}><Flag size={17} /> Deadline</button><button className="primary-button" type="button" onClick={onTask}><Plus size={18} /> Add task</button></div></header>
    {!forge.configured && <section className="connection-banner"><div><WifiOff size={20} /><div><strong>Connect your private data vault</strong><p>Your starter workspace is ready. Connect GitHub so this same state loads on every device.</p></div></div><button type="button" className="primary-button" onClick={() => window.dispatchEvent(new CustomEvent('forgeboard:settings'))}>Connect GitHub</button></section>}
    <div className="workspace-tabs" role="tablist" aria-label="Workspace sections">{tabs.map((item, index) => <button key={item.key} id={`workspace-tab-${item.key}`} type="button" role="tab" aria-selected={tab === item.key} aria-controls="workspace-panel" tabIndex={tab === item.key ? 0 : -1} onClick={() => setTab(item.key)} onKeyDown={(event) => { let next = index; if (event.key === 'ArrowRight') next = (index + 1) % tabs.length; else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length; else if (event.key === 'Home') next = 0; else if (event.key === 'End') next = tabs.length - 1; else return; event.preventDefault(); setTab(tabs[next].key); document.getElementById(`workspace-tab-${tabs[next].key}`)?.focus() }}>{item.label}{item.count !== undefined && <span>{item.count}</span>}</button>)}</div>
    {deadlines[0] && <DeadlineCard deadline={deadlines[0]} project={projectMap.get(deadlines[0].projectId ?? '')} />}
    <div id="workspace-panel" role="tabpanel" aria-labelledby={`workspace-tab-${tab}`} className="workspace-panel" tabIndex={0}>
    <ManagerDashboard forge={forge} section={tab} />
    {tab === 'tasks' && <section className="section-block full-task-list"><div className="section-title"><div><p className="eyebrow">Across every project</p><h2>Priority list</h2></div><span className="item-count">{filteredTasks.length} open</span></div><div className="task-filter-bar"><label className="task-search"><Search size={16} /><input aria-label="Search tasks" placeholder="Find a task or project…" value={taskSearch} onChange={(event) => setTaskSearch(event.target.value)} /></label><label><span className="sr-only">Filter tasks by project</span><select aria-label="Filter tasks by project" value={taskProject} onChange={(event) => setTaskProject(event.target.value)}><option value="">All projects</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label></div><div className="task-list global-task-list">{filteredTasks.length ? filteredTasks.map((task) => <TaskRow key={task.id} task={task} project={projectMap.get(task.projectId)} showProject onToggle={() => forge.actions.toggleTask(task.id)} onReschedule={() => onReschedule(task)} onAddSubtask={(title) => forge.actions.addSubtask(task.id, title)} onToggleSubtask={(subtaskId) => forge.actions.toggleSubtask(task.id, subtaskId)} onColorChange={(color) => forge.actions.setTaskColor(task.id, color)} />) : <EmptyState icon={<Check />} title={openTasks.length ? 'No matching tasks' : 'The list is clear'} copy={openTasks.length ? 'Try another project or search term.' : 'Nothing open across your projects.'} />}</div></section>}
    {tab === 'progress' && <section className="section-block"><div className="section-title"><div><p className="eyebrow">Portfolio</p><h2>Open a project</h2></div></div><div className="project-grid">{projects.map((project) => { const tasks = workspace.tasks.filter((task) => task.projectId === project.id && !task.completedAt && !task.deletedAt); const top = [...tasks].sort((a, b) => priorityRank(effectivePriority(b, project)) - priorityRank(effectivePriority(a, project)))[0]; return <button type="button" className="project-card" key={project.id} onClick={() => onProject(project.id)} style={{ '--project-color': project.color } as CSSProperties}><span className="project-icon">{project.icon}</span><div><h3>{project.name}</h3><p>{stages.find(([value]) => value === project.stage)?.[1]}</p></div><strong>{tasks.length}</strong><span>open</span>{top && <small>Next: {top.title}</small>}</button> })}</div></section>}
    {tab === 'handoffs' && <section className="inbox-status" aria-live="polite"><Inbox size={18} /><div><strong>Inbox delivery</strong><p>{forge.inboxStatus}</p><small>Checked on launch, when you return, and every 15 seconds while visible. Each task file keeps its own original checklist.</small></div></section>}
    </div>
  </div>
}

function ProjectView({ forge, projectId, onTask, onDeadline, onReschedule, onNotes }: { forge: ReturnType<typeof useForgeboard>; projectId: string; onTask: (board?: BoardKey) => void; onDeadline: () => void; onReschedule: (task: Task) => void; onNotes: () => void }) {
  const project = forge.workspace.projects.find((item) => item.id === projectId)
  const [milestoneTitle, setMilestoneTitle] = useState('')
  const [tab, setTab] = useState<'boards' | 'plan'>('boards')
  if (!project) return <EmptyState icon={<FolderKanban />} title="Project not found" copy="Choose another project from the sidebar." />
  const tasks = forge.workspace.tasks.filter((task) => task.projectId === project.id && !task.deletedAt)
  const milestones = forge.workspace.milestones.filter((milestone) => milestone.projectId === project.id && !milestone.deletedAt)
  const deadlines = forge.workspace.deadlines.filter((deadline) => deadline.projectId === project.id && !deadline.completedAt && !deadline.deletedAt).sort((a, b) => +new Date(a.dueAt) - +new Date(b.dueAt))
  return <div className="page-stack">
    <header className="project-hero" style={{ '--project-color': project.color } as CSSProperties}><div className="project-hero-main"><span className="project-hero-icon">{project.icon}</span><div><p className="eyebrow">Project dashboard</p><h1>{project.name}</h1><p>{tasks.filter((task) => !task.completedAt).length} open items · {milestones.filter((item) => item.completedAt).length}/{milestones.length} milestones complete</p></div></div><div className="heading-actions"><button className="secondary-button" type="button" onClick={onDeadline}><Flag size={17} /> Deadline</button><button className="primary-button" type="button" onClick={() => onTask()}><Plus size={18} /> Add task</button></div></header>
    <div className="project-page-nav"><div className="workspace-tabs project-tabs" role="tablist" aria-label="Project sections" onKeyDown={(event) => { let next: typeof tab; if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') next = tab === 'boards' ? 'plan' : 'boards'; else if (event.key === 'Home') next = 'boards'; else if (event.key === 'End') next = 'plan'; else return; event.preventDefault(); setTab(next); document.getElementById(`project-tab-${next}`)?.focus() }}><button id="project-tab-boards" role="tab" aria-selected={tab === 'boards'} tabIndex={tab === 'boards' ? 0 : -1} aria-controls="project-panel-boards" type="button" onClick={() => setTab('boards')}>Task boards<span>{tasks.filter((task) => !task.completedAt).length}</span></button><button id="project-tab-plan" role="tab" aria-selected={tab === 'plan'} tabIndex={tab === 'plan' ? 0 : -1} aria-controls="project-panel-plan" type="button" onClick={() => setTab('plan')}>Milestones & deadlines<span>{deadlines.length}</span></button></div><button type="button" className="secondary-button" onClick={onNotes}><NotebookPen size={16} />Project notes</button></div>
    {deadlines[0] && tab === 'boards' && <DeadlineCard deadline={deadlines[0]} project={project} />}
    {tab === 'plan' && <div id="project-panel-plan" role="tabpanel" aria-labelledby="project-tab-plan" className="workspace-panel">
    <section className="stage-strip" aria-label="Project stage">{stages.map(([value, label], index) => <button type="button" key={value} className={project.stage === value ? 'active' : ''} onClick={() => forge.actions.setProjectStage(project.id, value)}><span>{index + 1}</span>{label}</button>)}</section>
    <section className="milestones section-block"><div className="section-title"><div><p className="eyebrow">Delivery path</p><h2>Milestones</h2></div></div><div className="milestone-row-wrap">{milestones.map((milestone) => <label className={`milestone-chip ${milestone.completedAt ? 'done' : ''}`} key={milestone.id}><input type="checkbox" checked={Boolean(milestone.completedAt)} onChange={() => forge.actions.toggleMilestone(milestone.id)} /><span><strong>{milestone.title}</strong>{milestone.dueDate && <small>{new Date(`${milestone.dueDate}T12:00:00`).toLocaleDateString([], { month: 'short', day: 'numeric' })}</small>}</span></label>)}<form className="milestone-add" onSubmit={(event) => { event.preventDefault(); if (!milestoneTitle.trim()) return; forge.actions.addMilestone(project.id, milestoneTitle.trim()); setMilestoneTitle('') }}><input value={milestoneTitle} onChange={(event) => setMilestoneTitle(event.target.value)} placeholder="Add milestone" aria-label="Milestone title" /><button type="submit" aria-label="Add milestone"><Plus size={17} /></button></form></div></section>
    <section className="workspace-panel"><div className="section-title"><div><p className="eyebrow">Real dates, clear priorities</p><h2>Project deadlines</h2></div></div>{deadlines.length ? deadlines.map((deadline) => <DeadlineCard key={deadline.id} deadline={deadline} project={project} />) : <EmptyState icon={<Flag />} title="No deadlines set" copy="Add a date when you know what you’re working toward." />}</section></div>}
    {tab === 'boards' && <section id="project-panel-boards" role="tabpanel" aria-labelledby="project-tab-boards" className="boards-grid">{BOARD_DEFINITIONS.map((definition) => { const BoardIcon = boardIcons[definition.key]; const boardTasks = tasks.filter((task) => task.board === definition.key); const openCount = boardTasks.filter((task) => !task.completedAt).length; const collapsed = project.settings.collapsedBoards[definition.key]; return <article className={`board-card ${collapsed ? 'board-collapsed' : ''}`} key={definition.key}><button className="board-header" type="button" onClick={() => forge.actions.setBoardCollapsed(project.id, definition.key, !collapsed)}><span className="board-title"><BoardIcon size={18} /><span><strong>{definition.label}</strong><small>{openCount} open · {boardTasks.length} total</small></span></span>{collapsed ? <ChevronRight size={19} /> : <ChevronDown size={19} />}</button>{!collapsed && <><div className="task-list">{boardTasks.length ? boardTasks.map((task) => <TaskRow key={task.id} task={task} project={project} onToggle={() => forge.actions.toggleTask(task.id)} onReschedule={() => onReschedule(task)} onAddSubtask={(title) => forge.actions.addSubtask(task.id, title)} onToggleSubtask={(subtaskId) => forge.actions.toggleSubtask(task.id, subtaskId)} onColorChange={(color) => forge.actions.setTaskColor(task.id, color)} />) : <div className="board-empty">Nothing here yet.</div>}</div><button className="add-to-board" type="button" onClick={() => onTask(definition.key)}><Plus size={16} /> Add to {definition.shortLabel}</button></>}</article> })}</section>}
  </div>
}

function ReportsView({ forge }: { forge: ReturnType<typeof useForgeboard> }) {
  const reports = [...forge.workspace.reports].sort((a, b) => b.weekStart.localeCompare(a.weekStart))
  return <div className="page-stack"><header className="page-heading"><p className="eyebrow">Studio history</p><h1>Weekly reports</h1><p>What shipped, what was fixed, and what slipped. Reports expire automatically after 30 days.</p></header>{reports.length ? <div className="reports-list">{reports.map((report) => <article className="report-card" key={report.id}><div className="report-heading"><FileText size={19} /><div><h2>Week of {new Date(`${report.weekStart}T12:00:00`).toLocaleDateString([], { month: 'long', day: 'numeric' })}</h2><p>{report.weekStart} – {report.weekEnd}</p></div></div><div className="report-columns"><ReportColumn title="Shipped" items={report.shipped} /><ReportColumn title="Fixed" items={report.fixed} /><ReportColumn title="Slipped" items={report.slipped} /></div></article>)}</div> : <EmptyState icon={<FileText />} title="Your first report appears Monday" copy="Complete and reschedule work this week; the private vault automation will roll it up for you." />}</div>
}
function ReportColumn({ title, items }: { title: string; items: string[] }) { return <section><h3>{title}</h3>{items.length ? <ul>{items.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul> : <p>Nothing recorded.</p>}</section> }

function CaptureModal({ forge, activeProjectId, onClose, onRouted }: { forge: ReturnType<typeof useForgeboard>; activeProjectId?: string; onClose: () => void; onRouted: (message: string) => void }) {
  const [text, setText] = useState('')
  const submit = (event: FormEvent) => { event.preventDefault(); if (!text.trim()) return; const route = forge.actions.quickCapture(text, activeProjectId); const project = forge.workspace.projects.find((item) => item.id === route.projectId); onRouted(`Filed in ${project?.name ?? 'project'} · ${boardLabel(route.board)}`); onClose() }
  return <Modal title="Quick capture" description="Dump the thought. Forgeboard files it now; private AI automation can refine the route after sync." onClose={onClose}><form className="modal-form" onSubmit={submit}><label>Raw thought<textarea autoFocus rows={5} value={text} onChange={(event) => setText(event.target.value)} placeholder="Caseduko: the hint animation clips on small phones…" /></label><div className="form-footer"><span className="privacy-note"><Sparkles size={14} /> No API key leaves your private vault.</span><button className="primary-button" type="submit" disabled={!text.trim()}>File thought</button></div></form></Modal>
}

function ProjectModal({ forge, onClose, onCreated }: { forge: ReturnType<typeof useForgeboard>; onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState(''); const [color, setColor] = useState('#55d6be'); const [icon, setIcon] = useState('🎮'); const [days, setDays] = useState({ lowToMediumDays: 7, mediumToHighDays: 5, highToUrgentDays: 3 })
  const submit = (event: FormEvent) => { event.preventDefault(); if (!name.trim()) return; const id = forge.actions.addProject({ name, color, icon, escalation: days }); onCreated(id); onClose() }
  return <Modal title="Add project" description="Each project gets its own boards, notebook, milestones, deadlines, and settings." onClose={onClose}><form className="modal-form" onSubmit={submit}><div className="project-preview" style={{ '--project-color': color } as CSSProperties}><span>{icon}</span><strong>{name || 'New project'}</strong></div><label>Project name<input autoFocus required value={name} onChange={(event) => setName(event.target.value)} placeholder="Project name" /></label><div className="form-grid"><label>Icon<select value={icon} onChange={(event) => setIcon(event.target.value)}><option>🎮</option><option>🧩</option><option>🗺️</option><option>⚔️</option><option>🏰</option><option>🚀</option><option>👻</option><option>🎲</option></select></label><label>Color<input type="color" value={color} onChange={(event) => setColor(event.target.value)} /></label></div><fieldset><legend>Escalation speed</legend><div className="form-grid thirds"><label>Low → medium<input type="number" min="1" value={days.lowToMediumDays} onChange={(event) => setDays({ ...days, lowToMediumDays: Number(event.target.value) })} /><small>days untouched</small></label><label>Medium → high<input type="number" min="1" value={days.mediumToHighDays} onChange={(event) => setDays({ ...days, mediumToHighDays: Number(event.target.value) })} /><small>more days</small></label><label>High → urgent<input type="number" min="1" value={days.highToUrgentDays} onChange={(event) => setDays({ ...days, highToUrgentDays: Number(event.target.value) })} /><small>more days</small></label></div></fieldset><div className="form-footer"><button className="primary-button" type="submit">Create project</button></div></form></Modal>
}

function TaskModal({ forge, activeProjectId, initialBoard, onClose }: { forge: ReturnType<typeof useForgeboard>; activeProjectId?: string; initialBoard?: BoardKey; onClose: () => void }) {
  const projects = forge.workspace.projects.filter((project) => !project.deletedAt); const [projectId, setProjectId] = useState(activeProjectId ?? projects[0]?.id ?? ''); const [board, setBoard] = useState<BoardKey>(initialBoard ?? 'myTodo'); const [title, setTitle] = useState(''); const [priority, setPriority] = useState<StartingPriority>('medium'); const [kind, setKind] = useState<'checkbox' | 'scheduled'>('checkbox'); const [dueAt, setDueAt] = useState(''); const [recurrence, setRecurrence] = useState('none'); const [color, setColor] = useState<TaskColor | ''>(''); const [customEscalation, setCustomEscalation] = useState(false); const [escalation, setEscalation] = useState({ lowToMediumDays: 7, mediumToHighDays: 5, highToUrgentDays: 3 })
  const submit = (event: FormEvent) => { event.preventDefault(); if (!title.trim() || !projectId) return; const date = fromLocalInputValue(dueAt); forge.actions.addTask({ projectId, board, title: title.trim(), priority, kind, dueAt: date, scheduledAt: kind === 'scheduled' ? date : undefined, recurrence: recurrence === 'none' ? undefined : { frequency: recurrence as 'daily' | 'weekly' | 'monthly', interval: 1 }, escalation: customEscalation ? escalation : undefined, color: color || undefined }); onClose() }
  return <Modal title="Add task" description="Use a checkbox for work, or schedule an exact follow-up time." onClose={onClose}><form className="modal-form" onSubmit={submit}><label>Task<input autoFocus required value={title} onChange={(event) => setTitle(event.target.value)} placeholder="What needs to happen?" /></label><div className="form-grid"><label>Project<select value={projectId} onChange={(event) => setProjectId(event.target.value)}>{projects.map((project) => <option key={project.id} value={project.id}>{project.icon} {project.name}</option>)}</select></label><label>Board<select value={board} onChange={(event) => setBoard(event.target.value as BoardKey)}>{BOARD_DEFINITIONS.map((definition) => <option key={definition.key} value={definition.key}>{definition.label}</option>)}</select></label></div><div className="segmented"><button type="button" className={kind === 'checkbox' ? 'active' : ''} onClick={() => setKind('checkbox')}><Check size={16} /> Checkbox</button><button type="button" className={kind === 'scheduled' ? 'active' : ''} onClick={() => setKind('scheduled')}><Clock3 size={16} /> Scheduled</button></div><div className="form-grid"><label>{kind === 'scheduled' ? 'Follow-up date and time' : 'Due date (optional)'}<input type="datetime-local" value={dueAt} onChange={(event) => setDueAt(event.target.value)} /></label><label>Starting priority<select value={priority} onChange={(event) => setPriority(event.target.value as StartingPriority)}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label></div><div className="form-grid"><label>Repeat<select value={recurrence} onChange={(event) => setRecurrence(event.target.value)}><option value="none">Does not repeat</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label><label>Task color<select value={color} onChange={(event) => setColor(event.target.value as TaskColor | '')}><option value="">No color</option>{taskColors.map((option) => <option key={option.value} value={option.value}>● {option.label}</option>)}</select></label></div><label className="remember-token"><input type="checkbox" checked={customEscalation} onChange={(event) => setCustomEscalation(event.target.checked)} /><span><strong>Override this project’s escalation speed</strong><small>Useful when one task must heat up faster or slower than the rest.</small></span></label>{customEscalation && <div className="form-grid thirds"><label>Low → medium<input type="number" min="1" value={escalation.lowToMediumDays} onChange={(event) => setEscalation({ ...escalation, lowToMediumDays: Number(event.target.value) })} /></label><label>Medium → high<input type="number" min="1" value={escalation.mediumToHighDays} onChange={(event) => setEscalation({ ...escalation, mediumToHighDays: Number(event.target.value) })} /></label><label>High → urgent<input type="number" min="1" value={escalation.highToUrgentDays} onChange={(event) => setEscalation({ ...escalation, highToUrgentDays: Number(event.target.value) })} /></label></div>}<div className="form-footer"><button className="primary-button" type="submit">Add task</button></div></form></Modal>
}

function DeadlineModal({ forge, activeProjectId, onClose }: { forge: ReturnType<typeof useForgeboard>; activeProjectId?: string; onClose: () => void }) {
  const projects = forge.workspace.projects.filter((project) => !project.deletedAt); const [projectId, setProjectId] = useState(activeProjectId ?? projects[0]?.id ?? ''); const [title, setTitle] = useState(''); const [dueAt, setDueAt] = useState(''); const [hard, setHard] = useState(true); const [external, setExternal] = useState(true)
  const submit = (event: FormEvent) => { event.preventDefault(); const date = fromLocalInputValue(dueAt); if (!title.trim() || !date) return; forge.actions.addDeadline({ projectId, title: title.trim(), dueAt: date, hard, external, pinned: true }); onClose() }
  return <Modal title="Add deadline" description="External deadlines generate a complete submission checklist with a review buffer." onClose={onClose}><form className="modal-form" onSubmit={submit}><label>Deadline name<input autoFocus required value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Steam festival submission" /></label><div className="form-grid"><label>Project<select value={projectId} onChange={(event) => setProjectId(event.target.value)}>{projects.map((project) => <option key={project.id} value={project.id}>{project.icon} {project.name}</option>)}</select></label><label>Date and time<input required type="datetime-local" value={dueAt} onChange={(event) => setDueAt(event.target.value)} /></label></div><div className="switch-list"><label><input type="checkbox" checked={hard} onChange={(event) => setHard(event.target.checked)} /><span><strong>Hard deadline</strong><small>Missing this date has an external consequence.</small></span></label><label><input type="checkbox" checked={external} onChange={(event) => setExternal(event.target.checked)} /><span><strong>External submission</strong><small>Add store, build, art, trailer, rating, pricing, and review-buffer tasks.</small></span></label></div><div className="form-footer"><button className="primary-button" type="submit">Pin deadline</button></div></form></Modal>
}

function ConnectionModal({ forge, onClose }: { forge: ReturnType<typeof useForgeboard>; onClose: () => void }) {
  const [config, setConfig] = useState<ConnectionConfig>(forge.connection); const [testing, setTesting] = useState(false); const [message, setMessage] = useState('')
  const submit = async (event: FormEvent) => { event.preventDefault(); setTesting(true); setMessage(''); const okay = await forge.actions.updateConnection(config); setTesting(false); setMessage(okay ? 'Connected. The private workspace is synced.' : 'Connection failed. Check the message below and the six repository settings.') }
  return <Modal wide title="Private GitHub data vault" description="The public app contains no planner data or secrets. Each browser connects directly to one private JSON workspace." onClose={onClose}><form className="modal-form" onSubmit={submit}><div className="security-callout"><Wifi size={18} /><div><strong>Use a fine-grained personal access token</strong><p>Limit it to <em>only</em> the private vault repository with Contents → Read and write. Never paste it into chat or commit it.</p></div></div><div className="form-grid"><label>GitHub owner<input required autoComplete="username" value={config.owner} onChange={(event) => setConfig({ ...config, owner: event.target.value.trim() })} placeholder="your-github-name" /></label><label>Private repository<input required value={config.repo} onChange={(event) => setConfig({ ...config, repo: event.target.value.trim() })} /></label><label>Branch<input required value={config.branch} onChange={(event) => setConfig({ ...config, branch: event.target.value.trim() })} /></label><label>Workspace path<input required value={config.path} onChange={(event) => setConfig({ ...config, path: event.target.value.trim() })} /></label></div><label>Fine-grained personal access token<input required type="password" autoComplete="off" value={config.token} onChange={(event) => setConfig({ ...config, token: event.target.value })} placeholder="github_pat_…" /></label><label className="remember-token"><input type="checkbox" checked={config.rememberToken} onChange={(event) => setConfig({ ...config, rememberToken: event.target.checked })} /><span><strong>Remember token on this device</strong><small>Off is safer on shared devices. When off, the token lasts until this page session ends.</small></span></label>{message && <p className={forge.syncMeta.lastError ? 'form-error' : 'form-success'}>{forge.syncMeta.lastError ?? message}</p>}<div className="repo-checklist"><strong>If the workspace is not found, verify:</strong><ol><li>Owner and private repository name</li><li>Branch is <code>main</code></li><li>Path is <code>data/workspace.json</code></li><li>The token can access this repository</li><li>Contents permission is Read and write</li><li>The workspace file exists</li></ol></div><div className="form-footer"><button type="button" className="text-button danger-text" onClick={() => void forge.actions.disconnect()}>Forget connection</button><button className="primary-button" type="submit" disabled={testing}>{testing ? <RefreshCw size={17} className="spin" /> : <Wifi size={17} />}{testing ? 'Connecting…' : 'Save and test'}</button></div></form></Modal>
}

function RescheduleModal({ forge, task, onClose }: { forge: ReturnType<typeof useForgeboard>; task: Task; onClose: () => void }) {
  const [value, setValue] = useState(toLocalInputValue(task.scheduledAt ?? task.dueAt)); const submit = (event: FormEvent) => { event.preventDefault(); const iso = fromLocalInputValue(value); if (!iso) return; forge.actions.rescheduleTask(task.id, iso); onClose() }
  return <Modal title="Reschedule follow-up" description={`This will be push #${task.rescheduleLog.length + 1}. Forgeboard keeps the full history.`} onClose={onClose}><form className="modal-form" onSubmit={submit}><div className="reschedule-task"><Clock3 size={18} /><strong>{task.title}</strong></div><label>New date and time<input autoFocus required type="datetime-local" value={value} onChange={(event) => setValue(event.target.value)} /></label>{task.rescheduleLog.length > 0 && <div className="push-history"><strong>Previous pushes</strong>{[...task.rescheduleLog].reverse().map((entry) => <p key={entry.id}>{new Date(entry.from).toLocaleString()} → {new Date(entry.to).toLocaleString()}</p>)}</div>}<div className="form-footer"><button className="primary-button" type="submit">Reschedule</button></div></form></Modal>
}
function ShortcutsModal({ onClose }: { onClose: () => void }) { return <Modal title="Keyboard shortcuts" description="Shortcuts are disabled while you are typing in a field." onClose={onClose}><div className="shortcut-list"><span><kbd>Q</kbd>Quick capture</span><span><kbd>N</kbd>New task</span><span><kbd>G</kbd>Today</span><span><kbd>P</kbd>Personal notes</span><span><kbd>S</kbd>Sync now</span><span><kbd>?</kbd>Show shortcuts</span><span><kbd>Esc</kbd>Close dialog</span></div></Modal> }

function App() {
  const forge = useForgeboard()
  const display = useAppScale()
  const [view, setViewState] = useState<View>({ type: 'notes' })
  const [notesCaptureBlocked, setNotesCaptureBlocked] = useState(false)
  const setView = useCallback((next: View) => { if (!notesCaptureBlocked) setViewState(next) }, [notesCaptureBlocked])
  const [modal, setModal] = useState<ModalName>(null)
  const [taskBoard, setTaskBoard] = useState<BoardKey | undefined>()
  const [rescheduleTask, setRescheduleTask] = useState<Task | undefined>()
  const [notificationTaskId, setNotificationTaskId] = useState<string>()
  const [notesQuery, setNotesQuery] = useState('')
  const [toast, setToast] = useState('')
  const [mobileNav, setMobileNav] = useState(false)
  const [, setClockTick] = useState(0)
  const activeProjectId = view.type === 'project' || view.type === 'notes' ? view.projectId : undefined
  const activeProject = useMemo(() => activeProjectId ? forge.workspace.projects.find((project) => project.id === activeProjectId) : undefined, [activeProjectId, forge.workspace.projects])
  const updates = useMemo(() => deriveActivityNotifications(forge.workspace), [forge.workspace])
  const readIds = useMemo(() => new Set((forge.workspace.notificationReads ?? []).map((receipt) => receipt.id)), [forge.workspace.notificationReads])
  const unreadIds = useMemo(() => new Set(updates.filter((item) => !readIds.has(item.id)).map((item) => item.id)), [updates, readIds])
  const notificationsReady = forge.ready && (!forge.configured || Boolean(forge.syncMeta.lastSyncedAt) || Boolean(forge.syncMeta.lastError) || !forge.syncMeta.online)
  const { toasts, dismissToast, dismissAllToasts } = useActivityToasts({ items: updates, ready: notificationsReady, workspaceId: forge.workspace.id })
  const notificationTask = forge.workspace.tasks.find((task) => task.id === notificationTaskId && !task.deletedAt)
  const { markNotificationsRead } = forge.actions
  const checkedNotificationVisit = useRef(false)

  // Opening the feed checks the current snapshot, never unseen future arrivals.
  useEffect(() => {
    if (view.type !== 'notifications') { checkedNotificationVisit.current = false; return }
    if (!notificationsReady || checkedNotificationVisit.current || document.visibilityState === 'hidden') return
    checkedNotificationVisit.current = true
    if (unreadIds.size) markNotificationsRead([...unreadIds])
    dismissAllToasts()
  }, [view.type, notificationsReady, unreadIds, markNotificationsRead, dismissAllToasts])
  useEffect(() => {
    const openSettings = () => setModal('connection')
    window.addEventListener('forgeboard:settings', openSettings)
    return () => window.removeEventListener('forgeboard:settings', openSettings)
  }, [])
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (event.ctrlKey || event.metaKey || event.altKey || modal || document.querySelector('[role="dialog"]') || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) return
      if (event.key.toLowerCase() === 'q') { event.preventDefault(); setModal('capture') }
      if (event.key.toLowerCase() === 'n') { event.preventDefault(); setTaskBoard(undefined); setModal('task') }
      if (event.key.toLowerCase() === 'g') { event.preventDefault(); setView({ type: 'overview' }) }
      if (event.key.toLowerCase() === 'p') { event.preventDefault(); setView({ type: 'notes' }) }
      if (event.key.toLowerCase() === 's') { event.preventDefault(); void forge.actions.syncNow() }
      if (event.key === '?') { event.preventDefault(); setModal('shortcuts') }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [forge.actions, modal, setView])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3000)
    return () => window.clearTimeout(timer)
  }, [toast])
  useEffect(() => {
    const timer = window.setInterval(() => setClockTick((value) => value + 1), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const navigate = (next: View) => { setView(next); setMobileNav(false); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  const openTaskModal = (board?: BoardKey) => { setTaskBoard(board); setModal('task') }
  const openReschedule = (task: Task) => { setRescheduleTask(task); setModal('reschedule') }
  const openUpdate = (item: ActivityNotification) => {
    markNotificationsRead([item.id])
    dismissToast(item.id)
    if (item.taskId && forge.workspace.tasks.some((task) => task.id === item.taskId && !task.deletedAt)) {
      setNotificationTaskId(item.taskId)
      setMobileNav(false)
    } else navigate(item.kind === 'summary' || item.kind === 'handoff' ? { type: 'notifications' } : item.projectId ? { type: 'project', projectId: item.projectId } : { type: 'notifications' })
  }
  const searchAllNotes = (query: string) => {
    setNotesQuery(query)
    if (view.type !== 'notes') { setView({ type: 'notes' }); requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.pn-keep-search input')?.focus()) }
  }
  const syncLabel = forge.localSave.error ? 'Save failed' : forge.localSave.pending || forge.localSave.saving ? 'Saving…' : forge.syncMeta.syncing ? 'Syncing…' : forge.syncMeta.pendingWrites ? `${forge.syncMeta.pendingWrites} queued` : forge.syncMeta.lastSyncedAt ? 'Synced' : 'Not synced'

  return <div className={`app-shell ${view.type === 'notes' ? 'notes-home' : ''}`}>
    <aside className={`sidebar ${mobileNav ? 'mobile-open' : ''}`}>
      <div className="brand"><span className="brand-mark">F</span><div><strong>Forgeboard</strong><small>A clearer place for your work</small></div><button type="button" className="mobile-close icon-button" onClick={() => setMobileNav(false)} aria-label="Close navigation"><X size={20} /></button></div>
      <nav className="main-nav" aria-label="Main navigation">
        <button type="button" aria-current={view.type === 'notes' ? 'page' : undefined} className={view.type === 'notes' ? 'active' : ''} onClick={() => navigate({ type: 'notes' })}><NotebookPen size={18} />Personal notes</button>
        <button type="button" aria-current={view.type === 'overview' ? 'page' : undefined} className={view.type === 'overview' ? 'active' : ''} onClick={() => navigate({ type: 'overview' })}><LayoutDashboard size={18} />Today<span>{forge.workspace.tasks.filter((task) => !task.completedAt && !task.deletedAt).length}</span></button>
        <button type="button" aria-current={view.type === 'notifications' ? 'page' : undefined} className={`notification-nav ${view.type === 'notifications' ? 'active' : ''} ${unreadIds.size ? 'has-unread' : ''}`} onClick={() => navigate({ type: 'notifications' })}><Bell size={18} />Notifications<span aria-label={`${unreadIds.size} unread updates`}>{unreadIds.size || ''}</span></button>
        <button type="button" aria-current={view.type === 'reports' ? 'page' : undefined} className={view.type === 'reports' ? 'active' : ''} onClick={() => navigate({ type: 'reports' })}><FileText size={18} />Weekly reports</button>
      </nav>
      {view.type !== 'notes' && <form className="sidebar-note-search" role="search" aria-label="Search all project notes" onSubmit={(event) => { event.preventDefault(); navigate({ type: 'notes', projectId: activeProjectId }) }}>
        <label htmlFor="all-notes-search">Search every notebook</label>
        <div><Search size={15} /><input id="all-notes-search" type="search" aria-label="Search all notes" placeholder="Search all notes…" value={notesQuery} onChange={(event) => searchAllNotes(event.target.value)} /><button type="submit" aria-label="Show note search results"><ChevronRight size={16} /></button></div>
      </form>}
      <div className="nav-section-title"><span>Project boards</span><button type="button" onClick={() => setModal('project')} aria-label="Add project"><Plus size={16} /></button></div>
      <nav className="project-nav" aria-label="Projects">{forge.workspace.projects.filter((project) => !project.deletedAt).map((project) => <button type="button" key={project.id} aria-current={view.type === 'project' && view.projectId === project.id ? 'page' : undefined} className={view.type === 'project' && view.projectId === project.id ? 'active' : ''} onClick={() => navigate({ type: 'project', projectId: project.id })}><span className="nav-project-icon" style={{ background: `${project.color}22`, color: project.color }}>{project.icon}</span><span>{project.name}</span><small>{forge.workspace.tasks.filter((task) => task.projectId === project.id && !task.completedAt && !task.deletedAt).length}</small></button>)}</nav>
      <div className="sidebar-bottom"><button type="button" onClick={() => { setMobileNav(false); setModal('settings') }}><Settings size={17} />Settings<span className="sidebar-scale" aria-hidden="true">{display.scale}%</span></button></div>
    </aside>
    {mobileNav && <button type="button" className="nav-scrim" aria-label="Close navigation" onClick={() => setMobileNav(false)} />}
    <main className="main-area">
      <header className="topbar">
        <button className="menu-button" type="button" onClick={() => setMobileNav(true)} aria-label="Open navigation"><Menu size={21} /></button>
        <div className="topbar-context">{activeProject ? <><ProjectDot project={activeProject} /><span>{activeProject.name}</span></> : <><span className="topbar-mark">F</span><span>{view.type === 'notes' ? 'Personal notes' : view.type === 'notifications' ? 'Notifications' : view.type === 'reports' ? 'Weekly reports' : 'Studio overview'}</span></>}</div>
        <div className="topbar-actions">
          <span className={`sync-state ${forge.syncMeta.online ? '' : 'offline'}`}>{forge.syncMeta.online ? <Wifi size={14} /> : <WifiOff size={14} />}{syncLabel}</span>
          <button className={`notification-bell icon-button ${unreadIds.size ? 'has-unread' : ''}`} type="button" aria-label={`Notifications, ${unreadIds.size} unread`} onClick={() => navigate({ type: 'notifications' })}><Bell size={18} />{unreadIds.size > 0 && <span>{unreadIds.size > 99 ? '99+' : unreadIds.size}</span>}</button>
          <button className="sync-button" type="button" onClick={() => void forge.actions.syncNow()} disabled={forge.syncMeta.syncing} title="Sync now (S)" aria-label="Sync now"><RefreshCw size={15} className={forge.syncMeta.syncing ? 'spin' : ''} /></button>
          <button className="capture-button" type="button" onClick={() => setModal('capture')} aria-label="Quick capture" title="Quick capture (Q)"><Inbox size={15} /><span>Capture</span></button>
        </div>
      </header>
      {forge.localSave.error && view.type !== 'notes' && <div className="sync-error" role="alert"><AlertTriangle size={16} /><span>Your latest edits could not be saved on this device. Keep this tab open.</span><button type="button" onClick={() => { void forge.actions.flushLocalSaves().catch(() => {}) }}>Retry save</button></div>}
      {forge.syncMeta.lastError && <div className="sync-error"><AlertTriangle size={16} /><span>{forge.syncMeta.lastError}</span><button type="button" onClick={() => setModal('connection')}>Check connection</button></div>}
      <div className="content-wrap">
        {view.type === 'overview' && <GlobalView forge={forge} onProject={(id) => navigate({ type: 'project', projectId: id })} onTask={() => openTaskModal()} onDeadline={() => setModal('deadline')} onReschedule={openReschedule} />}
        {view.type === 'project' && <ProjectView key={view.projectId} forge={forge} projectId={view.projectId} onTask={openTaskModal} onDeadline={() => setModal('deadline')} onReschedule={openReschedule} onNotes={() => { setNotesQuery(''); navigate({ type: 'notes', projectId: view.projectId }) }} />}
        {view.type === 'reports' && <ReportsView forge={forge} />}
        {view.type === 'notes' && <PersonalNotes forge={forge} onAddProject={() => setModal('project')} initialProjectId={view.projectId} onProjectChange={(projectId) => navigate({ type: 'notes', projectId })} searchQuery={notesQuery} onSearchQueryChange={setNotesQuery} onCaptureBlockedChange={setNotesCaptureBlocked} />}
        {view.type === 'notifications' && <NotificationCenter items={updates} unreadIds={unreadIds} projects={forge.workspace.projects} onRead={markNotificationsRead} onOpen={openUpdate} />}
      </div>
    </main>
    <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
      <button type="button" className={view.type === 'overview' ? 'active' : ''} onClick={() => navigate({ type: 'overview' })}><LayoutDashboard size={20} /><span>Today</span></button>
      <button type="button" className={view.type === 'notes' ? 'active' : ''} onClick={() => navigate({ type: 'notes' })}><NotebookPen size={20} /><span>Notes</span></button>
      <button type="button" aria-label={view.type === 'notes' ? 'New checklist' : 'Add task'} onClick={() => { if(view.type === 'notes') window.dispatchEvent(new Event('forgeboard:new-note')); else {setTaskBoard(undefined);setModal('task')} }}><span className="mobile-add"><Plus size={24} /></span><span>{view.type === 'notes' ? 'New note' : 'Add task'}</span></button>
      <button type="button" className={view.type === 'reports' ? 'active' : ''} onClick={() => navigate({ type: 'reports' })}><FileText size={20} /><span>Reports</span></button>
    </nav>
    <ActivityToastStack items={toasts} projects={forge.workspace.projects} onOpen={openUpdate} onDismiss={dismissToast} />
    {notificationTask && <ReviewPanel key={notificationTask.id} forge={forge} task={notificationTask} onClose={() => setNotificationTaskId(undefined)} />}
    {modal === 'capture' && <CaptureModal forge={forge} activeProjectId={activeProjectId} onClose={() => setModal(null)} onRouted={setToast} />}
    {modal === 'project' && <ProjectModal forge={forge} onClose={() => setModal(null)} onCreated={(id) => navigate({ type: view.type === 'notes' ? 'notes' : 'project', projectId: id })} />}
    {modal === 'task' && <TaskModal forge={forge} activeProjectId={activeProjectId} initialBoard={taskBoard} onClose={() => setModal(null)} />}
    {modal === 'deadline' && <DeadlineModal forge={forge} activeProjectId={activeProjectId} onClose={() => setModal(null)} />}
    {modal === 'settings' && <Modal title="Settings" description="A comfortable display and a quieter workspace." onClose={() => setModal(null)}><div className="settings-body"><DisplaySettings scale={display.scale} onScaleChange={display.setScale} loading={display.loading} saveError={display.saveError} onOpenConnection={() => setModal('connection')} onOpenShortcuts={() => setModal('shortcuts')} /></div></Modal>}
    {modal === 'connection' && <ConnectionModal forge={forge} onClose={() => setModal(null)} />}
    {modal === 'shortcuts' && <ShortcutsModal onClose={() => setModal(null)} />}
    {modal === 'reschedule' && rescheduleTask && <RescheduleModal forge={forge} task={rescheduleTask} onClose={() => { setModal(null); setRescheduleTask(undefined) }} />}
    {toast && <div className="toast"><Check size={16} />{toast}</div>}
  </div>
}

export default App
