import type { ComponentChildren } from 'preact';
import { X } from 'lucide-preact';
import { useState } from 'preact/hooks';

export function Modal({ title, children, onClose, width = 480 }: { title: string; children: ComponentChildren; onClose: () => void; width?: number }) {
  return <div class="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()} role="presentation">
    <section class="modal" style={{ maxWidth: width }} role="dialog" aria-modal="true" aria-label={title}>
      <header class="modal-header"><h2>{title}</h2><button class="icon-button" onClick={onClose} aria-label="关闭"><X size={18} /></button></header>
      {children}
    </section>
  </div>;
}

export function ConfirmModal({ title, message, confirmLabel = '确认', danger = false, onClose, onConfirm }: { title: string; message: string; confirmLabel?: string; danger?: boolean; onClose: () => void; onConfirm: () => void }) {
  return <Modal title={title} onClose={onClose}><div class="modal-body"><p>{message}</p></div><footer class="modal-actions"><button class="button secondary" onClick={onClose}>取消</button><button class={`button ${danger ? 'danger-button' : 'primary'}`} onClick={onConfirm}>{confirmLabel}</button></footer></Modal>;
}

export function PromptModal({ title, message, initialValue = '', placeholder, onClose, onConfirm }: { title: string; message: string; initialValue?: string; placeholder?: string; onClose: () => void; onConfirm: (value: string) => void }) {
  const [value, setValue] = useState(initialValue);
  return <Modal title={title} onClose={onClose}><form onSubmit={(event) => { event.preventDefault(); onConfirm(value); }}><div class="modal-body"><p>{message}</p><input value={value} placeholder={placeholder} onInput={(event) => setValue(event.currentTarget.value)} autoFocus /></div><footer class="modal-actions"><button type="button" class="button secondary" onClick={onClose}>取消</button><button class="button primary" disabled={!value.trim()}>确定</button></footer></form></Modal>;
}
