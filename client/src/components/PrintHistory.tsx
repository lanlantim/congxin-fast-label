import { useEffect, useState } from 'preact/hooks';
import { Clock3, RefreshCw } from 'lucide-preact';
import { api } from '../api';
import type { PrintJob } from '../types';

export function PrintHistory() {
  const [jobs, setJobs] = useState<PrintJob[]>([]); const [error, setError] = useState('');
  const load = () => api.printJobs().then(setJobs).catch((e) => setError(e.message));
  useEffect(() => { load(); const timer = window.setInterval(load, 5000); return () => clearInterval(timer); }, []);
  return <main class="page-container"><div class="page-heading"><div><span class="eyebrow">PRINT QUEUE</span><h1>打印记录</h1><p>“已提交”表示任务已交给 Windows 打印系统，不代表纸张已经输出。</p></div><button class="button secondary" onClick={load}><RefreshCw size={16} />刷新</button></div>{error && <div class="alert error">{error}</div>}<div class="data-table-wrap"><table class="data-table"><thead><tr><th>任务</th><th>模板</th><th>打印机</th><th>用户</th><th>份数</th><th>状态</th><th>提交时间</th></tr></thead><tbody>{jobs.map((j) => <tr><td>#{j.id}</td><td>{j.templateName || '临时文档'}</td><td>{j.printerName}</td><td>{j.userName}</td><td>{j.copies}</td><td><span class={`job-status ${j.status}`}>{statusText(j.status)}</span>{j.error && <small class="error-text">{j.error}</small>}</td><td>{new Date(j.createdAt).toLocaleString()}</td></tr>)}</tbody></table>{jobs.length === 0 && <div class="table-empty"><Clock3 size={23} />暂无打印任务</div>}</div></main>;
}

function statusText(value: string) { return ({ queued: '排队中', printing: '正在提交', submitted: '已提交', failed: '失败' } as Record<string,string>)[value] || value; }
