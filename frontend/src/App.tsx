import { useEffect, useRef, useState, type FormEvent } from 'react';

type Priority = '상' | '중' | '하';
type Tab = '전체' | 'Today' | 'Task' | 'Upcoming';
type Page = '기록일지' | '캘린더' | '설정' | '개인정보' | '로그인';
type Kind = 'task' | 'today' | 'upcoming';
type RecordBase = { id: string; priority: Priority; content: string; note: string; taskId?: string; date?: string };
export type Task = RecordBase & { completed: boolean; dueDate: string };
export type Today = RecordBase & { completed: boolean };
export type Upcoming = RecordBase & { dueDate: string };
type Entry = Task | Today | Upcoming;
type Draft = Omit<Task, 'id'>;
type Memo = { id: string; date: string; content: string };
type Store = { task: Task[]; today: Today[]; upcoming: Upcoming[]; memos: Memo[]; defaultTab: Tab; profile?: { name: string; email: string } };
type Column = 'completed' | 'priority' | 'dueDate' | 'content' | 'note';

const TABS: Tab[] = ['전체', 'Today', 'Task', 'Upcoming'];
const PAGES: Page[] = ['기록일지', '캘린더'];
const TITLES: Record<Kind, string> = { task: 'Task', today: 'Today', upcoming: 'Upcoming' };
const LABELS: Record<Column, string> = { completed: '완료', priority: '중요도', dueDate: '기한', content: '내용', note: '비고' };
const COLUMNS: Record<Kind, Column[]> = {
  task: ['completed', 'priority', 'dueDate', 'content', 'note'],
  today: ['completed', 'priority', 'content', 'note'],
  upcoming: ['priority', 'dueDate', 'content', 'note'],
};
const STORAGE = 'tempo:records:v2';
const LEGACY_TASKS = 'osis-tempo:tasks:v1';
const LEGACY_NOTES = 'osis-tempo:notes:v1';
const EMPTY_DRAFT: Draft = { completed: false, priority: '중', dueDate: '', content: '', note: '' };
const newId = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
function dateKey(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}
function readJson(key: string): unknown {
  try { const value = localStorage.getItem(key); return value === null ? null : JSON.parse(value); }
  catch { return null; }
}
function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function priority(value: unknown): Priority { return value === '상' || value === '하' ? value : '중'; }
function string(value: unknown): string { return typeof value === 'string' ? value : ''; }
function base(value: unknown): RecordBase {
  const row = object(value);
  return { id: string(row.id) || newId(), priority: priority(row.priority), content: string(row.content), note: string(row.note), taskId: string(row.taskId) || undefined, date: string(row.date) || undefined };
}
function array(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }
function loadStore(): Store {
  const saved = readJson(STORAGE);
  if (saved !== null && typeof saved === 'object' && !Array.isArray(saved)) {
    const s = object(saved);
    return {
      task: array(s.task).map(row => ({ ...base(row), completed: object(row).completed === true, dueDate: string(object(row).dueDate) })),
      today: array(s.today).map(row => ({ ...base(row), date: string(object(row).date) || dateKey(new Date()), completed: object(row).completed === true })),
      upcoming: array(s.upcoming).map(row => ({ ...base(row), dueDate: string(object(row).dueDate) })),
      memos: array(s.memos).map(value => { const m = object(value); return { id: string(m.id) || newId(), date: string(m.date), content: string(m.content) }; }).filter(m => /^\d{4}-\d{2}-\d{2}$/.test(m.date)),
      profile: { name: string(object(s.profile).name), email: string(object(s.profile).email) },
      defaultTab: TABS.includes(s.defaultTab as Tab) ? s.defaultTab as Tab : '전체',
    };
  }
  // 기존 데모의 작업 및 메모는 새 구조로 옮기되 원래 저장 키는 유지한다.
  const legacy = array(readJson(LEGACY_TASKS)).map(object).filter(row => typeof row.title === 'string');
  const task = legacy.map(row => ({ id: string(row.id) || newId(), priority: priority(row.priority), content: string(row.title), note: '', completed: row.done === true, dueDate: '' }));
  const today = legacy.flatMap((row, index) => row.today === true ? [{ id: newId(), priority: task[index].priority, content: task[index].content, note: '', completed: task[index].completed }] : []);
  const oldNote = readJson(LEGACY_NOTES);
  const memos = typeof oldNote === 'string' && oldNote.trim() && oldNote !== '오늘의 계획, 학습 기록, 아이디어를 자유롭게 작성하세요.'
    ? [{ id: newId(), date: dateKey(new Date()), content: oldNote }] : [];
  return { task, today, upcoming: [], memos, defaultTab: '전체' };
}
function sortValue(row: Entry, column: Column): string | number {
  switch (column) {
    case 'completed': return 'completed' in row && row.completed ? 1 : 0;
    case 'dueDate': return 'dueDate' in row ? row.dueDate || '9999-99-99' : '';
    case 'priority': return { '상': 0, '중': 1, '하': 2 }[row.priority];
    default: return row[column];
  }
}
function compare(a: Entry, b: Entry, column: Column) {
  const x = sortValue(a, column), y = sortValue(b, column);
  return typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'ko');
}

