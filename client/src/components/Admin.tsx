import { useEffect, useState } from 'preact/hooks';
import { CheckCircle2, Pencil, Plus, Printer, RefreshCw, Save, Trash2, UserCog, KeyRound, Link2 } from 'lucide-preact';
import { api } from '../api';
import type { InstalledPrinter, PrinterProfile, UserRecord, IntegrationClient, WarehousePrintRoute, TemplateSummary } from '../types';
import { ConfirmModal, Modal } from './Modal';

const blankPrinter: Omit<PrinterProfile, 'id' | 'updatedAt'> = { name: '', printerName: '', paperName: '', scaleMode: 'noscale', orientation: 'auto', centered: true, monochrome: false, defaultCopies: 1, extraSettings: '', enabled: true };
const extraSettingOptions = [
  { value: 'simplex', label: '单面打印' }, { value: 'duplex', label: '双面打印（驱动默认）' },
  { value: 'duplexlong', label: '双面长边翻转' }, { value: 'duplexshort', label: '双面短边翻转' },
  { value: 'ignore-pdf-print-settings', label: '忽略 PDF 内置打印设置' },
] as const;
const duplexSettings = new Set(['simplex', 'duplex', 'duplexlong', 'duplexshort']);

export function Admin() {
  const [tab, setTab] = useState<'printers' | 'users' | 'integrations'>('printers');
  const [printers, setPrinters] = useState<PrinterProfile[]>([]); const [users, setUsers] = useState<UserRecord[]>([]);
  const [templates, setTemplates] = useState<TemplateSummary[]>([]); const [clients, setClients] = useState<IntegrationClient[]>([]); const [routes, setRoutes] = useState<WarehousePrintRoute[]>([]);
  const [editing, setEditing] = useState<PrinterProfile | null | 'new'>(null); const [message, setMessage] = useState(''); const [error, setError] = useState(''); const [removePending, setRemovePending] = useState<PrinterProfile | null>(null);
  const [userModal, setUserModal] = useState(false);
  const load = async () => { try { const [nextPrinters, nextUsers, nextTemplates, nextClients, nextRoutes] = await Promise.all([api.printers(), api.users(), api.templates(), api.integrationClients(), api.integrationRoutes()]); setPrinters(nextPrinters); setUsers(nextUsers); setTemplates(nextTemplates); setClients(nextClients); setRoutes(nextRoutes); } catch (e) { setError((e as Error).message); } };
  useEffect(() => { load(); }, []);
  const savePrinter = async (value: Omit<PrinterProfile, 'id' | 'updatedAt'>) => { try { await api.savePrinter(value, editing === 'new' || editing === null ? undefined : editing.id); setEditing(null); setMessage('打印配置已保存'); await load(); } catch (e) { setError((e as Error).message); } };
  const removePrinter = async () => { if (!removePending) return; try { await api.deletePrinter(removePending.id); setRemovePending(null); await load(); } catch (e) { setError((e as Error).message); setRemovePending(null); } };
  const updateUser = async (u: UserRecord, role: string, status: string) => { try { await api.updateUser(u.id, role, status); setMessage('用户权限已更新'); await load(); } catch (e) { setError((e as Error).message); } };
  const createUser = async (value: { username: string; displayName: string; password: string; role: string }) => { try { await api.createUser(value); setUserModal(false); setMessage('本地用户已创建'); await load(); } catch (e) { setError((e as Error).message); } };
  return <main class="page-container">
    <div class="page-heading"><div><span class="eyebrow">SYSTEM SETTINGS</span><h1>系统设置</h1><p>维护打印配置、本地用户权限和打印 API。</p></div></div>
    <div class="settings-tabs"><button class={tab === 'printers' ? 'active' : ''} onClick={() => setTab('printers')}><Printer size={17} />打印配置</button><button class={tab === 'users' ? 'active' : ''} onClick={() => setTab('users')}><UserCog size={17} />用户权限</button><button class={tab === 'integrations' ? 'active' : ''} onClick={() => setTab('integrations')}><Link2 size={17} />外部打印</button></div>
    {message && <div class="alert success"><CheckCircle2 size={16} />{message}</div>}{error && <div class="alert error">{error}</div>}
    {tab === 'printers' ? <section class="settings-section"><div class="section-heading"><div><h2>打印配置</h2><p>名称必须与 Windows 中安装的打印机和驱动纸张名称一致。</p></div><button class="button primary" onClick={() => setEditing('new')}><Plus size={16} />新增配置</button></div>
      <div class="data-table-wrap"><table class="data-table"><thead><tr><th>配置</th><th>Windows 打印机</th><th>纸张</th><th>输出</th><th>状态</th><th></th></tr></thead><tbody>{printers.map((p) => <tr><td><strong>{p.name}</strong></td><td>{p.printerName}</td><td><code>{p.paperName}</code></td><td>{scaleLabel(p.scaleMode)} · 跟随纸张方向</td><td><span class={`status-dot ${p.enabled ? 'active' : 'disabled'}`}>{p.enabled ? '启用' : '停用'}</span></td><td class="row-actions"><button class="icon-button" onClick={() => setEditing(p)} aria-label="编辑"><Pencil size={16} /></button><button class="icon-button danger-text" onClick={() => setRemovePending(p)} aria-label="删除"><Trash2 size={16} /></button></td></tr>)}</tbody></table>{printers.length === 0 && <div class="table-empty">尚未配置打印机。PDF 仍可正常导出。</div>}</div>
    </section> : tab === 'users' ? <section class="settings-section"><div class="section-heading"><div><h2>用户权限</h2><p>管理员可创建本地账号，并管理角色和启用状态。</p></div><button class="button primary" onClick={() => setUserModal(true)}><Plus size={16} />创建本地用户</button></div>
      <div class="data-table-wrap"><table class="data-table"><thead><tr><th>用户</th><th>角色</th><th>状态</th><th>最后登录</th></tr></thead><tbody>{users.map((u) => <tr><td><strong>{u.displayName}</strong><small>{u.username}</small></td><td><select value={u.role} onChange={(e) => updateUser(u, e.currentTarget.value, u.status)}><option value="user">普通用户</option><option value="admin">管理员</option></select></td><td><select value={u.status} onChange={(e) => updateUser(u, u.role, e.currentTarget.value)}><option value="active">已启用</option><option value="disabled">已停用</option></select></td><td>{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : '尚未登录'}</td></tr>)}</tbody></table></div>
    </section> : <IntegrationSettings clients={clients} routes={routes} templates={templates} printers={printers} onReload={load} onMessage={setMessage} onError={setError} />}
    {editing && <PrinterModal value={editing === 'new' ? blankPrinter : editing} onClose={() => setEditing(null)} onSave={savePrinter} />}
    {userModal && <LocalUserModal onClose={() => setUserModal(false)} onSave={createUser} />}
    {removePending && <ConfirmModal title="删除打印配置" message={`确定删除打印配置“${removePending.name}”吗？`} danger onClose={() => setRemovePending(null)} onConfirm={() => void removePrinter()} />}
  </main>;
}

