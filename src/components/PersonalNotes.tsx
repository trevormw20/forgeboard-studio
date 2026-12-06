import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { ArrowLeft, Check, ChevronRight, FolderPlus, Layers3, NotebookPen, Palette, Pin, Plus, Redo2, Search, Tag, Trash2, Undo2, X } from 'lucide-react'
import type { useForgeboard } from '../hooks/useForgeboard'
import type { NoteChecklistItem, PersonalNote } from '../types'
import { deletedPersonalNoteRoots } from '../lib/personalNotes'
import { orderedChecklist, recoverChecklistSnapshot } from '../lib/noteChecklist'
import { createId, isoNow } from '../lib/ids'
import { NoteConflictCopies } from './NoteConflictCopies'
import { NoteChecklist } from './NoteChecklist'
import { NoteChecklistPreview } from './NoteChecklistPreview'
import './personal-notes.css'

type Forge = ReturnType<typeof useForgeboard>
type NoteChanges = Partial<Pick<PersonalNote, 'title' | 'body' | 'color' | 'labelIds' | 'pinned'>>
const COLORS = [
  { name: 'Slate', color: '#8094ad' },
  { name: 'Blue', color: '#73a7ed' },
  { name: 'Lavender', color: '#b59be8' },
  { name: 'Rose', color: '#df9ab6' },
  { name: 'Peach', color: '#e2aa7b' },
  { name: 'Honey', color: '#d6bc74' },
  { name: 'Sage', color: '#8bbca7' },
  { name: 'Aqua', color: '#7bbec7' },
]
const noteTitle = (note: PersonalNote) => note.title.trim() || orderedChecklist(note.checklist ?? []).find(({ item }) => item.text.trim())?.item.text.trim() || 'Untitled note'
function firstCheckbox(text = ''): NoteChecklistItem {
  const at = isoNow()
  return { id: createId('note-check'), text, order: 0, createdAt: at, updatedAt: at }
}
function newChecklist(projectId?: string, parentId?: string, color = '#8094ad', labelIds: string[] = []): PersonalNote {
  const at = isoNow()
  return { id: createId('note-draft'), projectId, parentId, title: '', body: '', checklist: [firstCheckbox()], color, labelIds, createdAt: at, updatedAt: at }
}
const scopeKey = (id?: string) => id ?? ''
const sameScope = (left?: string, right?: string) => scopeKey(left) === scopeKey(right)

// Broken, cross-project, or deleted parent links become roots rather than hiding
// surviving notes after a concurrent change on another device.
function parentOf(note: PersonalNote, notes: PersonalNote[]): PersonalNote | undefined {
  if (!note.parentId || note.parentId === note.id) return undefined
  const parent = notes.find((item) => item.id === note.parentId && !item.deletedAt && sameScope(item.projectId, note.projectId))
  if (!parent) return undefined
  const visited = new Set([note.id])
  let current: PersonalNote | undefined = parent
  while (current) {
    if (visited.has(current.id)) return undefined
    visited.add(current.id)
    current = notes.find((item) => item.id === current?.parentId && !item.deletedAt && sameScope(item.projectId, note.projectId))
  }
  return parent
}

function noteStyle(color?: string): CSSProperties {
  return { '--note-color': /^#[\da-f]{3}([\da-f]{3})?$/i.test(color ?? '') ? color : '#8094ad' } as CSSProperties
}

function NoteDetails({ body, onChange }: { body: string; onChange: (body: string) => void }) {
  const [open, setOpen] = useState(Boolean(body))
  return <details className="pn-details" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}><summary>Note details</summary><label className="pn-body-label"><span className="sr-only">Note text</span><textarea aria-label="Note text" value={body} rows={3} maxLength={100000} onChange={(event) => onChange(event.target.value)} /></label></details>
}