function RecordGrid({ kind, rows, tasks, activeTask, onAdd, onPatch, onDelete }: {
  kind: Kind; rows: Entry[]; tasks: Task[]; activeTask: string | null; onAdd: (draft: Draft) => void;
  onPatch: (id: string, patch: Partial<Draft>) => void; onDelete: (id: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [sort, setSort] = useState<{ column: Column; ascending: boolean } | null>(null);
  const columns = COLUMNS[kind];
  const sorted = sort ? [...rows].sort((a, b) => compare(a, b, sort.column) * (sort.ascending ? 1 : -1)) : rows;
  const columnCount = columns.length + (editing ? 1 : 0);
  const count = rows.filter(row => 'completed' in row && row.completed).length;
  const formId = 'add-' + kind;
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (draft && scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [draft !== null]);
  function startAdd() { setDraft({ ...EMPTY_DRAFT, taskId: activeTask || undefined }); setSelected(null); }
  function saveDraft(event: FormEvent) {
    event.preventDefault();
    if (!draft || !draft.content.trim()) return;
    onAdd({ ...draft, content: draft.content.trim() });
    setDraft(null);
  }
  function cell(row: Entry | Draft, column: Column, change: (patch: Partial<Draft>) => void, isDraft = false) {
    const label = TITLES[kind] + ' ' + LABELS[column];
    if (column === 'completed') return <input aria-label={label} type="checkbox" checked={'completed' in row && row.completed} onChange={e => change({ completed: e.target.checked })}/>;
    if (column === 'priority') return <select aria-label={label} className={'priority priority-' + row.priority} value={row.priority} onChange={e => change({ priority: priority(e.target.value) })}><option>상</option><option>중</option><option>하</option></select>;
    if (column === 'dueDate') return <input aria-label={label} type="date" value={'dueDate' in row ? row.dueDate : ''} onChange={e => change({ dueDate: e.target.value })}/>;
    const field = <input aria-label={label} className={column === 'content' && 'completed' in row && row.completed ? 'completed-text' : ''} value={row[column]} placeholder={isDraft ? (column === 'content' ? '내용 입력' : '비고 입력') : ''} required={isDraft && column === 'content'} form={isDraft ? formId : undefined} autoFocus={isDraft && column === 'content'} onChange={e => change({ [column]: e.target.value })}/>;
    return column === 'content' && kind !== 'task' ? <div className="linked-content">{field}<select aria-label="연결 Task" value={row.taskId || ''} onChange={e => change({ taskId: e.target.value || undefined })}><option value="">독립 업무</option>{tasks.map(task => <option key={task.id} value={task.id}>{task.content}</option>)}</select></div> : field;
  }
  return <section className={'record-panel panel-' + kind}>
    <header className="panel-heading">
      <div><h2>{TITLES[kind]}</h2><span className="record-count">{kind === 'upcoming' ? rows.length + '건' : count + ' / ' + rows.length + ' 완료'}</span></div>
      <div className="panel-actions">
        <button type="button" className={'button ' + (editing ? 'primary' : 'secondary')} aria-pressed={editing} onClick={() => { setEditing(value => !value); setSelected(null); }}>{editing ? '완료' : '편집'}</button>
      </div>
    </header>
    <form id={formId} onSubmit={saveDraft}/>
    <div className="table-scroll" ref={scrollRef}>
      <table className={'record-table' + (editing ? ' editing' : '')}>
        <colgroup>{columns.map(column => <col key={column} className={'col-' + column}/>)}{editing && <col className="col-delete"/>}</colgroup>
        <thead><tr>{columns.map(column => <th key={column} scope="col" aria-sort={sort?.column === column ? (sort.ascending ? 'ascending' : 'descending') : 'none'}><button onClick={() => setSort(current => ({ column, ascending: current?.column === column ? !current.ascending : true }))}>{LABELS[column]}{sort?.column === column && <span aria-hidden="true">{sort.ascending ? ' ↑' : ' ↓'}</span>}</button></th>)}{editing && <th scope="col" className="delete-cell" aria-label="삭제"/>}</tr></thead>
        <tbody>
          {sorted.map(row => <tr key={row.id} className={selected === row.id ? 'selected-row' : ''} onClick={() => setSelected(row.id)} onFocusCapture={() => setSelected(row.id)}>
            {columns.map(column => <td key={column}>{cell(row, column, patch => onPatch(row.id, patch))}</td>)}
            {editing && <td className="delete-cell"><button type="button" className="row-delete" aria-label={(row.content || TITLES[kind]) + ' 삭제'} title="삭제" onClick={event => { event.stopPropagation(); onDelete(row.id); setSelected(null); }}>−</button></td>}
          </tr>)}
          {!rows.length && !draft && <tr><td colSpan={columnCount} className="empty-cell">등록된 기록이 없습니다.</td></tr>}
          {draft && <tr className="draft-row">{columns.map(column => <td key={column}>{cell(draft, column, patch => setDraft(current => current ? { ...current, ...patch } : null), true)}</td>)}{editing && <td className="delete-cell"/>}</tr>}
          {!draft && <tr className="add-row"><td colSpan={columnCount}><button type="button" className="add-record" onClick={startAdd}>＋ 추가</button></td></tr>}
        </tbody>
      </table>
    </div>
    {draft && <div className="draft-actions"><span>새 레코드</span><button className="button secondary" onClick={() => setDraft(null)}>취소</button><button className="button primary" form={formId} type="submit" disabled={!draft.content.trim()}>저장</button></div>}
  </section>;
}

function Calendar({ memos, records, compact = false, onAdd, onEdit, onDelete }: {
  memos: Memo[]; records: Store; compact?: boolean; onAdd: (date: string, content: string) => void;
  onEdit: (id: string, content: string) => void; onDelete: (id: string) => void;
}) {
  const now = new Date();
  const [month, setMonth] = useState(() => new Date(now.getFullYear(), now.getMonth(), 1));
  const [selected, setSelected] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ id: string | null; content: string } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const today = dateKey(now);
  const firstDay = month.getDay();
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cellCount = Math.ceil((firstDay + days) / 7) * 7;
  const cells = Array.from({ length: cellCount }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i - firstDay + 1));
  const selectedMemos = memos.filter(memo => memo.date === selected);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (selected !== null && dialog && !dialog.open) dialog.showModal();
    if (selected === null && dialog?.open) dialog.close();
  }, [selected]);
  function close() { setSelected(null); setEditor(null); }
  function move(delta: number) { setMonth(current => new Date(current.getFullYear(), current.getMonth() + delta, 1)); close(); }
  function choose(date: Date) {
    setSelected(dateKey(date)); setEditor(null);
    if (date.getMonth() !== month.getMonth() || date.getFullYear() !== month.getFullYear()) setMonth(new Date(date.getFullYear(), date.getMonth(), 1));
  }
  function saveMemo(event: FormEvent) {
    event.preventDefault();
    if (!editor || !selected || !editor.content.trim()) return;
    if (editor.id === null) onAdd(selected, editor.content.trim());
    else onEdit(editor.id, editor.content.trim());
    setEditor(null);
  }
  return <div className={compact ? "mini-calendar calendar-layout" : "calendar-layout"}>
    <section className="record-panel calendar-panel">
      <header className="panel-heading calendar-heading"><div><button className="button secondary" aria-label="이전 달" onClick={() => move(-1)}>‹</button><h2>{month.getFullYear()}년 {month.getMonth() + 1}월</h2><button className="button secondary" aria-label="다음 달" onClick={() => move(1)}>›</button></div><button className="button secondary" onClick={() => { const date = new Date(); setMonth(new Date(date.getFullYear(), date.getMonth(), 1)); close(); }}>오늘</button></header>
      <div className="calendar-grid">
        {['일', '월', '화', '수', '목', '금', '토'].map((day, index) => <div className={'weekday weekday-' + index} key={day}>{day}</div>)}
        {cells.map(date => {
          const key = dateKey(date);
          const list = memos.filter(memo => memo.date === key);
          return <button type="button" key={key} aria-label={key + ' 메모 ' + list.length + '개'} aria-pressed={selected === key} className={['calendar-day', date.getMonth() !== month.getMonth() ? 'outside' : '', key === today ? 'current-day' : '', key === selected ? 'active-day' : ''].join(' ')} onClick={() => choose(date)}>
            <span className="day-number">{date.getDate()}</span>
            <span className="memo-dots" aria-hidden="true">{list.map(memo => <span key={memo.id} className="memo-dot"/>)}</span>
          </button>;
        })}
      </div>
    </section>
    <dialog ref={dialogRef} className="memo-dialog" aria-labelledby="memo-dialog-title" onCancel={e => { e.preventDefault(); close(); }} onClose={close} onClick={e => { if (e.target === e.currentTarget) close(); }}>
      {selected !== null && <section className="memo-dialog-inner">
        <header className="panel-heading"><div><h2 id="memo-dialog-title">{selected}</h2><span className="record-count">메모 {selectedMemos.length}건</span></div><button type="button" className="button secondary" aria-label="닫기" onClick={close}>×</button></header>
        <div className="memo-body">
          {selectedMemos.map(memo => <div className="memo-card" key={memo.id}><p>{memo.content}</p><div className="memo-actions"><button type="button" className="button secondary" onClick={() => setEditor({ id: memo.id, content: memo.content })}>수정</button><button type="button" className="button secondary danger" onClick={() => { if (window.confirm('메모를 삭제하시겠습니까?')) { onDelete(memo.id); if (editor?.id === memo.id) setEditor(null); } }}>삭제</button></div></div>)}
          {!selectedMemos.length && <p className="empty-hint">등록된 메모가 없습니다.</p>}
          <div className="day-linked"><strong>연결된 업무</strong>{[...records.today.filter(row => row.date === selected), ...records.task.filter(row => row.dueDate === selected), ...records.upcoming.filter(row => row.dueDate === selected)].map(row => <p key={row.id}>{"completed" in row && row.completed ? "✓ " : "· "}{row.content}</p>)}</div>
          {editor === null ? <button type="button" className="button primary memo-add" onClick={() => setEditor({ id: null, content: '' })}>＋ 메모 추가</button> :
            <form className="memo-form" onSubmit={saveMemo}>
              <label htmlFor="memo-content">{editor.id === null ? '새 메모' : '메모 수정'}</label>
              <textarea id="memo-content" autoFocus value={editor.content} onChange={e => setEditor(current => current ? { ...current, content: e.target.value } : null)} placeholder="메모를 입력하세요." required/>
              <div className="memo-actions"><button type="button" className="button secondary" onClick={() => setEditor(null)}>취소</button><button className="button primary" disabled={!editor.content.trim()} type="submit">저장</button></div>
            </form>}
        </div>
      </section>}
    </dialog>
  </div>;
}