function IntegrationSettings({ clients, routes, templates, printers, onReload, onMessage, onError }: { clients: IntegrationClient[]; routes: WarehousePrintRoute[]; templates: TemplateSummary[]; printers: PrinterProfile[]; onReload: () => Promise<void>; onMessage: (text: string) => void; onError: (text: string) => void }) {
  const [clientModal, setClientModal] = useState(false); const [clientName, setClientName] = useState(''); const [newKey, setNewKey] = useState(''); const [removeRoutePending, setRemoveRoutePending] = useState<WarehousePrintRoute | null>(null); const [editingRouteId, setEditingRouteId] = useState<number | undefined>(); const [editingOriginalCode, setEditingOriginalCode] = useState(''); const [confirmCodeChange, setConfirmCodeChange] = useState(false);
  const [channelCode, setChannelCode] = useState(''); const [warehouseCode, setWarehouseCode] = useState(''); const [templateId, setTemplateId] = useState(0); const [printerProfileId, setPrinterProfileId] = useState(0); const [templateSearch, setTemplateSearch] = useState(''); const [templateOpen, setTemplateOpen] = useState(false);
  const createClient = async () => { try { const result = await api.createIntegrationClient(clientName); setClientModal(false); setClientName(''); setNewKey(result.apiKey); await onReload(); } catch (e) { onError((e as Error).message); } };
  const resetKey = async (client: IntegrationClient) => { try { const result = await api.resetIntegrationClientKey(client.id); setNewKey(result.apiKey); onMessage('API Key 已重置，旧 Key 已失效'); } catch (e) { onError((e as Error).message); } };
  const doSaveRoute = async () => { try { await api.saveIntegrationRoute(editingRouteId, channelCode, warehouseCode, templateId, printerProfileId); setChannelCode(''); setWarehouseCode(''); setTemplateId(0); setPrinterProfileId(0); setTemplateSearch(''); setTemplateOpen(false); setEditingRouteId(undefined); setEditingOriginalCode(''); setConfirmCodeChange(false); onMessage('打印通道已保存'); await onReload(); } catch (e) { onError((e as Error).message); } };
  const saveRoute = () => { if (editingRouteId !== undefined && channelCode.trim() !== editingOriginalCode.trim()) { setConfirmCodeChange(true); return; } void doSaveRoute(); };
  const disableClient = async (client: IntegrationClient) => { try { await api.setIntegrationClientEnabled(client.id, false); await onReload(); } catch (e) { onError((e as Error).message); } };
  const removeRoute = async () => { if (!removeRoutePending) return; try { await api.deleteIntegrationRoute(removeRoutePending.id); setRemoveRoutePending(null); await onReload(); } catch (e) { onError((e as Error).message); setRemoveRoutePending(null); } };
  const editRoute = (route: WarehousePrintRoute) => { setEditingRouteId(route.id); setEditingOriginalCode(route.channelCode || ''); setChannelCode(route.channelCode || ''); setWarehouseCode(route.warehouseCode || ''); setTemplateId(route.templateId); setTemplateSearch(templateName(route.templateId)); setPrinterProfileId(route.printerProfileId); setTemplateOpen(false); };
  const cancelEditRoute = () => { setEditingRouteId(undefined); setEditingOriginalCode(''); setChannelCode(''); setWarehouseCode(''); setTemplateId(0); setPrinterProfileId(0); setTemplateSearch(''); setTemplateOpen(false); };
  const templateName = (id: number) => templates.find((item) => item.id === id)?.name || '模板 #' + id;
  const printerName = (id: number) => printers.find((item) => item.id === id)?.name || '配置 #' + id;
  const filteredTemplates = templates.filter((item) => !templateSearch.trim() || item.name.toLocaleLowerCase().includes(templateSearch.trim().toLocaleLowerCase()));
  return <section class="settings-section">
    <div class="section-heading"><div><h2>外部打印</h2><p>供 ERP、PDA、插件等外部系统调用动态标签打印接口。</p></div></div>
    <section class="integration-card"><div class="section-heading"><div><h3>API Key 配置</h3><p>API Key 只用于验证调用方身份，与打印通道分开管理。</p></div><button class="button primary" onClick={() => setClientModal(true)}><Plus size={16} />创建调用方</button></div>
      {newKey && <div class="alert success"><strong>请立即保存新 API Key：</strong><code>{newKey}</code><span>关闭后不会再次显示。</span><button class="button secondary" onClick={() => setNewKey('')}>我已保存</button></div>}
      <div class="data-table-wrap"><table class="data-table"><thead><tr><th>调用方</th><th>状态</th><th>创建时间</th><th>操作</th></tr></thead><tbody>{clients.map((item) => <tr><td><strong>{item.name}</strong></td><td><span class={'status-dot ' + (item.enabled ? 'active' : 'disabled')}>{item.enabled ? '启用' : '停用'}</span></td><td>{new Date(item.createdAt).toLocaleString()}</td><td class="row-actions">{item.enabled && <button class="button text-button" onClick={() => void resetKey(item)}>重置 Key</button>}{item.enabled && <button class="button text-button danger-text" onClick={() => void disableClient(item)}>停用</button>}</td></tr>)}</tbody></table>{clients.length === 0 && <div class="table-empty">尚未创建外部调用方。</div>}</div>
    </section>
    <section class="integration-card"><div class="section-heading"><div><h3>打印通道</h3><p>通道编码直接决定模板和打印配置，ERP 或 PDA 只需传入一个编码。</p></div></div>
      <div class={`integration-route-form ${editingRouteId !== undefined ? 'editing' : ''}`}><label>通道编码<input value={channelCode} onInput={(e) => setChannelCode(e.currentTarget.value)} placeholder="例如 WH_A_SHIPPING" /></label><label class="template-picker-label">模板<div class="template-picker"><input value={templateSearch || (templateId ? templateName(templateId) : '')} onFocus={() => setTemplateOpen(true)} onInput={(e) => { setTemplateSearch(e.currentTarget.value); setTemplateId(0); setTemplateOpen(true); }} onBlur={() => window.setTimeout(() => setTemplateOpen(false), 150)} placeholder="搜索模板名称" />{templateOpen && <div class="template-picker-options">{filteredTemplates.length ? filteredTemplates.map((item) => <button type="button" key={item.id} onMouseDown={(e) => e.preventDefault()} onClick={() => { setTemplateId(item.id); setTemplateSearch(item.name); setTemplateOpen(false); }}>{item.name}</button>) : <span>没有匹配的模板</span>}</div>}</div></label><label>打印配置<select value={printerProfileId} onChange={(e) => setPrinterProfileId(+e.currentTarget.value)}><option value="0">请选择打印配置</option>{printers.filter((item) => item.enabled).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>备注（可选）<input value={warehouseCode} onInput={(e) => setWarehouseCode(e.currentTarget.value)} placeholder="例如仓库或设备说明" /></label><div class="integration-form-actions"><button class="button secondary integration-save-button" disabled={!channelCode.trim() || !templateId || !printerProfileId} onClick={() => saveRoute()}><Save size={16} />{editingRouteId !== undefined ? '保存修改' : '保存通道'}</button>{editingRouteId !== undefined && <button type="button" class="button secondary integration-cancel-button" onClick={cancelEditRoute}>取消编辑</button>}</div></div>
      <div class="data-table-wrap"><table class="data-table"><thead><tr><th>通道编码</th><th>备注</th><th>模板</th><th>打印配置</th><th></th></tr></thead><tbody>{routes.map((item) => <tr><td><code>{item.channelCode}</code></td><td>{item.warehouseCode || '—'}</td><td>{templateName(item.templateId)}</td><td>{printerName(item.printerProfileId)}</td><td class="row-actions"><button class="icon-button" onClick={() => editRoute(item)} aria-label="编辑"><Pencil size={16} /></button><button class="icon-button danger-text" onClick={() => setRemoveRoutePending(item)} aria-label="删除"><Trash2 size={16} /></button></td></tr>)}</tbody></table>{routes.length === 0 && <div class="table-empty">尚未配置打印通道。</div>}</div>
    </section>
    <section class="integration-card integration-api-doc"><div class="section-heading"><div><h3>调用说明</h3><p>外部系统只需提交 API Key、打印通道编码和业务数据；模板中的日期字段由服务器自动生成。</p></div></div><div class="integration-api-grid"><div><h4>请求示例</h4><pre>{`POST /api/integrations/print
X-WebLabel-Api-Key: wl_你的API_KEY
Content-Type: application/json

{
  "printChannelCode": "OZON仓库内部箱标",
  "copies": 1,
  "data": {
    "商品名称": "测试商品",
    "商品条码": "6901234567890"
  }
}`}</pre></div><div><h4>字段说明</h4><ul><li><code>printChannelCode</code>：已配置的打印通道编码</li><li><code>copies</code>：打印份数，可省略，默认 1</li><li><code>data</code>：替换模板动态字段的数据</li><li><code>{'{{yyyy-MM-dd}}'}</code> 等日期字段不需要在 API 中提交</li></ul><p class="field-help">请求成功返回 HTTP 202，并加入 Windows 打印队列。API Key 请放在请求头中，不要写入 JSON。</p></div></div></section>
    {clientModal && <Modal title="创建外部调用方" onClose={() => setClientModal(false)}><div class="modal-body"><label>调用方名称<input value={clientName} onInput={(e) => setClientName(e.currentTarget.value)} placeholder="例如 ERP 或 PDA" autoFocus /></label><p class="field-help">创建后会生成一次性显示的 API Key，也可以在列表中重置。</p></div><footer class="modal-actions"><button class="button secondary" onClick={() => setClientModal(false)}>取消</button><button class="button primary" disabled={!clientName.trim()} onClick={() => void createClient()}><KeyRound size={16} />生成 API Key</button></footer></Modal>}
    {removeRoutePending && <ConfirmModal title="删除打印通道" message={`确定删除打印通道“${removeRoutePending.channelCode}”吗？删除后外部系统将无法继续使用该通道。`} danger onClose={() => setRemoveRoutePending(null)} onConfirm={() => void removeRoute()} />}
    {confirmCodeChange && <ConfirmModal title="确认修改通道编码" message={`通道编码将从“${editingOriginalCode}”改为“${channelCode.trim()}”。修改后，原编码将立即失效，调用方必须使用新编码。确定继续吗？`} danger onClose={() => setConfirmCodeChange(false)} onConfirm={() => void doSaveRoute()} />}
  </section>;
}

function LocalUserModal({ onClose, onSave }: { onClose: () => void; onSave: (value: { username: string; displayName: string; password: string; role: string }) => void }) {
  const [form, setForm] = useState({ username: '', displayName: '', password: '', role: 'user' });
  const field = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  return <Modal title="创建本地用户" onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); onSave(form); }}><div class="modal-body"><p>初始密码至少 10 个字符，用户首次登录后需要修改密码。</p><label>用户名<input value={form.username} onInput={(e) => field('username', e.currentTarget.value)} required maxLength={80} /></label><label>显示名称<input value={form.displayName} onInput={(e) => field('displayName', e.currentTarget.value)} required maxLength={120} /></label><label>初始密码<input type="password" value={form.password} onInput={(e) => field('password', e.currentTarget.value)} required minLength={10} /></label><label>角色<select value={form.role} onChange={(e) => field('role', e.currentTarget.value)}><option value="user">普通用户</option><option value="admin">管理员</option></select></label></div><footer class="modal-actions"><button type="button" class="button secondary" onClick={onClose}>取消</button><button class="button primary"><Save size={16} />创建用户</button></footer></form></Modal>;
}

