import { useState } from 'preact/hooks';
import { Tag, ArrowRight, Printer } from 'lucide-preact';
import { api } from '../api';
import type { SessionUser } from '../types';
import { APP_VERSION } from '../version';

export function Login({ onLogin }: { onLogin: (user: SessionUser) => void }) {
  const [username, setUsername] = useState(() => {
    try { return localStorage.getItem('congxin-fast-label.lastUsername') || ''; } catch { return ''; }
  });
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: Event) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const user = await api.login(username, password);
      try { localStorage.setItem('weblabel.lastUsername', username); } catch { /* storage may be disabled */ }
      onLogin(user);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return <main class="login-page">
    <section class="login-brand">
      <div class="brand-mark"><Tag size={25} /></div>
      <div><span class="eyebrow">LABEL / PRINT STATION</span><h1>Congxin Fast Label 标签工作台</h1><p>标签模板集中管理和打印输出解决方案</p></div>
      <div class="login-flow"><span>浏览器编辑</span><ArrowRight size={16} /><span>生成 PDF</span><ArrowRight size={16} /><span><Printer size={16} /> 集中打印</span></div>
    </section>
    <section class="login-panel">
      <form class="login-card" onSubmit={submit}>
        <div><span class="eyebrow">欢迎回来</span><h2>登录工作台</h2><p>使用本地账号登录。</p></div>
        <label>用户名<input value={username} onInput={(e) => setUsername(e.currentTarget.value)} autoComplete="username" autoFocus /></label>
        <label>密码<input type="password" value={password} onInput={(e) => setPassword(e.currentTarget.value)} autoComplete="current-password" /></label>
        {error && <div class="alert error">{error}</div>}
        <button class="button primary wide" disabled={busy}>{busy ? '正在验证…' : '登录'}</button>
        <small class="login-version">版本 {APP_VERSION}</small>
      </form>
    </section>
  </main>;
}
