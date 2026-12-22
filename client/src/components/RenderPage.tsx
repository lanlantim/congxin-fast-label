import { useEffect, useState } from 'preact/hooks';
import { makePdfFromDocument } from './Editor';
import type { LabelDocument, TemplateRecord } from '../types';

export function RenderPage({ token }: { token: string }) {
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`/api/render-sessions/${encodeURIComponent(token)}`, { credentials: 'same-origin' });
        if (!response.ok) throw new Error('渲染会话已过期');
        const payload = await response.json() as { template: TemplateRecord };
        const blob = await makePdfFromDocument(payload.template, JSON.parse(payload.template.contentJson) as LabelDocument);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const base64 = btoa(String.fromCharCode(...bytes));
        if (!cancelled) (window as any).__webLabelPdf = base64;
      } catch (cause) { if (!cancelled) { setError((cause as Error).message); (window as any).__webLabelPdfError = (cause as Error).message; } }
    })();
    return () => { cancelled = true; };
  }, [token]);
  return <main style={{ padding: '24px', fontFamily: 'sans-serif' }}>{error ? `PDF 生成失败：${error}` : '正在生成 PDF…'}</main>;
}