export function PersonalNotes({ forge, onAddProject, initialProjectId, onProjectChange, searchQuery, onSearchQueryChange, onCaptureBlockedChange }: {
  forge: Forge
  onAddProject: () => void
  initialProjectId?: string
  onProjectChange?: (projectId?: string) => void
  searchQuery?: string
  onSearchQueryChange?: (query: string) => void
  onCaptureBlockedChange?: (blocked: boolean) => void
}) {
  const [scope, setScope] = useState(initialProjectId ?? '')
  const [allProjects, setAllProjects] = useState(!initialProjectId)
  const [editorOpen, setEditorOpen] = useState(false)
  const [listView, setListView] = useState(false)
  const scopeRef = useRef(scope)
  const [selectedId, setSelectedId] = useState<string>()
  const [localQuery, setLocalQuery] = useState('')
  const query = searchQuery ?? localQuery
  // The first checkbox is already the editor. Nothing is written merely by
  // opening Notes; the same row is promoted in place on the first real edit.
  const [session, setSession] = useState(() => { const note = newChecklist(initialProjectId); return { key: note.id, note } })
  const persistedId = useRef<string | undefined>(undefined)
  const captureFailed = useRef(false)
  const [captureBlocked, setCaptureBlocked] = useState(false)
  const setCaptureFailure = useCallback((failed: boolean) => { captureFailed.current = failed; setCaptureBlocked(failed) }, [])
  const [focusEditor, setFocusEditor] = useState(false)
  const [bodyOpen, setBodyOpen] = useState(false)
  const [labelFilter, setLabelFilter] = useState('')
  const [showLabels, setShowLabels] = useState(false)
  const [labelId, setLabelId] = useState<string>()
  const [labelName, setLabelName] = useState('')
  const [labelColor, setLabelColor] = useState('#b59be8')
  const [error, setError] = useState('')
  const [lastDeleted, setLastDeleted] = useState<{ id: string; title: string }>()
  const { flushLocalSaves } = forge.actions
  useEffect(() => { onCaptureBlockedChange?.(captureBlocked) }, [captureBlocked, onCaptureBlockedChange])
  useEffect(() => () => onCaptureBlockedChange?.(false), [onCaptureBlockedChange])
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!captureFailed.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])
  useEffect(() => () => { void flushLocalSaves().catch(() => { /* The draft stays queued for retry. */ }) }, [flushLocalSaves])
  useEffect(() => {
    const incoming = initialProjectId ?? ''
    // A global result updates the App's project context after selecting the note.
    // Keep that selection; only an externally selected notebook resets it.
    if (incoming === scopeRef.current || captureFailed.current) return
    void flushLocalSaves().catch(() => { /* The draft stays queued for retry. */ })
    scopeRef.current = incoming
    setScope(incoming)
    setAllProjects(!initialProjectId)
    setEditorOpen(false)
    setSelectedId(undefined)
    setLabelFilter('')
    setShowLabels(false)
    setLabelId(undefined)
    setLabelName('')
    setLocalQuery('')
    onSearchQueryChange?.('')
    const note = newChecklist(incoming || undefined)
    setSession({ key: note.id, note })
    persistedId.current = undefined
    setCaptureFailure(false)
    setFocusEditor(false)
    setBodyOpen(false)
    setError('')
  }, [initialProjectId, flushLocalSaves, onSearchQueryChange, setCaptureFailure])
  function flushNote() { void flushLocalSaves().catch(() => { /* Save errors are shown below the editor. */ }) }
  function setQuery(value: string) { setLocalQuery(value); onSearchQueryChange?.(value) }
  const projects = forge.workspace.projects.filter((project) => !project.deletedAt)
  const project = projects.find((item) => item.id === scope)
  // A removed project must not make an otherwise recoverable notebook invisible.
  const scopeExists = !scope || Boolean(project)
  const allNotes = forge.workspace.personalNotes ?? []
  const notes = allNotes.filter((note) => !note.deletedAt)
  const scopedNotes = notes.filter((note) => sameScope(note.projectId, scope))
  const deletedNotes = allNotes.filter((note) => note.deletedAt && sameScope(note.projectId, scope))
  const deletedRoots = deletedPersonalNoteRoots(deletedNotes)
  const allLabels = (forge.workspace.noteLabels ?? []).filter((label) => !label.deletedAt)
  const labels = allLabels.filter((label) => !label.projectId || label.projectId === scope)
  const selected = scopedNotes.find((note) => note.id === selectedId)
  // A remote deletion must not remove the row from under the user's cursor.
  // Keep the open snapshot until they leave, or explicitly recover a failed edit.
  const removedWhileOpen = Boolean(selectedId && (!selected || session.note.checklist?.some((item) => !item.deletedAt && !selected.checklist?.some((current) => current.id === item.id && !current.deletedAt))))
  const editing = captureBlocked || removedWhileOpen ? session.note : selected ?? session.note
  const history = forge.noteHistory[editing.id]
  const historyBlocked = !selected || captureBlocked || removedWhileOpen
  useEffect(() => {
    // Retain the last external GitHub/cache snapshot if a later sync deletes it.
    // oxlint-disable-next-line react/set-state-in-effect
    if (selected && !removedWhileOpen && !captureBlocked) setSession((current) => current.note === selected ? current : { ...current, note: selected })
  }, [selected, removedWhileOpen, captureBlocked])
  const scopeName = project?.name ?? (scope ? 'Archived project notes' : 'General notes')
  const breadcrumbs: PersonalNote[] = []
  if (editing) {
    let current: PersonalNote | undefined = editing
    const visited = new Set<string>()
    while (current && !visited.has(current.id)) {
      visited.add(current.id)
      breadcrumbs.unshift(current)
      current = parentOf(current, notes)
    }
  }
  const globalSearch = Boolean(query.trim())
  const searching = Boolean(globalSearch || labelFilter)
  const shown = (globalSearch || allProjects ? notes : scopedNotes).filter((note) => {
    const textMatches = !query.trim() || `${note.title}\n${note.body}\n${(note.checklist ?? []).filter((item) => !item.deletedAt).map((item) => item.text).join('\n')}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
    const labelMatches = globalSearch || !labelFilter || note.labelIds?.includes(labelFilter)
    const locationMatches = searching || (editorOpen && selected ? parentOf(note, notes)?.id === selected.id : !parentOf(note, notes))
    return textMatches && labelMatches && locationMatches
  }).sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.id.localeCompare(b.id))
  const pinned = shown.filter((note) => note.pinned)
  const others = shown.filter((note) => !note.pinned)
  const cloudState = forge.localSave.error ? 'Not saved yet · Keep this tab open and retry' : forge.localSave.pending || forge.localSave.saving ? 'Saving automatically…' : !forge.configured ? 'Saved on this device · Connect GitHub to sync' : !forge.syncMeta.online ? 'Saved on this device · Offline, sync queued' : forge.syncMeta.lastError ? 'Saved on this device · Sync needs attention' : forge.syncMeta.syncing ? 'Saved on this device · Syncing to GitHub…' : forge.syncMeta.dirty ? 'Saved on this device · Waiting to sync' : forge.syncMeta.lastSyncedAt ? 'Synced with your private GitHub vault' : 'Edits save automatically on this device'

  function attempt(action: () => void) {
    try { action(); setError(''); return true }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save this change. Please try again.'); return false }
  }

  function changeScope(id: string) {
    if (captureFailed.current) return
    flushNote()
    setAllProjects(id === '*')
    id = id === '*' ? '' : id
    setEditorOpen(false)
    scopeRef.current = id
    setScope(id)
    setSelectedId(undefined)
    setQuery('')
    setLabelFilter('')
    setShowLabels(false)
    setLabelId(undefined)
    setLabelName('')
    setError('')
    const note = newChecklist(id || undefined)
    setSession({ key: note.id, note })
    persistedId.current = undefined
    setCaptureFailure(false)
    setFocusEditor(false)
    setBodyOpen(false)
    onProjectChange?.(id || undefined)
  }

  function openNote(id?: string) {
    if (captureFailed.current) return
    setEditorOpen(Boolean(id))
    flushNote()
    const target = id ? notes.find((note) => note.id === id) : undefined
    if (target) setAllProjects(false)
    if (target && !sameScope(target.projectId, scope)) {
      scopeRef.current = target.projectId ?? ''
      setScope(target.projectId ?? '')
      setShowLabels(false)
      setLabelId(undefined)
      setLabelName('')
      onProjectChange?.(target.projectId)
    }
    setSelectedId(id)
    setFocusEditor(true)
    const note = target ?? newChecklist(scope || undefined)
    setSession({ key: createId('editor'), note })
    persistedId.current = target?.id
    setBodyOpen(Boolean(target?.body))
    setCaptureFailure(false)
    setQuery('')
    setLabelFilter('')
    setError('')
  }

  function addNote(parentId?: string) {
    if (captureFailed.current) return
    setEditorOpen(true)
    flushNote()
    const note = newChecklist(scope || undefined, parentId, editing.color, labelFilter ? [labelFilter] : [])
    setSession({ key: note.id, note })
    persistedId.current = undefined
    setSelectedId(undefined)
    setFocusEditor(true)
    setBodyOpen(false)
    setQuery('')
    setError('')
  }

  useEffect(() => {
    const capture = () => addNote()
    window.addEventListener('forgeboard:new-note', capture)
    return () => window.removeEventListener('forgeboard:new-note', capture)
  })

  function activateEditor(note = editing, baseline = note): string {
    if (persistedId.current) {
      const current = allNotes.find((item) => item.id === persistedId.current)
      if (current && !sameScope(current.projectId, session.note.projectId)) throw new Error('This checklist moved to another notebook. Save your draft as a new checklist in the original notebook.')
      return persistedId.current
    }
    const { projectId, parentId, title, body, checklist, color, labelIds, pinned } = baseline
    const id = forge.actions.addPersonalNote({ projectId, parentId, title, body, checklist, color, labelIds, pinned })
    // Resolve rapidly repeated events before React renders the saved snapshot.
    persistedId.current = id
    setSelectedId(id)
    setSession((current) => ({ ...current, note: { ...note, id } }))
    return id
  }

  function editCheckbox(itemId: string, text: string) {
    const snapshot = { ...editing, checklist: editing.checklist?.map((item) => item.id === itemId ? { ...item, text } : item) }
    setSession((current) => ({ ...current, note: snapshot }))
    // Whitespace is visible in the draft but does not create an empty saved note.
    if (!persistedId.current && !text.trim()) return
    const okay = attempt(() => {
      // Create the empty baseline and record the first text edit together, so
      // the first typing burst can be undone without deleting the note itself.
      const id = activateEditor(snapshot, editing)
      forge.actions.updateNoteChecklistItem(id, itemId, { text })
    })
    // Another row may still contain a failed edit. Only explicit recovery or
    // discard clears that protection, not a successful edit elsewhere.
    if (!okay) setCaptureFailure(true)
  }

  function recoverCapture() {
    if (!captureFailed.current) return
    const okay = attempt(() => {
      const { projectId, parentId, title, body, color, labelIds, pinned } = editing
      const checklist = recoverChecklistSnapshot(editing.checklist ?? [])
      const id = forge.actions.addPersonalNote({ projectId, parentId, title, body, checklist, color, labelIds, pinned })
      persistedId.current = id
      setCaptureFailure(false)
      setSelectedId(id)
      setSession((current) => ({ ...current, note: { ...editing, id, checklist } }))
      flushNote()
    })
    if (!okay) setCaptureFailure(true)
  }

  function discardFailedCapture() {
    if (!window.confirm('Discard this unsaved checklist edit? Already saved notes will stay unchanged.')) return
    setCaptureFailure(false)
    setError('')
    openNote()
  }

  function updateNote(changes: NoteChanges) {
    const okay = attempt(() => forge.actions.updatePersonalNote(activateEditor(), { ...(editing.parentId && !parentOf(editing, notes) ? { parentId: undefined } : {}), ...changes }))
    if (okay) setSession((current) => ({ ...current, note: { ...current.note, ...changes } }))
  }

  function deleteCheckbox(itemId: string) {
    forge.actions.deleteNoteChecklistItem(activateEditor(), itemId)
    // An intentional local deletion is not a missing remote draft.
    const rows = orderedChecklist(editing.checklist ?? [])
    const index = rows.findIndex(({ item }) => item.id === itemId)
    const removed = new Set<string>()
    if (index >= 0) {
      removed.add(itemId)
      for (let next = index + 1; next < rows.length && rows[next].depth > rows[index].depth; next++) removed.add(rows[next].item.id)
    }
    const at = isoNow()
    setSession((current) => ({ ...current, note: { ...current.note, checklist: current.note.checklist?.map((item) => removed.has(item.id) ? { ...item, deletedAt: at } : item) } }))
  }

  function navigateHistory(direction: 'undo' | 'redo') {
    if (captureFailed.current || historyBlocked || !selected) return
    attempt(() => {
      const note = direction === 'undo' ? forge.actions.undoPersonalNote(selected.id) : forge.actions.redoPersonalNote(selected.id)
      // Undo can intentionally remove newly added rows. Keep the editor's
      // recovery snapshot aligned so that is not mistaken for a remote deletion.
      if (note) setSession((current) => ({ ...current, note }))
    })
  }

  // Use the existing checklist for both a new unsaved row and saved notes. Its
  // React key and item IDs do not change when the first keystroke saves the note.
  const checklistForge: Forge = { ...forge, actions: { ...forge.actions,
    updateNoteChecklistItem: (_noteId, itemId, input) => editCheckbox(itemId, input.text),
    addNoteChecklistItem: (_noteId, input) => forge.actions.addNoteChecklistItem(activateEditor(), input),
    toggleNoteChecklistItem: (_noteId, itemId) => forge.actions.toggleNoteChecklistItem(activateEditor(), itemId),
    moveNoteChecklistItem: (_noteId, itemId, direction) => forge.actions.moveNoteChecklistItem(activateEditor(), itemId, direction),
    repositionNoteChecklistItem: (_noteId, itemId, position) => forge.actions.repositionNoteChecklistItem(activateEditor(), itemId, position),
    deleteNoteChecklistItem: (_noteId, itemId) => deleteCheckbox(itemId),
    restoreNoteChecklistItem: (_noteId, itemId) => forge.actions.restoreNoteChecklistItem(activateEditor(), itemId),
  } }

  function removeNote(note: PersonalNote) {
    attempt(() => {
      const parent = parentOf(note, notes)
      forge.actions.deletePersonalNote(note.id)
      setLastDeleted({ id: note.id, title: noteTitle(note) })
      if (selectedId === note.id) openNote(parent?.id)
    })
  }

  function saveLabel() {
    attempt(() => {
      const existing = labels.find((label) => label.id === labelId)
      forge.actions.saveNoteLabel({ id: labelId, projectId: existing ? existing.projectId : scope || undefined, name: labelName, color: labelColor })
      setLabelName('')
      setLabelId(undefined)
    })
  }

  function renderCard(note: PersonalNote) {
    const children = notes.filter((child) => parentOf(child, notes)?.id === note.id)
    const parent = parentOf(note, notes)
    const hasChecklist = note.checklist !== undefined
    const cardLabels = globalSearch ? allLabels.filter((label) => !label.projectId || sameScope(label.projectId, note.projectId)) : labels
    const notebookName = projects.find((item) => item.id === note.projectId)?.name ?? (note.projectId ? 'Archived project notes' : 'General notes')
    return <article className={`pn-card ${hasChecklist ? 'pn-checklist-card' : ''}`} key={note.id} style={noteStyle(note.color)} onClick={(event) => { if (!(event.target as HTMLElement).closest('button,input,label,a')) openNote(note.id) }}>
      <button className="pn-card-open" onClick={() => openNote(note.id)} aria-label={`Open note: ${noteTitle(note)}`}>
        {note.title.trim() && <h3>{note.title}</h3>}
        {(globalSearch || allProjects) && <span className="pn-result-notebook"><NotebookPen size={12} />{notebookName}</span>}
        {note.body && <p>{note.body}</p>}
        {!note.body && !children.length && !(note.checklist ?? []).some((item) => !item.deletedAt) && <p className="pn-card-placeholder">{hasChecklist ? 'Open to add checklist items.' : 'Open to edit or add a checklist.'}</p>}
        {searching && parent && <span className="pn-card-location"><Layers3 size={12} />Inside {noteTitle(parent)}</span>}
        {children.length > 0 && <span className="pn-child-count"><Layers3 size={13} />{children.length} sub-note{children.length === 1 ? '' : 's'}</span>}
        {(note.labelIds ?? []).some((id) => cardLabels.some((label) => label.id === id)) && <span className="pn-card-labels">{cardLabels.filter((label) => note.labelIds?.includes(label.id)).map((label) => <span className="pn-label" key={label.id} style={noteStyle(label.color)}><i />{label.name}</span>)}</span>}
      </button>
      <NoteChecklistPreview note={note} forge={forge} />
      <div className="pn-card-actions">
        <span>{new Date(note.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
        <button className={`pn-icon ${note.pinned ? 'is-pinned' : ''}`} aria-label={`${note.pinned ? 'Unpin' : 'Pin'} note: ${noteTitle(note)}`} aria-pressed={Boolean(note.pinned)} onClick={() => attempt(() => forge.actions.updatePersonalNote(note.id, { pinned: !note.pinned }))}><Pin size={15} /></button>
        <button className="pn-icon" aria-label={`Delete note: ${noteTitle(note)}`} onClick={() => removeNote(note)}><Trash2 size={15} /></button>
      </div>
    </article>
  }

  return <section className={`personal-notes keep-notes ${editorOpen ? 'is-editing-note' : ''} ${listView ? 'is-list-view' : ''}`} aria-label="Personal notes">
    <div className="pn-keep-search"><Search size={20} /><input aria-label="Search all notes" type="search" placeholder="Search notes" value={query} onChange={(event)=>{flushNote();setQuery(event.target.value)}} />{query&&<button className="pn-icon" aria-label="Clear note search" onClick={()=>setQuery('')}><X size={18}/></button>}<button className="pn-icon" aria-label={listView?'Show note grid':'Show note list'} onClick={()=>setListView(!listView)}><Layers3 size={19}/></button></div>
    <div className="pn-keep-filter"><label className="sr-only" htmlFor="pn-project">Project notebook</label><select id="pn-project" value={allProjects?'*':scope} onChange={(event)=>changeScope(event.target.value)}><option value="*">All notes</option><option value="">General notes</option>{projects.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}{!scopeExists&&<option value={scope}>Archived project notes</option>}</select><button className="pn-icon" aria-label="Manage labels" aria-expanded={showLabels} onClick={()=>setShowLabels(!showLabels)}><Tag size={18}/></button><button className="pn-icon" aria-label="Add project notes" onClick={onAddProject}><FolderPlus size={18}/></button></div>
    {globalSearch && <div className="pn-global-search-state"><Search size={15} /><span>Searching <strong>all project notebooks</strong> for “{query.trim()}”</span><button className="pn-text-button" onClick={() => setQuery('')}><X size={14} />Clear search</button></div>}


    <button className="pn-new-fab" aria-label="New note" title="New checklist" onClick={()=>addNote()}><Plus size={30}/></button>

    {!globalSearch && labels.length > 0 && <div className="pn-label-filters" aria-label="Filter notes by label"><button className={`pn-label-filter ${!labelFilter ? 'active' : ''}`} aria-pressed={!labelFilter} onClick={() => setLabelFilter('')}>All labels</button>{labels.map((label) => <button key={label.id} className={`pn-label-filter ${labelFilter === label.id ? 'active' : ''}`} style={noteStyle(label.color)} aria-pressed={labelFilter === label.id} onClick={() => setLabelFilter(labelFilter === label.id ? '' : label.id)}><i />{label.name}</button>)}</div>}

    {showLabels && <section className="pn-label-manager" aria-label="Manage note labels"><div><h3>Make labels your own</h3><p>Labels belong to this notebook. Choose any color.</p></div><form onSubmit={(event) => { event.preventDefault(); saveLabel() }}><label>Label name<input required maxLength={80} value={labelName} placeholder="Ideas, references, launch…" onChange={(event) => setLabelName(event.target.value)} /></label><label className="pn-custom-color">Label color<input type="color" value={labelColor} onChange={(event) => setLabelColor(event.target.value)} /></label><button className="pn-small-button" type="submit">{labelId ? 'Save label' : 'Add label'}</button>{labelId && <button type="button" className="pn-text-button" onClick={() => { setLabelId(undefined); setLabelName('') }}>Cancel edit</button>}</form>{labels.length > 0 && <ul>{labels.map((label) => <li key={label.id}><span className="pn-label" style={noteStyle(label.color)}><i />{label.name}{!label.projectId && scope && <small> · General</small>}</span><button className="pn-text-button" onClick={() => { setLabelId(label.id); setLabelName(label.name); setLabelColor(label.color) }}>Edit<span className="sr-only"> label {label.name}</span></button><button className="pn-icon" aria-label={`Delete label: ${label.name}`} onClick={() => attempt(() => { forge.actions.deleteNoteLabel(label.id); if (labelFilter === label.id) setLabelFilter(''); if (labelId === label.id) { setLabelId(undefined); setLabelName('') } })}><Trash2 size={14} /></button></li>)}</ul>}</section>}

    {lastDeleted && <div className="pn-undo" role="status"><span>“{lastDeleted.title}” and its sub-notes moved to trash.</span><button onClick={() => attempt(() => { forge.actions.restorePersonalNote(lastDeleted.id); setLastDeleted(undefined) })}><Undo2 size={15} />Undo delete</button><button className="pn-icon" aria-label="Dismiss delete notice" onClick={() => setLastDeleted(undefined)}><X size={14} /></button></div>}
    {(error || captureBlocked) && <div className="pn-error" role="alert">{error || 'Your checklist edit could not be saved.'}{captureBlocked && <><p>Your edited checkbox is still here. Copy it or save it as a new checklist before leaving Notes.</p><button className="pn-text-button" onClick={recoverCapture} disabled={!scopeExists}>Save draft as new checklist</button><button className="pn-text-button" onClick={discardFailedCapture}>Discard unsaved draft</button></>}</div>}
    {forge.localSave.error && <p className="pn-error" role="alert">Your latest edits are still open here, but could not be saved on this device. Keep this tab open.<button className="pn-text-button" onClick={flushNote}>Retry save</button></p>}

    {!searching && editorOpen && <>
      <nav className="pn-breadcrumbs" aria-label="Note location"><button onClick={() => openNote()}>{scopeName}</button>{breadcrumbs.map((note, index) => <span key={note.id}><ChevronRight size={13} />{index === breadcrumbs.length - 1 ? <span aria-current="page">{noteTitle(note)}</span> : <button onClick={() => openNote(note.id)}>{noteTitle(note)}</button>}</span>)}</nav>
      <section className="pn-editor" aria-label="Note editor" style={noteStyle(editing.color)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) flushNote() }}>
        <div className="pn-editor-top"><button className="pn-text-button" aria-label={parentOf(editing, notes) ? 'Back to parent' : 'All notes'} onClick={() => openNote(parentOf(editing, notes)?.id)}><ArrowLeft size={16} /><span className="pn-back-label">{parentOf(editing, notes) ? 'Back to parent' : 'All notes'}</span></button><div className="pn-editor-actions"><button className="pn-icon" aria-label="Undo note edit" title="Undo note edit" disabled={historyBlocked || !history?.canUndo} onClick={() => navigateHistory('undo')}><Undo2 size={16} /></button><button className="pn-icon" aria-label="Redo note edit" title="Redo note edit" disabled={historyBlocked || !history?.canRedo} onClick={() => navigateHistory('redo')}><Redo2 size={16} /></button><button className={`pn-icon ${editing.pinned ? 'is-pinned' : ''}`} aria-label={editing.pinned ? 'Unpin current note' : 'Pin current note'} aria-pressed={Boolean(editing.pinned)} onClick={() => updateNote({ pinned: !editing.pinned })}><Pin size={16} /></button><button className="pn-icon" aria-label="Delete current note and sub-notes" onClick={() => selected ? removeNote(selected) : openNote()}><Trash2 size={16} /></button><button className="pn-small-button" aria-label="Close note" onClick={() => openNote(parentOf(editing, notes)?.id)}><X size={15} />Close</button></div></div>
        {<label className="pn-title-label"><span className="sr-only">Note title</span><input autoFocus key={session.key} aria-label="Note title" placeholder="Title" value={editing.title} maxLength={300} onChange={(event) => { updateNote({ title: event.target.value }) }} /></label>}
        <NoteChecklist key={session.key} forge={checklistForge} note={editing} autoFocus={focusEditor} />
        {(editing.body || bodyOpen) && <NoteDetails key={`${session.key}:details`} body={editing.body} onChange={(body) => { setBodyOpen(true); updateNote({ body }) }} />}
        <details className="pn-editor-tools"><summary><Palette size={18}/>Note options</summary>{editorOpen && selected && <button className="pn-text-button pn-add-child" onClick={()=>addNote(selected.id)}><Plus size={15}/>Add sub-note</button>}<div className="pn-editor-options"><fieldset className="pn-colors"><legend><Palette size={14} />Note color</legend><div>{COLORS.map((color) => <button key={color.name} type="button" title={color.name} aria-label={`${color.name} note color`} aria-pressed={editing.color === color.color} style={{ backgroundColor: color.color }} onClick={() => updateNote({ color: color.color })}>{editing.color === color.color && <Check size={15} />}</button>)}<label className="pn-color-picker" title="Custom note color"><Palette size={15} /><span className="sr-only">Custom note color</span><input aria-label="Custom note color" type="color" value={editing.color ?? '#8094ad'} onChange={(event) => updateNote({ color: event.target.value })} /></label></div></fieldset><div className="pn-note-labels"><span><Tag size={14} />Labels</span><div>{labels.map((label) => <label className={`pn-label-check ${editing.labelIds?.includes(label.id) ? 'active' : ''}`} key={label.id} style={noteStyle(label.color)}><input type="checkbox" checked={Boolean(editing.labelIds?.includes(label.id))} onChange={(event) => updateNote({ labelIds: event.target.checked ? [...(editing.labelIds ?? []), label.id] : editing.labelIds?.filter((id) => id !== label.id) })} />{label.name}</label>)}<button className="pn-text-button" onClick={() => setShowLabels(true)}><Plus size={13} />{labels.length ? 'Manage' : 'Create a label'}</button></div></div></div>
        </details>
        <p className="pn-save-state" role="status"><Check size={12} />{cloudState}</p>
      </section>
    </>}

    {(!editorOpen || searching || selected) && (searching || shown.length > 0) && <div className="pn-grid-heading"><h3>{searching ? `${globalSearch ? 'All notebooks' : 'Search results'}${shown.length ? ` · ${shown.length}` : ''}` : selected ? 'Sub-notes' : 'Your notes'}</h3>{searching && <button className="pn-text-button" onClick={() => { setQuery(''); setLabelFilter('') }}>Clear filters</button>}</div>}
    {(!editorOpen || Boolean(selected) || searching) && (!shown.length ? searching && <div className="pn-empty"><span className="pn-empty-icon"><Search size={25} /></span><h3>No matching notes</h3><p>Try another word or clear your label filter.</p></div> : <>{pinned.length > 0 && <><h4 className="pn-group-title"><Pin size={13} />Pinned</h4><div className="pn-grid">{pinned.map(renderCard)}</div></>}{others.length > 0 && <>{pinned.length > 0 && <h4 className="pn-group-title">Other notes</h4>}<div className="pn-grid">{others.map(renderCard)}</div></>}</>)}
    {!editorOpen && deletedNotes.length > 0 && <details className="pn-trash"><summary><Trash2 size={15} />Recently deleted<span>{deletedNotes.length}</span></summary><p>Deleted notes stay in your private workspace until you restore them. Restoring a group brings back the sub-notes deleted with it.</p><ul>{(deletedRoots.length ? deletedRoots : [deletedNotes[0]]).sort((a, b) => Date.parse(b.deletedAt!) - Date.parse(a.deletedAt!)).map((note) => <li key={note.id}><div><strong>{noteTitle(note)}</strong><small>Deleted {new Date(note.deletedAt!).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</small></div><button className="pn-small-button" aria-label={`Restore note group: ${noteTitle(note)}`} onClick={() => attempt(() => { forge.actions.restorePersonalNote(note.id); if (lastDeleted?.id === note.id) setLastDeleted(undefined) })}><Undo2 size={14} />Restore group</button></li>)}</ul></details>}
    {!editorOpen && <NoteConflictCopies forge={forge} projectId={scope || undefined} />}
    {!editorOpen && !shown.length && !searching && <p className="pn-keep-empty">Your notes live here. Tap + for a checklist.</p>}
    {!editorOpen && <footer className="pn-footer"><Check size={13} /><span>{cloudState}. Notes are not sent to AI for summaries.</span></footer>}
  </section>
}