export default function App() {
  const [data, setData] = useState<Store>(loadStore);
  const [page, setPage] = useState<Page>('기록일지');
  const [tab, setTab] = useState<Tab>(() => data.defaultTab);
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [activeTask, setActiveTask] = useState<string | null>(null);
  const [taskName, setTaskName] = useState('');
  const [addingTask, setAddingTask] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [currentDate, setCurrentDate] = useState(() => new Date());
  useEffect(() => {
    const refresh = () => setCurrentDate(previous => {
      const now = new Date();
      return dateKey(previous) === dateKey(now) ? previous : now;
    });
    const timer = window.setInterval(refresh, 1000);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, []);
  useEffect(() => {
    try { localStorage.setItem(STORAGE, JSON.stringify(data)); setStorageError(false); }
    catch { setStorageError(true); }
  }, [data]);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [menuOpen]);

  function add(kind: Kind, draft: Draft) {
    const row: RecordBase = { id: newId(), priority: draft.priority, content: draft.content, note: draft.note, taskId: kind === 'task' ? undefined : draft.taskId, date: kind === 'today' ? dateKey(currentDate) : undefined };
    setData(current => {
      if (kind === 'task') return { ...current, task: [...current.task, { ...row, completed: draft.completed, dueDate: draft.dueDate }] };
      if (kind === 'today') return { ...current, today: [...current.today, { ...row, completed: draft.completed }] };
      return { ...current, upcoming: [...current.upcoming, { ...row, dueDate: draft.dueDate }] };
    });
  }
  function patch(kind: Kind, id: string, change: Partial<Draft>) {
    setData(current => {
      if (kind === 'task') return { ...current, task: current.task.map(row => row.id === id ? { ...row, ...change } : row) };
      if (kind === 'today') return { ...current, today: current.today.map(row => row.id === id ? { ...row, ...change } : row) };
      return { ...current, upcoming: current.upcoming.map(row => row.id === id ? { ...row, ...change } : row) };
    });
  }
  function remove(kind: Kind, id: string) {
    setData(current => kind === 'task' ? { ...current, task: current.task.filter(row => row.id !== id), today: current.today.map(row => row.taskId === id ? { ...row, taskId: undefined } : row), upcoming: current.upcoming.map(row => row.taskId === id ? { ...row, taskId: undefined } : row) } : { ...current, [kind]: current[kind].filter(row => row.id !== id) });
    if (kind === 'task' && activeTask === id) setActiveTask(null);
  }
  function grid(kind: Kind) {
    return <RecordGrid key={kind} kind={kind} rows={data[kind].filter(row => !activeTask || (kind === 'task' ? row.id === activeTask : row.taskId === activeTask))} tasks={data.task} activeTask={activeTask} onAdd={draft => add(kind, draft)} onPatch={(id, change) => patch(kind, id, change)} onDelete={id => remove(kind, id)}/>;
  }
  function calendar(compact = false) { return <Calendar compact={compact} records={data} memos={data.memos} onAdd={(date, content) => setData(current => ({ ...current, memos: [...current.memos, { id: newId(), date, content }] }))} onEdit={(id, content) => setData(current => ({ ...current, memos: current.memos.map(memo => memo.id === id ? { ...memo, content } : memo) }))} onDelete={id => setData(current => ({ ...current, memos: current.memos.filter(memo => memo.id !== id) }))}/>; }
  const todayLabel = `${currentDate.getFullYear()}년 ${currentDate.getMonth() + 1}월 ${currentDate.getDate()}일`;
  const weekdayLabel = new Intl.DateTimeFormat('ko-KR', { weekday: 'long' }).format(currentDate);
  return <div className="app-shell">
    <header className="topbar">
      <button className="menu-toggle" aria-label={menuOpen ? '메뉴 닫기' : '메뉴 열기'} aria-expanded={menuOpen} aria-controls="side-menu" onClick={() => setMenuOpen(open => !open)}>{menuOpen ? '×' : '☰'}</button>
      <button className="brand" onClick={() => { setPage('기록일지'); setActiveTask(null); setMenuOpen(false); }}><span className="brand-symbol">◩</span>Tempo</button>
      <span className="topbar-divider"/><span className="page-label">{page}</span><div className="account-menu" onKeyDown={e => { if(e.key === "Escape") setAccountOpen(false); }}><button className="account-icon" aria-label="사용자 메뉴" aria-expanded={accountOpen} onClick={() => setAccountOpen(v => !v)}><svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="12" cy="8" r="3.5"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/></svg></button>{accountOpen && <><button className="account-backdrop" aria-label="사용자 메뉴 닫기" onClick={() => setAccountOpen(false)}/><nav className="account-dropdown"><strong>{data.profile?.name || "내 계정"}</strong><small>로컬 워크스페이스</small>{(["개인정보", "설정", "로그인"] as Page[]).map(item => <button key={item} onClick={() => { setPage(item); setAccountOpen(false); setMenuOpen(false); }}>{item}</button>)}</nav></>}</div>
    </header>
    {menuOpen && <><button className="menu-backdrop" aria-label="메뉴 닫기" onClick={() => setMenuOpen(false)}/><aside id="side-menu" className="sidebar" aria-label="메인 메뉴"><div className="sidebar-heading"><strong>Tempo</strong><button className="menu-toggle" aria-label="메뉴 닫기" onClick={() => setMenuOpen(false)}>×</button></div>{calendar(true)}<nav>{PAGES.map((item, index) => <button key={item} className={'nav-link ' + (page === item ? 'active' : '')} aria-current={page === item ? 'page' : undefined} onClick={() => { setPage(item); setActiveTask(null); setMenuOpen(false); }}><span aria-hidden="true">{['▦', '▣', '⚙'][index]}</span>{item}</button>)}</nav><section className="sidebar-tasks"><header><strong>Task</strong><button className="button secondary" aria-label="Task 추가" onClick={() => setAddingTask(v => !v)}>＋</button></header>{addingTask && <form onSubmit={e => { e.preventDefault(); if (!taskName.trim()) return; add("task", { ...EMPTY_DRAFT, content: taskName.trim() }); setTaskName(""); setAddingTask(false); setActiveTask(null); setPage("기록일지"); setTab("Task"); setMenuOpen(false); }}><input autoFocus aria-label="Task 이름" value={taskName} onChange={e => setTaskName(e.target.value)} placeholder="Task 이름"/><button className="button primary" type="submit">추가</button></form>}{data.task.map(task => <button key={task.id} className={"side-task " + (activeTask === task.id ? "active" : "")} onClick={() => { setActiveTask(task.id); setPage("기록일지"); setTab("전체"); setMenuOpen(false); }}>{task.completed ? "✓" : "○"} {task.content || "제목 없음"}</button>)}{!data.task.length && <small>등록된 Task가 없습니다.</small>}</section></aside></>}
    <main className="main-content">
      <div className="date-heading"><time className="current-date" dateTime={dateKey(currentDate)}><span>{todayLabel}</span><span className="current-weekday">{weekdayLabel}</span></time></div>
      <div className="page-heading"><h1>{page}</h1>{storageError && <span className="storage-warning" role="status">브라우저 저장 실패 · 현재 화면에만 유지됩니다.</span>}</div>
      {page === '기록일지' && <>
        {activeTask && <div className="task-filter"><strong>{data.task.find(t => t.id === activeTask)?.content}</strong><span>Today {data.today.filter(t => t.taskId === activeTask && t.completed).length}/{data.today.filter(t => t.taskId === activeTask).length} 완료</span><button className="button secondary" onClick={() => setActiveTask(null)}>전체 업무 보기</button></div>}
        <nav className="tabs" aria-label="기록일지 탭">{TABS.map(item => <button key={item} aria-pressed={tab === item} className={tab === item ? 'active' : ''} onClick={() => setTab(item)}>{item}</button>)}</nav>
        <div className={'record-layout ' + (tab === '전체' ? 'overview' : 'single')}>
          {(tab === '전체' || tab === 'Task') && grid('task')}
          {(tab === '전체' || tab === 'Today') && grid('today')}
          {(tab === '전체' || tab === 'Upcoming') && grid('upcoming')}
        </div>
      </>}
      {page === '캘린더' && calendar()}
      {page === '개인정보' && <section className="record-panel settings-panel"><header className="panel-heading"><h2>개인정보</h2></header><div className="settings-body"><p>현재 브라우저에만 저장되는 프로필입니다. 인증된 계정이 아닙니다.</p><label htmlFor="profile-name">이름</label><input id="profile-name" value={data.profile?.name || ''} onChange={e => setData(current => ({ ...current, profile: { name: e.target.value, email: current.profile?.email || '' } }))}/><label htmlFor="profile-email">이메일</label><input id="profile-email" type="email" value={data.profile?.email || ''} onChange={e => setData(current => ({ ...current, profile: { name: current.profile?.name || '', email: e.target.value } }))}/></div></section>}
      {page === '로그인' && <section className="record-panel settings-panel"><header className="panel-heading"><h2>로그인</h2></header><div className="settings-body"><p>서버 인증 연동 전 화면입니다. 실제 로그인은 Spring Boot 인증 API 구현 후 활성화됩니다.</p><label htmlFor="login-email">이메일</label><input id="login-email" type="email" disabled placeholder="이메일"/><label htmlFor="login-password">비밀번호</label><input id="login-password" type="password" disabled placeholder="비밀번호"/><button className="button primary" disabled>로그인</button></div></section>}
      {page === '설정' && <section className="record-panel settings-panel"><header className="panel-heading"><h2>화면 설정</h2></header><div className="settings-body"><label htmlFor="default-tab">기록일지 시작 탭</label><select id="default-tab" value={data.defaultTab} onChange={e => { const next = e.target.value as Tab; setData(current => ({ ...current, defaultTab: next })); setTab(next); }}>{TABS.map(item => <option key={item}>{item}</option>)}</select><p>기록일지의 기본 탭을 변경합니다. 모든 기록은 현재 브라우저에 저장되며 아직 다른 기기와 동기화되지 않습니다.</p></div></section>}
    </main>
  </div>;
}