function PrinterModal({ value, onClose, onSave }: { value: Omit<PrinterProfile, 'id' | 'updatedAt'> & { id?: number }; onClose: () => void; onSave: (value: Omit<PrinterProfile, 'id' | 'updatedAt'>) => void }) {
  const { id: _, ...initial } = value;
  const [form, setForm] = useState<Omit<PrinterProfile, 'id' | 'updatedAt'>>(initial);
  const [installed, setInstalled] = useState<InstalledPrinter[]>([]); const [scanning, setScanning] = useState(false); const [scanError, setScanError] = useState('');
  const field = <K extends keyof typeof form>(key: K, val: (typeof form)[K]) => setForm({ ...form, [key]: val });
  const scan = async () => { setScanning(true); setScanError(''); try { setInstalled(await api.installedPrinters()); } catch (e) { setScanError((e as Error).message); } finally { setScanning(false); } };
  useEffect(() => { scan(); }, []);
  const selectedPrinter = installed.find((printer) => printer.name.toLocaleLowerCase() === form.printerName.trim().toLocaleLowerCase());
  const choosePrinter = (printerName: string) => setForm((current) => ({ ...current, printerName, paperName: current.printerName === printerName ? current.paperName : '' }));
  const selectedExtras = new Set(form.extraSettings.split(',').map((item) => item.trim()).filter(Boolean));
  const toggleExtra = (value: string, checked: boolean) => setForm((current) => {
    const next = new Set(current.extraSettings.split(',').map((item) => item.trim()).filter(Boolean));
    if (checked) { if (duplexSettings.has(value)) duplexSettings.forEach((item) => next.delete(item)); next.add(value); } else next.delete(value);
    return { ...current, extraSettings: [...next].join(',') };
  });
  const printerUnavailable = !!form.printerName && !selectedPrinter;
  const paperUnavailable = !!form.paperName && !!selectedPrinter && !selectedPrinter.paperNames.includes(form.paperName);
  return <Modal title={_ ? '编辑打印配置' : '新增打印配置'} onClose={onClose} width={680}><form onSubmit={(e) => { e.preventDefault(); onSave({ ...form, orientation: 'auto', defaultCopies: 1 }); }}><div class="modal-body form-grid">
    <label class="span-2">配置名称<input value={form.name} onInput={(e) => field('name', e.currentTarget.value)} required /></label>
    <label><span class="field-label-action">Windows 打印机<button type="button" disabled={scanning} onClick={scan} title="重新扫描本机打印机"><RefreshCw size={14} class={scanning ? 'spin' : ''} />{scanning ? '扫描中…' : '重新扫描'}</button></span><select value={form.printerName} disabled={scanning || !installed.length} onChange={(e) => choosePrinter(e.currentTarget.value)} required><option value="" disabled>请选择打印机</option>{printerUnavailable && <option value={form.printerName}>{form.printerName}（当前未扫描到）</option>}{installed.map((printer) => <option key={printer.name} value={printer.name}>{printer.name}</option>)}</select>{scanError && <small class="field-error">扫描失败：{scanError}</small>}</label>
    <label>Windows 纸张名称<select value={form.paperName} disabled={!selectedPrinter} onChange={(e) => field('paperName', e.currentTarget.value)} required><option value="" disabled>请选择纸张</option>{paperUnavailable && <option value={form.paperName}>{form.paperName}（当前不可用）</option>}{selectedPrinter?.paperNames.map((paper) => <option key={paper} value={paper}>{paper}</option>)}</select><small class="field-help">{selectedPrinter ? `该驱动报告 ${selectedPrinter.paperNames.length} 种纸张` : '请先选择打印机'}</small></label>
    <label>缩放<select value={form.scaleMode} onChange={(e) => field('scaleMode', e.currentTarget.value as typeof form.scaleMode)}><option value="noscale">实际尺寸</option><option value="fit">适合纸张</option><option value="shrink">仅缩小</option></select></label>
    <div class="print-auto-rotation"><strong>标签方向</strong><span>跟随纸张尺寸（不自动旋转）</span></div>
    <fieldset class="span-2 extra-settings"><legend>附加参数（可选）</legend><p>单面与双面模式只能选择一种；默认全部不选，交由打印机驱动处理。</p><div>{extraSettingOptions.map((option) => <label key={option.value}><input type="checkbox" checked={selectedExtras.has(option.value)} onChange={(e) => toggleExtra(option.value, e.currentTarget.checked)} />{option.label}<code>{option.value}</code></label>)}</div></fieldset>
    <div class="span-2 check-row"><label><input type="checkbox" checked={form.centered} onChange={(e) => field('centered', e.currentTarget.checked)} />居中</label><label><input type="checkbox" checked={form.monochrome} onChange={(e) => field('monochrome', e.currentTarget.checked)} />黑白打印</label><label><input type="checkbox" checked={form.enabled} onChange={(e) => field('enabled', e.currentTarget.checked)} />启用配置</label></div>
  </div><footer class="modal-actions"><button type="button" class="button secondary" onClick={onClose}>取消</button><button class="button primary"><Save size={16} />保存</button></footer></form></Modal>;
}

function scaleLabel(value: PrinterProfile['scaleMode']) { return ({ noscale: '实际尺寸', fit: '适合纸张', shrink: '仅缩小' } as const)[value]; }
