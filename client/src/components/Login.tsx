import { useEffect, useState } from 'preact/hooks';
import { Tag, ArrowRight, Printer } from 'lucide-preact';
import { api, type SetupStatus } from '../api';
import type { SessionUser } from '../types';
import { APP_VERSION } from '../version';

export function Login({ onLogin }: { onLogin: (user: SessionUser) => void }) {
  const [username, setUsername] = useState(() => {
    try { return localStorage.getItem('congxin-fast-label.lastUsername') || ''; } catch { return ''; }
  });
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [setup, setSetup] = useState<SetupStatus>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void api.setupStatus().then(setSetup).catch((err: Error) => setError(err.message)); }, []);
  const submit = async (e: Event) => {
    e.preventDefault();
    if (setup?.required && password !== confirmation) { setError('两次输入的密码不一致'); return; }
    setBusy(true); setError('');
    try {
      const user = setup?.required ? await api.setupAdministrator(password) : await api.login(username, password);
      try { localStorage.setItem('congxin-fast-label.lastUsername', user.username); } catch { /* storage may be disabled */ }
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
        {!setup ? <h2>{error ? '无法连接工作台' : '正在检查工作台…'}</h2> : setup.required ? <>
          <div><span class="eyebrow">首次运行</span><h2>设置管理员密码</h2><p>管理员账号为 admin。</p></div>
          {setup.local ? <>
            <label>密码（至少 6 个字符）<input type="password" value={password} onInput={(e) => setPassword(e.currentTarget.value)} autoComplete="new-password" required minLength={6} autoFocus /></label>
            <label>确认密码<input type="password" value={confirmation} onInput={(e) => setConfirmation(e.currentTarget.value)} autoComplete="new-password" required /></label>
            <button class="button primary wide" disabled={busy}>{busy ? '正在保存…' : '设置密码并进入'}</button>
          </> : <p>请在运行程序的电脑上打开 <code>http://localhost:57081</code> 完成初始化，然后刷新本页登录。</p>}
        </> : <>
          <div><span class="eyebrow">欢迎回来</span><h2>登录工作台</h2><p>使用本地账号登录。</p></div>
          <label>用户名<input value={username} onInput={(e) => setUsername(e.currentTarget.value)} autoComplete="username" required autoFocus /></label>
          <label>密码<input type="password" value={password} onInput={(e) => setPassword(e.currentTarget.value)} autoComplete="current-password" required /></label>
          <button class="button primary wide" disabled={busy}>{busy ? '正在验证…' : '登录'}</button>
        </>}
        {error && <div class="alert error">{error}</div>}
        <small class="login-version">版本 {APP_VERSION}</small>
      </form>
    </section>
  </main>;
}
