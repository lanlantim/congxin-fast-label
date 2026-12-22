import type { InstalledPrinter, LabelDocument, PrinterProfile, SessionUser, TemplateGroup, TemplateRecord, TemplateSummary, UserRecord, PrintJob, WindowsPrintJob, IntegrationClient, WarehousePrintRoute } from './types';

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const response = await fetch(url, { credentials: 'same-origin', ...options, headers });
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `请求失败 (${response.status})`);
  return body as T;
}

export type SetupStatus = { required: boolean; local: boolean };

export const api = {
  me: () => request<SessionUser>('/api/auth/me'),
  setupStatus: () => request<SetupStatus>('/api/auth/setup'),
  setupAdministrator: (password: string) => request<SessionUser>('/api/auth/setup', { method: 'POST', body: JSON.stringify({ password }) }),
  login: (username: string, password: string) => request<SessionUser>('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  logout: () => request<void>('/api/auth/logout', { method: 'POST' }),
  changePassword: (currentPassword: string, newPassword: string) => request<SessionUser>('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) }),
  templates: () => request<TemplateSummary[]>('/api/templates'),
  templateGroups: () => request<TemplateGroup[]>('/api/template-groups'),
  createTemplateGroup: (name: string, parentId?: number) => request<{ id: number }>('/api/template-groups', { method: 'POST', body: JSON.stringify({ name, parentId }) }),
  deleteTemplateGroup: (id: number) => request<void>(`/api/template-groups/${id}`, { method: 'DELETE' }),
  template: (id: number) => request<TemplateRecord>(`/api/templates/${id}`),
  createTemplate: (payload: ReturnType<typeof templatePayload>) => request<TemplateRecord>('/api/templates', { method: 'POST', body: JSON.stringify(payload) }),
  updateTemplate: (id: number, payload: ReturnType<typeof templatePayload>) => request<TemplateRecord>(`/api/templates/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  copyTemplate: (id: number, name?: string, visibility?: string) => request<TemplateRecord>(`/api/templates/${id}/copy`, { method: 'POST', body: JSON.stringify({ name, visibility }) }),
  deleteTemplate: (id: number) => request<void>(`/api/templates/${id}`, { method: 'DELETE' }),
  lockTemplate: (id: number, locked: boolean) => request<void>(`/api/templates/${id}/lock?locked=${locked}`, { method: 'PATCH' }),
  moveTemplateGroup: (id: number, groupId?: number) => request<void>(`/api/templates/${id}/group`, { method: 'PATCH', body: JSON.stringify({ groupId: groupId ?? null }) }),
  printers: () => request<PrinterProfile[]>('/api/printers'),
  installedPrinters: () => request<InstalledPrinter[]>('/api/system/printers'),
  windowsPrintQueue: () => request<WindowsPrintJob[]>('/api/system/print-queue'),
  cancelWindowsPrintJob: (printerName: string, jobId: number) => request<void>(`/api/system/print-queue/${encodeURIComponent(printerName)}/${jobId}`, { method: 'DELETE' }),
  savePrinter: (value: Omit<PrinterProfile, 'id' | 'updatedAt'>, id?: number) => request<{ id: number }>(id ? `/api/printers/${id}` : '/api/printers', { method: id ? 'PUT' : 'POST', body: JSON.stringify(value) }),
  deletePrinter: (id: number) => request<void>(`/api/printers/${id}`, { method: 'DELETE' }),
  users: () => request<UserRecord[]>('/api/users'),
  createUser: (value: { username: string; displayName: string; password: string; role: string }) => request<UserRecord>('/api/users', { method: 'POST', body: JSON.stringify(value) }),
  updateUser: (id: number, role: string, status: string) => request<void>(`/api/users/${id}`, { method: 'PATCH', body: JSON.stringify({ role, status }) }),
  integrationClients: () => request<IntegrationClient[]>('/api/integrations/clients'),
  createIntegrationClient: (name: string) => request<{ client: IntegrationClient; apiKey: string }>('/api/integrations/clients', { method: 'POST', body: JSON.stringify({ name }) }),
  setIntegrationClientEnabled: (id: number, enabled: boolean) => request<void>(`/api/integrations/clients/${id}?enabled=${enabled}`, { method: 'PATCH' }),
  resetIntegrationClientKey: (id: number) => request<{ client: IntegrationClient; apiKey: string }>(`/api/integrations/clients/${id}/reset-key`, { method: 'POST' }),
  integrationRoutes: () => request<WarehousePrintRoute[]>('/api/integrations/routes'),
  saveIntegrationRoute: (id: number | undefined, channelCode: string, warehouseCode: string, templateId: number, printerProfileId: number) => request<{ id: number }>('/api/integrations/routes', { method: 'POST', body: JSON.stringify({ id: id ?? null, channelCode, warehouseCode: warehouseCode || null, templateId, printerProfileId }) }),
  deleteIntegrationRoute: (id: number) => request<void>(`/api/integrations/routes/${id}`, { method: 'DELETE' }),
  printJobs: () => request<PrintJob[]>('/api/print-jobs'),
  fonts: () => request<string[]>('/api/fonts'),
  savePdfPreview: (pdf: Blob, name: string) => {
    const form = new FormData(); form.append('pdf', pdf, `${name || 'label'}.pdf`); form.append('name', name || 'label');
    return request<{ url: string }>('/api/pdf-previews', { method: 'POST', body: form });
  },
  savePdfPage: (pdf: Blob) => {
    const form = new FormData(); form.append('pdf', pdf, 'page.pdf');
    return request<{ id: string }>('/api/pdf-assets', { method: 'POST', body: form });
  },
  pdfAsset: async (id: string) => {
    const response = await fetch(`/api/pdf-assets/${encodeURIComponent(id)}`, { credentials: 'same-origin' });
    if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.error || `PDF 素材读取失败 (${response.status})`); }
    return response.arrayBuffer();
  },
  fontFile: async (family: string, bold: boolean, italic: boolean) => {
    const response = await fetch(`/api/fonts/file?family=${encodeURIComponent(family)}&bold=${bold}&italic=${italic}`, { credentials: 'same-origin' });
    if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.error || `字体文件读取失败 (${response.status})`); }
    return response.arrayBuffer();
  },
  print: (pdf: Blob, printerProfileId: number, copies: number, templateId?: number, overrides?: Pick<PrinterProfile, 'scaleMode' | 'orientation' | 'centered' | 'monochrome' | 'extraSettings'>) => {
    const form = new FormData(); form.append('pdf', pdf, 'label.pdf'); form.append('printerProfileId', String(printerProfileId)); form.append('copies', String(copies));
    if (templateId) form.append('templateId', String(templateId));
    if (overrides) { form.append('scaleMode', overrides.scaleMode); form.append('orientation', overrides.orientation); form.append('centered', String(overrides.centered)); form.append('monochrome', String(overrides.monochrome)); form.append('extraSettings', overrides.extraSettings); }
    return request<{ id: number; status: string }>('/api/print', { method: 'POST', body: form });
  },
};

export function templatePayload(name: string, widthMm: number, heightMm: number, visibility: string, version: number, content: LabelDocument, previewDataUrl?: string, defaultPrinterProfileId?: number) {
  return { name, widthMm, heightMm, visibility, version, content, previewDataUrl, defaultPrinterProfileId };
}
