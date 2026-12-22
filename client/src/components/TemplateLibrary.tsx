import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Check, Copy, FilePlus2, Folder, FolderPlus, Lock, MoreHorizontal, Printer, Search, Tag, Trash2, Users, ShieldCheck } from 'lucide-preact';
import { api, templatePayload } from '../api';
import { emptyDocument, type PrinterProfile, type SessionUser, type TemplateGroup, type TemplateRecord, type TemplateSummary } from '../types';
import { ConfirmModal, Modal, PromptModal } from './Modal';

export function TemplateLibrary({ user, onOpen, onBatchPrint }: { user: SessionUser; onOpen: (template: TemplateRecord, readOnly?: boolean, printOnly?: boolean) => void; onBatchPrint: (templates: TemplateRecord[]) => void }) {
  const [items, setItems] = useState<TemplateSummary[]>([]);
  const [printers, setPrinters] = useState<PrinterProfile[]>([]);
  const [groups, setGroups] = useState<TemplateGroup[]>([]);
  const [groupId, setGroupIdState] = useState<number | null>(() => {
    const saved = sessionStorage.getItem('congxin-fast-label.templateGroupId');
    if (saved === null) return null;
    const parsed = Number(saved);
    return Number.isFinite(parsed) ? parsed : null;
  });
  const setGroupId = (value: number | null) => {
    setGroupIdState(value);
    if (value === null) sessionStorage.removeItem('congxin-fast-label.templateGroupId');
    else sessionStorage.setItem('congxin-fast-label.templateGroupId', String(value));
  };
  const [sort, setSortState] = useState<'updated' | 'name' | 'created'>(() => {
    const saved = sessionStorage.getItem('congxin-fast-label.templateSort');
    return saved === 'name' || saved === 'created' ? saved : 'updated';
  });
  const setSort = (value: 'updated' | 'name' | 'created') => {
    setSortState(value);
    sessionStorage.setItem('congxin-fast-label.templateSort', value);
  };
  const [dragTarget, setDragTarget] = useState<string | null>(null); const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [menuItemId, setMenuItemId] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [visibility, setVisibility] = useState<'all' | 'shared' | 'private'>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState<{ type: 'group' | 'deleteGroup' | 'deleteTemplate' | 'move' | 'moveBatch'; item?: TemplateSummary | TemplateGroup; parentId?: number } | null>(null);
  const selectedItems = useMemo(() => items.filter((item) => selectedIds.includes(item.id)), [items, selectedIds]);
  const batchSizeCompatible = selectedItems.length > 0 && selectedItems.every((item) => item.widthMm === selectedItems[0].widthMm && item.heightMm === selectedItems[0].heightMm);
  const rememberPosition = () => sessionStorage.setItem('congxin-fast-label.templateScrollTop', String(window.scrollY));
  useEffect(() => { const saved = Number(sessionStorage.getItem('congxin-fast-label.templateScrollTop')); if (Number.isFinite(saved) && saved > 0) requestAnimationFrame(() => window.scrollTo(0, saved)); }, []);
  const load = () => Promise.all([api.templates(), api.templateGroups()]).then(([templates, groupItems]) => {
    setItems(templates); setGroups(groupItems);
    if (groupId !== null && groupId > 0 && !groupItems.some((group) => group.id === groupId)) setGroupId(null);
  }).catch((e) => setError(e.message));
  useEffect(() => { void load(); api.printers().then(setPrinters).catch((e) => setError(e.message)); }, []);
  useEffect(() => { if (menuItemId === null) return; const close = (event: PointerEvent) => { const target = event.target; if (!(target instanceof Element) || !target.closest('.card-more')) setMenuItemId(null); }; document.addEventListener('pointerdown', close); return () => document.removeEventListener('pointerdown', close); }, [menuItemId]);
  const filtered = useMemo(() => items.filter((x) => (groupId === null || (groupId === 0 ? !x.groupId : x.groupId === groupId)) && (visibility === 'all' || x.visibility === visibility) && x.name.toLowerCase().includes(query.toLowerCase())).sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name, 'zh-CN') : sort === 'created' ? a.updatedAt.localeCompare(b.updatedAt) : b.updatedAt.localeCompare(a.updatedAt)), [items, groupId, visibility, query, sort]);
  const printerNames = useMemo(() => new Map(printers.map((printer) => [printer.id, printer.name])), [printers]);

  const create = async (data: { name: string; widthMm: number; heightMm: number; visibility: string; defaultPrinterProfileId: number }) => {
    try { const result = await api.createTemplate(templatePayload(data.name, data.widthMm, data.heightMm, data.visibility, 0, emptyDocument(), undefined, data.defaultPrinterProfileId)); setCreateOpen(false); onOpen(result); }
    catch (e) { setError((e as Error).message); }
  };
  const duplicate = async (item: TemplateSummary) => { try { await api.copyTemplate(item.id); await load(); } catch (e) { setError((e as Error).message); } };
  const remove = async (item: TemplateSummary) => setDialog({ type: 'deleteTemplate', item });
  const open = async (id: number) => { try { onOpen(await api.template(id)); } catch (e) { setError((e as Error).message); } };
  const openItem = async (item: TemplateSummary) => { try { rememberPosition(); onOpen(await api.template(item.id), item.locked && item.ownerUserId !== user.id && user.role !== 'admin'); } catch (e) { setError((e as Error).message); } };
  const printItem = async (item: TemplateSummary) => { try { rememberPosition(); onOpen(await api.template(item.id), item.locked && item.ownerUserId !== user.id && user.role !== 'admin', true); } catch (e) { setError((e as Error).message); } };
  const printSelected = async () => {
    if (!batchSizeCompatible) { setError('批量打印只能选择尺寸完全相同的模板。'); return; }
    try { rememberPosition(); const records = await Promise.all(selectedItems.map((item) => api.template(item.id))); onBatchPrint(records); }
    catch (e) { setError((e as Error).message); }
  };
  const move = async (item: TemplateSummary, target: number | null) => { try { await api.moveTemplateGroup(item.id, target || undefined); await load(); } catch (e) { setError((e as Error).message); } };
  const moveMany = async (target: number | null) => { try { await Promise.all(selectedIds.map((id) => api.moveTemplateGroup(id, target || undefined))); setSelectedIds([]); await load(); } catch (e) { setError((e as Error).message); } };
  const dropToGroup = (event: DragEvent, target: number | null) => { event.preventDefault(); setDragTarget(null); const id = +(event.dataTransfer?.getData('text/template-id') || 0); const item = items.find((candidate) => candidate.id === id); if (item) void move(item, target); };
  const newGroup = async (parentId?: number) => setDialog({ type: 'group', parentId });
  const deleteGroup = async (group: TemplateGroup) => setDialog({ type: 'deleteGroup', item: group });
  const confirmDialog = async (value?: string) => { const current = dialog; setDialog(null); try { if (current?.type === 'group' && value?.trim()) await api.createTemplateGroup(value.trim(), current.parentId); if (current?.type === 'deleteGroup' && current.item) { await api.deleteTemplateGroup((current.item as TemplateGroup).id); if (groupId === (current.item as TemplateGroup).id) setGroupId(null); } if (current?.type === 'deleteTemplate' && current.item) await api.deleteTemplate((current.item as TemplateSummary).id); await load(); } catch (e) { setError((e as Error).message); } };

  return <main class="page-container template-library-page">
    <div class="library-controls">
      <label class="search-box"><Search size={17} /><input value={query} onInput={(e) => setQuery(e.currentTarget.value)} placeholder="搜索模板名称" aria-label="搜索模板" /></label>
      <div class="library-actions"><select value={sort} onChange={(e) => setSort(e.currentTarget.value as typeof sort)}><option value="updated">最近修改</option><option value="name">名称</option><option value="created">最早修改</option></select><div class="segmented" aria-label="可见性筛选">{(['all','shared','private'] as const).map((x) => <button class={x === visibility ? 'active' : ''} onClick={() => setVisibility(x)}>{x === 'all' ? '全部' : x === 'shared' ? '共享' : '私有'}</button>)}</div><button class="button primary compact new-template-button" onClick={() => setCreateOpen(true)}><FilePlus2 size={15} />新建模板</button></div>
    </div>
    {error && <div class="alert error dismissible">{error}<button onClick={() => setError('')}>×</button></div>}
    <div class="template-library-layout"><aside class="template-group-sidebar"><button class={`group-item ${groupId === null ? 'active' : ''} ${dragTarget === 'all' ? 'drop-target' : ''}`} onClick={() => setGroupId(null)} onDragEnter={() => setDragTarget('all')} onDragLeave={() => setDragTarget(null)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => dropToGroup(e, null)}><Folder size={15} />全部模板</button><button class={`group-item ${groupId === 0 ? 'active' : ''} ${dragTarget === 'none' ? 'drop-target' : ''}`} onClick={() => setGroupId(0)} onDragEnter={() => setDragTarget('none')} onDragLeave={() => setDragTarget(null)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => dropToGroup(e, null)}><Folder size={15} />未分组</button><div class="group-divider" />{groups.filter((group) => !group.parentId).map((parent) => <div class="group-tree"><div class={`group-row ${dragTarget === String(parent.id) ? 'drop-target' : ''}`} onDragEnter={() => setDragTarget(String(parent.id))} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragTarget(null); }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => dropToGroup(e, parent.id)}><button class={`group-item ${groupId === parent.id ? 'active' : ''}`} onClick={() => setGroupId(parent.id)}><Folder size={15} />{parent.name}</button><button class="group-add" onClick={() => newGroup(parent.id)} title="新建子分组">+</button><button class="group-delete" onClick={() => deleteGroup(parent)} title="删除分组">×</button></div>{groups.filter((group) => group.parentId === parent.id).map((child) => <div class={`group-row child ${dragTarget === String(child.id) ? 'drop-target' : ''}`} onDragEnter={() => setDragTarget(String(child.id))} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragTarget(null); }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => dropToGroup(e, child.id)}><button class={`group-item ${groupId === child.id ? 'active' : ''}`} onClick={() => setGroupId(child.id)}><Folder size={14} />{child.name}</button><button class="group-delete" onClick={() => deleteGroup(child)} title="删除分组">×</button></div>)}</div>)}<button class="group-create" onClick={() => newGroup()}><FolderPlus size={14} />新建分组</button></aside><section class="template-results">{selectedIds.length > 0 && <div class="batch-toolbar"><span>已选 {selectedIds.length} 个模板</span><button class="button primary compact" disabled={!batchSizeCompatible} onClick={() => void printSelected()}><Printer size={14} />批量打印</button><button class="button secondary compact" onClick={() => setDialog({ type: 'moveBatch' })}>修改分组</button><button class="button secondary compact" onClick={() => setSelectedIds([])}>取消选择</button>{!batchSizeCompatible && <small>只能批量打印相同尺寸模板</small>}</div>}{filtered.length === 0 ? <div class="empty-state"><div class="empty-icon"><Tag size={30} /></div><h2>还没有符合条件的模板</h2><p>创建一个准确尺寸的标签，从文字、条码或 PDF 页面开始。</p><button class="button secondary" onClick={() => setCreateOpen(true)}>创建第一个模板</button></div> :
      <div class="template-grid">{filtered.map((item) => <article class="template-card" key={item.id} draggable={item.ownerUserId === user.id || user.role === 'admin'} onDragStart={(event) => { if (event.dataTransfer) { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/template-id', String(item.id)); } }}>
        <button class="template-preview" onClick={() => openItem(item)} aria-label={`打开 ${item.name}`}>
          {item.previewDataUrl ? <img src={item.previewDataUrl} alt="" /> : <div class="blank-label" style={{ aspectRatio: `${item.widthMm}/${item.heightMm}` }}><Tag size={25} /></div>}
        </button>
        <div class="template-info"><div class="template-title-row"><h3>{item.name}</h3><span class={`visibility-chip ${item.visibility}`}>{item.locked ? <ShieldCheck size={12} /> : item.visibility === 'shared' ? <Users size={12} /> : <Lock size={12} />}{item.locked ? '已锁定' : item.visibility === 'shared' ? '共享' : '私有'}</span></div><p class="template-dimensions">{item.widthMm} × {item.heightMm} mm · {item.groupName || '未分组'} · {item.defaultPrinterProfileId ? printerNames.get(item.defaultPrinterProfileId) || '打印配置不可用' : '未设置打印配置'}</p><p>{item.ownerName} · v{item.version} · {new Date(item.updatedAt).toLocaleString()}</p></div>
        <div class="card-actions"><label class="template-select"><input type="checkbox" checked={selectedIds.includes(item.id)} onChange={() => setSelectedIds((ids) => ids.includes(item.id) ? ids.filter((id) => id !== item.id) : [...ids, item.id])} aria-label={`选择 ${item.name}`} /><Check size={13} /></label><button class="card-primary-action" onClick={() => printItem(item)}><Printer size={14} />打印</button><button onClick={() => duplicate(item)}><Copy size={14} />复制</button><div class="card-more"><button class="card-more-button" onClick={() => setMenuItemId(menuItemId === item.id ? null : item.id)} aria-label={`更多操作：${item.name}`} title="更多操作"><MoreHorizontal size={17} /></button>{menuItemId === item.id && <div class="card-more-menu" onClick={(event) => event.stopPropagation()}>{(item.ownerUserId === user.id || user.role === 'admin') && <button onClick={() => { setMenuItemId(null); void api.lockTemplate(item.id, !item.locked).then(load).catch((e) => setError(e.message)); }}>{item.locked ? <ShieldCheck size={14} /> : <Lock size={14} />}{item.locked ? '解锁模板' : '锁定模板'}</button>}<button onClick={() => { setMenuItemId(null); setDialog({ type: 'move', item }); }}><Folder size={14} />修改分组</button>{(item.ownerUserId === user.id || user.role === 'admin') && <button class="danger-text" onClick={() => { setMenuItemId(null); void remove(item); }}><Trash2 size={14} />删除模板</button>}</div>}</div></div>
      </article>)}</div>}
      </section></div>
    {createOpen && <CreateTemplateModal onClose={() => setCreateOpen(false)} onCreate={create} />}
    {dialog?.type === 'group' && <PromptModal title="新建分组" message="请输入分组名称" onClose={() => setDialog(null)} onConfirm={(value) => void confirmDialog(value)} />}
    {(dialog?.type === 'move' || dialog?.type === 'moveBatch') && <MoveGroupModal groups={groups} onClose={() => setDialog(null)} onConfirm={(target) => { setDialog(null); if (dialog.type === 'moveBatch') void moveMany(target); else if (dialog.item) void move(dialog.item as TemplateSummary, target); }} />}
    {dialog?.type === 'deleteGroup' && <ConfirmModal title="删除分组" message={`删除分组“${(dialog.item as TemplateGroup).name}”？其中的模板将移动到未分组。`} danger onClose={() => setDialog(null)} onConfirm={() => void confirmDialog()} />}
    {dialog?.type === 'deleteTemplate' && <ConfirmModal title="移入回收状态" message={`确定将“${(dialog.item as TemplateSummary).name}”移入回收状态吗？`} danger onClose={() => setDialog(null)} onConfirm={() => void confirmDialog()} />}
    {selectedIds.length > 0 && <div class="batch-floating-toolbar" role="toolbar" aria-label="批量操作"><strong>已选 {selectedIds.length} 个模板</strong><button class="button primary compact" disabled={!batchSizeCompatible} onClick={() => void printSelected()}><Printer size={14} />批量打印</button><button class="button secondary compact" onClick={() => setDialog({ type: 'moveBatch' })}>修改分组</button><button class="button secondary compact" onClick={() => setSelectedIds([])}>取消选择</button>{!batchSizeCompatible && <span>只能批量打印相同尺寸模板</span>}</div>}
  </main>;
}

function CreateTemplateModal({ onClose, onCreate }: { onClose: () => void; onCreate: (data: { name: string; widthMm: number; heightMm: number; visibility: string; defaultPrinterProfileId: number }) => void }) {
  const [name, setName] = useState('新标签'); const [width, setWidth] = useState(60); const [height, setHeight] = useState(60); const [visibility, setVisibility] = useState('shared');
  const [printers, setPrinters] = useState<PrinterProfile[]>([]); const [printerId, setPrinterId] = useState(0); const [printerError, setPrinterError] = useState('');
  useEffect(() => { api.printers().then((items) => { const enabled = items.filter((item) => item.enabled); setPrinters(enabled); if (enabled[0]) setPrinterId(enabled[0].id); }).catch((error) => setPrinterError(error.message)); }, []);
  return <Modal title="新建标签模板" onClose={onClose}>
    <form onSubmit={(e) => { e.preventDefault(); if (printerId) onCreate({ name, widthMm: width, heightMm: height, visibility, defaultPrinterProfileId: printerId }); }}>
      <div class="modal-body form-grid"><label class="span-2">模板名称<input value={name} onInput={(e) => setName(e.currentTarget.value)} required maxLength={120} autoFocus /></label><label>宽度（mm）<input type="number" min="5" max="1000" step="0.1" value={width} onInput={(e) => setWidth(+e.currentTarget.value)} /></label><label>高度（mm）<input type="number" min="5" max="1000" step="0.1" value={height} onInput={(e) => setHeight(+e.currentTarget.value)} /></label><label class="span-2">默认打印配置<select value={printerId} onChange={(e) => setPrinterId(+e.currentTarget.value)} required><option value="0" disabled>请选择打印配置</option>{printers.map((printer) => <option key={printer.id} value={printer.id}>{printer.name} — {printer.paperName}</option>)}</select></label>{!printers.length && <div class="span-2 alert warning">尚无启用的打印配置，请让管理员先完成配置。</div>}{printerError && <div class="span-2 alert error">{printerError}</div>}<label class="span-2">可见性<select value={visibility} onChange={(e) => setVisibility(e.currentTarget.value)}><option value="shared">共享 — 所有用户可见和编辑</option><option value="private">私有 — 仅自己和管理员可见</option></select></label></div>
      <footer class="modal-actions"><button type="button" class="button secondary" onClick={onClose}>取消</button><button class="button primary" disabled={!printerId}>创建并编辑</button></footer>
    </form>
  </Modal>;
}

function MoveGroupModal({ groups, onClose, onConfirm }: { groups: TemplateGroup[]; onClose: () => void; onConfirm: (groupId: number | null) => void }) {
  const [value, setValue] = useState('');
  return <Modal title="选择目标分组" onClose={onClose}><div class="modal-body"><p>选择后将模板移动到对应分组。</p><div class="group-picker-tree"><button class={value === '' ? 'selected' : ''} onClick={() => setValue('')}><Folder size={15} />未分组</button>{groups.filter((group) => !group.parentId).map((parent) => <div key={parent.id}><button class={value === String(parent.id) ? 'selected' : ''} onClick={() => setValue(String(parent.id))}><Folder size={15} />{parent.name}</button>{groups.filter((group) => group.parentId === parent.id).map((child) => <button key={child.id} class={`child ${value === String(child.id) ? 'selected' : ''}`} onClick={() => setValue(String(child.id))}><Folder size={14} />{child.name}</button>)}</div>)}</div></div><footer class="modal-actions"><button class="button secondary" onClick={onClose}>取消</button><button class="button primary" onClick={() => onConfirm(value ? +value : null)}>确定</button></footer></Modal>;
}
