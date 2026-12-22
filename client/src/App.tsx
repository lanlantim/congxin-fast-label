import { lazy, Suspense } from 'preact/compat';
import { useEffect, useState } from 'preact/hooks';
import { History, LayoutGrid, LogOut, Settings, Tag, UserRound, Printer, X } from 'lucide-preact';
import { api } from './api';
import type { SessionUser, TemplateRecord, WindowsPrintJob } from './types';
import { Login } from './components/Login';
import { TemplateLibrary } from './components/TemplateLibrary';
import { Admin } from './components/Admin';
import { PrintHistory } from './components/PrintHistory';
import { ConfirmModal, Modal } from './components/Modal';
import { APP_VERSION } from './version';
import { RenderPage } from './components/RenderPage';

type Page = 'templates' | 'settings' | 'history';
const Editor = lazy(() => import('./components/Editor').then((module) => ({ default: module.Editor })));

export function App() {
  const renderToken = new URLSearchParams(window.location.search).get('renderToken');
  if (renderToken) return <RenderPage token={renderToken} />;
  const [user, setUser] = useState<SessionUser | null | undefined>(undefined);
  const [page, setPage] = useState<Page>('templates');
  const [editing, setEditing] = useState<{ template: TemplateRecord; readOnly: boolean; printOnly: boolean } | null>(null);
  const [batchPrint, setBatchPrint] = useState<TemplateRecord[] | null>(null);
  const startBatchPrint = (templates: TemplateRecord[]) => { if (!templates.length) return; setBatchPrint(templates); setEditing({ template: templates[0], readOnly: true, printOnly: true }); };
  useEffect(() => { api.me().then(setUser).catch(() => setUser(null)); }, []);
  if (user === undefined) return <div class="loading-screen"><div class="brand-mark"><Tag size={24} /></div><span>正在启动 Congxin Fast Label…</span></div>;
  if (!user) return <Login onLogin={setUser} />;
  if (editing) return <Suspense fallback={<div class="loading-screen"><div class="brand-mark"><Tag size={24} /></div><span>正在加载标签编辑器…</span></div>}><Editor key={editing.template.id} initial={editing.template} batchTemplates={batchPrint || undefined} readOnly={editing.readOnly} printOnly={editing.printOnly} onBack={() => { setBatchPrint(null); setEditing(null); }} onSaved={(template) => setEditing({ ...editing, template })} /></Suspense>;
  const logout = async () => { await api.logout().catch(() => {}); setUser(null); };
  return <div class="app-shell">
    <header class="app-header"><button class="app-brand" onClick={() => setPage('templates')}><span class="brand-mark small"><Tag size={18} /></span><span><strong>Congxin Fast Label</strong><small>标签工作台</small></span></button><nav><button class={page === 'templates' ? 'active' : ''} onClick={() => setPage('templates')}><LayoutGrid size={17} />模板</button><button class={page === 'history' ? 'active' : ''} onClick={() => setPage('history')}><History size={17} />打印记录</button>{user.role === 'admin' && <button class={page === 'settings' ? 'active' : ''} onClick={() => setPage('settings')}><Settings size={17} />系统设置</button>}</nav><span class="app-version">版本 {APP_VERSION}</span><PrintQueueIndicator /><div class="user-menu"><span class="user-avatar"><UserRound size={16} /></span><span><strong>{user.displayName}</strong><small>{user.role === 'admin' ? '管理员' : '普通用户'}</small></span><button class="icon-button" onClick={logout} title="退出登录"><LogOut size={17} /></button></div></header>
    {page === 'templates' && <TemplateLibrary user={user} onOpen={(template, readOnly, printOnly) => setEditing({ template, readOnly: !!readOnly, printOnly: !!printOnly })} onBatchPrint={startBatchPrint} />}
    {page === 'history' && <PrintHistory />}
    {page === 'settings' && user.role === 'admin' && <Admin />}
    {user.mustChangePassword && <ChangePassword user={user} onChanged={setUser} />}
  </div>;
}

function PrintQueueIndicator() {
  const [jobs, setJobs] = useState<WindowsPrintJob[]>([]); const [open, setOpen] = useState(false); const [error, setError] = useState(''); const [cancelPending, setCancelPending] = useState<WindowsPrintJob | null>(null);
  const load = async () => { try { setJobs(await api.windowsPrintQueue()); setError(''); } catch (e) { setError((e as Error).message); } };
  useEffect(() => { void load(); const timer = window.setInterval(() => void load(), 5000); return () => window.clearInterval(timer); }, []);
  const cancel = async () => { if (!cancelPending) return; try { await api.cancelWindowsPrintJob(cancelPending.printerName, cancelPending.jobId); setCancelPending(null); await load(); } catch (e) { setError((e as Error).message); setCancelPending(null); } };
  return <div class="print-queue-indicator"><button class={`queue-status-button ${jobs.some((job) => /error|offline|paused/i.test(job.status)) ? 'has-error' : ''}`} onClick={() => setOpen(!open)} title="查看 Windows 打印队列"><Printer size={16} /><span>打印队列</span>{jobs.length > 0 && <b>{jobs.length}</b>}</button>{open && <div class="print-queue-popover"><div class="print-queue-heading"><strong>Windows 打印队列</strong><button class="icon-button" onClick={() => setOpen(false)} title="关闭"><X size={15} /></button></div>{error && <div class="alert error">{error}</div>}{jobs.length === 0 ? <p class="print-queue-empty">当前没有打印任务</p> : <div class="print-queue-list">{jobs.map((job) => <div class="print-queue-item"><div><strong>{job.documentName || '未命名文档'}</strong><small>{job.printerName} · {job.status || '排队中'}</small><small>{job.userName || '未知用户'} · {job.submitted || '时间未知'}</small></div><button class="icon-button danger-text" onClick={() => setCancelPending(job)} title="取消打印任务"><X size={15} /></button></div>)}</div>}<button class="print-queue-refresh" onClick={() => void load()}>刷新</button></div>}{cancelPending && <ConfirmModal title="取消打印任务" message={`确定取消“${cancelPending.documentName || '打印任务'}”吗？`} danger onClose={() => setCancelPending(null)} onConfirm={() => void cancel()} />}</div>;
}

function ChangePassword({ user, onChanged }: { user: SessionUser; onChanged: (user: SessionUser) => void }) {
  const [current, setCurrent] = useState(''); const [next, setNext] = useState(''); const [confirmPassword, setConfirmPassword] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e: Event) => { e.preventDefault(); if (next !== confirmPassword) { setError('两次输入的新密码不一致'); return; } setBusy(true); setError(''); try { onChanged(await api.changePassword(current, next)); } catch (err) { setError((err as Error).message); setBusy(false); } };
  return <Modal title="请先修改初始密码" onClose={() => {}}><form onSubmit={submit}><div class="modal-body"><p>首次使用此账号时，请先修改初始密码。</p><label>当前密码<input type="password" value={current} onInput={(e) => setCurrent(e.currentTarget.value)} required autoFocus /></label><label>新密码（至少 6 个字符）<input type="password" value={next} onInput={(e) => setNext(e.currentTarget.value)} required minLength={6} /></label><label>再次输入新密码<input type="password" value={confirmPassword} onInput={(e) => setConfirmPassword(e.currentTarget.value)} required /></label>{error && <div class="alert error">{error}</div>}</div><footer class="modal-actions"><button class="button primary" disabled={busy}>{busy ? '正在保存…' : '修改密码并继续'}</button></footer></form></Modal>;
}
