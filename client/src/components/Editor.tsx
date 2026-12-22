import { memo } from 'preact/compat';
import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import Konva from 'konva';
import JsBarcode from 'jsbarcode';
import fontkit from '@pdf-lib/fontkit';
import { degrees, PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { AlignCenter, AlignHorizontalJustifyCenter, AlignLeft, AlignRight, AlignVerticalJustifyCenter, ArrowLeft, ArrowLeftRight, ArrowRight, Barcode, Box, Circle, Copy, Eye, FileInput, Image as ImageIcon, Layers3, Lock, Minus, Printer, Redo2, Save, Type, Undo2, Unlock, ZoomIn, ZoomOut } from 'lucide-preact';
import { api, templatePayload } from '../api';
import type { InstalledPaper, InstalledPrinter, LabelDocument, LabelObject, LabelObjectType, PrinterProfile, TemplateRecord } from '../types';
import { ConfirmModal, Modal } from './Modal';

const PX_PER_MM = 96 / 25.4;
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const objectId = () => {
  const webCrypto = globalThis.crypto;
  if (webCrypto?.randomUUID) return `obj-${webCrypto.randomUUID()}`;
  if (webCrypto?.getRandomValues) {
    const values = new Uint32Array(3);
    webCrypto.getRandomValues(values);
    return `obj-${Array.from(values, (value) => value.toString(36)).join('-')}`;
  }
  return `obj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
};

export function Editor({ initial, batchTemplates, readOnly = false, printOnly = false, onBack, onSaved }: { initial: TemplateRecord; batchTemplates?: TemplateRecord[]; readOnly?: boolean; printOnly?: boolean; onBack: () => void; onSaved: (record: TemplateRecord) => void }) {
  const [record, setRecord] = useState(initial);
  const [name, setName] = useState(initial.name);
  const [visibility, setVisibility] = useState<'shared' | 'private'>(initial.visibility);
  const [defaultPrinterProfileId, setDefaultPrinterProfileId] = useState(initial.defaultPrinterProfileId || 0);
  const [doc, setDoc] = useState<LabelDocument>(() => parseDocument(initial.contentJson));
  const [selected, setSelected] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [history, setHistory] = useState<LabelDocument[]>([]);
  const [future, setFuture] = useState<LabelDocument[]>([]);
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [printing, setPrinting] = useState(printOnly);
  const [contextMenu, setContextMenu] = useState<{ objectId: string; x: number; y: number } | null>(null);
  const [editingText, setEditingText] = useState<{ id: string; value: string } | null>(null);
  const [confirmBack, setConfirmBack] = useState(false);
  const [draggedObject, setDraggedObject] = useState<string | null>(null);
  const [fonts, setFonts] = useState<string[]>(['Microsoft YaHei', 'SimSun', 'SimHei', 'Arial', 'Segoe UI']);
  const [printerProfiles, setPrinterProfiles] = useState<PrinterProfile[]>([]);
  const [pdfImport, setPdfImport] = useState<{ pdf: any; count: number; page: number; sourceBytes: Uint8Array } | null>(null);
  const [pdfPreview, setPdfPreview] = useState<{ dataUrl: string; widthMm: number; heightMm: number } | null>(null);
  const [pdfPreviewLoading, setPdfPreviewLoading] = useState(false);
  const stageHost = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<HTMLElement>(null);
  const stageRef = useRef<Konva.Stage | null>(null);
  const transformerRef = useRef<Konva.Transformer | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const selectedObject = doc.objects.find((x) => x.id === selected) || null;
  const ppm = PX_PER_MM * zoom;

  const commit = (next: LabelDocument) => { setHistory((h) => [...h.slice(-39), clone(doc)]); setFuture([]); setDoc(next); setDirty(true); };
  const updateObject = (id: string, values: Partial<LabelObject>, remember = true) => {
    if (readOnly) return;
    const next = { ...doc, objects: doc.objects.map((x) => x.id === id ? { ...x, ...values } : x) };
    remember ? commit(next) : (setDoc(next), setDirty(true));
  };

  useEffect(() => { api.fonts().then((items) => items.length && setFonts(items)).catch(() => {}); }, []);
  useEffect(() => { api.printers().then((items) => setPrinterProfiles(items.filter((item) => item.enabled))).catch(() => {}); }, []);
  useEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    const zoomWithWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      if (!workspace.contains(event.target as Node) || event.deltaY === 0) return;
      const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
      setZoom((current) => Math.max(.25, Math.min(4, +(current * factor).toFixed(2))));
    };
    window.addEventListener('wheel', zoomWithWheel, { passive: false, capture: true });
    return () => window.removeEventListener('wheel', zoomWithWheel, { capture: true });
  }, []);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const workspace = workspaceRef.current;
      if (!workspace) return;
      const style = getComputedStyle(workspace);
      const availableWidth = workspace.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 26;
      const availableHeight = workspace.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - 26;
      const fitted = Math.min(availableWidth / (record.widthMm * PX_PER_MM), availableHeight / (record.heightMm * PX_PER_MM), 4);
      setZoom(Math.max(.25, Math.floor(fitted * 100) / 100));
    });
    return () => cancelAnimationFrame(frame);
  }, [record.id, record.widthMm, record.heightMm]);
  const undo = () => { const previous = history.at(-1); if (!previous) return; setFuture((f) => [clone(doc), ...f]); setDoc(previous); setHistory((h) => h.slice(0, -1)); setDirty(true); };
  const redo = () => { const next = future[0]; if (!next) return; setHistory((h) => [...h, clone(doc)]); setDoc(next); setFuture((f) => f.slice(1)); setDirty(true); };

  useEffect(() => {
    if (!stageHost.current) return;
    stageHost.current.innerHTML = '';
    const stage = new Konva.Stage({ container: stageHost.current, width: record.widthMm * ppm, height: record.heightMm * ppm });
    stageRef.current = stage;
    const layer = new Konva.Layer(); stage.add(layer);
    layer.add(new Konva.Rect({ x: 0, y: 0, width: stage.width(), height: stage.height(), fill: '#fff', listening: false, name: 'paper-background' }));
    for (const item of doc.objects) addKonvaNode(layer, item, ppm, setSelected, (id, values) => updateObject(id, values), readOnly ? () => {} : (objectId, x, y) => setContextMenu({ objectId, x, y }), readOnly ? undefined : (id) => { setSelected(id); setEditingText({ id, value: doc.objects.find((object) => object.id === id)?.text || '' }); }, readOnly);
    const transformer = new Konva.Transformer({ rotateEnabled: true, keepRatio: selectedObject?.keepAspectRatio ?? false, borderStroke: '#0d6efd', anchorStroke: '#0d6efd', anchorFill: '#fff', anchorSize: 8, padding: 2, enabledAnchors: ['top-left','top-center','top-right','middle-left','middle-right','bottom-left','bottom-center','bottom-right'] });
    transformerRef.current = transformer; layer.add(transformer);
    const selectedNode = selected ? layer.findOne(`#${selected}`) : null;
    if (selectedNode && !doc.objects.find((x) => x.id === selected)?.locked) transformer.nodes([selectedNode]);
    stage.on('pointerdown', (e) => { if (e.target === stage || e.target.name() === 'paper-background') { finishTextEditing(); setSelected(null); } });
    layer.draw();
    return () => { stage.destroy(); stageRef.current = null; };
  }, [doc, selected, zoom, record.widthMm, record.heightMm, readOnly]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = ['INPUT','TEXTAREA','SELECT'].includes((e.target as HTMLElement)?.tagName);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && selected) { e.preventDefault(); copySelected(); }
      if (typing) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected) { e.preventDefault(); removeSelected(); }
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  });
  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      const item = Array.from(event.clipboardData?.items || []).find((entry) => entry.kind === 'file' && entry.type.startsWith('image/'));
      const file = item?.getAsFile();
      if (file) { event.preventDefault(); void importImage(file); }
    };
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, [doc]);
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('blur', close); };
  }, [contextMenu]);
  useEffect(() => {
    if (!pdfImport) { setPdfPreview(null); setPdfPreviewLoading(false); return; }
    let cancelled = false;
    setPdfPreview(null); setPdfPreviewLoading(true);
    const renderPreview = async () => {
      try {
        const page = await pdfImport.pdf.getPage(pdfImport.page);
        const raw = page.getViewport({ scale: 1 });
        const scale = Math.min(1.5, 720 / raw.width, 460 / raw.height);
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext('2d')!;
        context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: context, viewport }).promise;
        if (!cancelled) setPdfPreview({ dataUrl: canvas.toDataURL('image/jpeg', .88), widthMm: raw.width * 25.4 / 72, heightMm: raw.height * 25.4 / 72 });
      } catch (e) {
        if (!cancelled) setError(`PDF 页面预览失败：${(e as Error).message}`);
      } finally {
        if (!cancelled) setPdfPreviewLoading(false);
      }
    };
    renderPreview();
    return () => { cancelled = true; };
  }, [pdfImport?.pdf, pdfImport?.page]);

  const add = (type: LabelObjectType) => {
    if (readOnly) return;
    const base: LabelObject = { id: objectId(), type, xMm: 5, yMm: 5, widthMm: 30, heightMm: type === 'multiline' ? 15 : 8, rotation: 0, fill: '#171918', stroke: '#171918', strokeWidthMm: 0.3, opacity: 1 };
    if (type === 'text' || type === 'multiline') Object.assign(base, { text: type === 'text' ? '单行文本' : '多行文本\n双击属性修改', fontFamily: 'Microsoft YaHei', fontSizePt: 12, align: 'left' });
    if (type === 'barcode') Object.assign(base, { value: '123456789012', widthMm: 42, heightMm: 18, barcodeFontFamily: 'Arial', barcodeFontSizePt: 12, barcodeShowText: true });
    if (type === 'rect') Object.assign(base, { fill: 'transparent', lastFill: '#ffffff', strokeStyle: 'solid', widthMm: 25, heightMm: 15 });
    if (type === 'ellipse') Object.assign(base, { fill: 'transparent', lastFill: '#ffffff', strokeStyle: 'solid', widthMm: 20, heightMm: 14 });
    if (type === 'line') Object.assign(base, { strokeStyle: 'solid', widthMm: 30, heightMm: 0.1 });
    commit({ ...doc, objects: [...doc.objects, base] }); setSelected(base.id);
  };
  const finishTextEditing = () => {
    if (!editingText) return;
    const current = doc.objects.find((item) => item.id === editingText.id);
    if (current && current.text !== editingText.value) updateObject(editingText.id, { text: editingText.value });
    setEditingText(null);
  };
  const removeSelected = () => { if (!selected) return; if (editingText?.id === selected) setEditingText(null); commit({ ...doc, objects: doc.objects.filter((x) => x.id !== selected) }); setSelected(null); };
  const copyObject = (sourceId: string) => {
    const source = doc.objects.find((item) => item.id === sourceId);
    if (!source) return;
    const copy: LabelObject = { ...clone(source), id: objectId(), xMm: Math.max(0, Math.min(record.widthMm - source.widthMm, source.xMm + 3)), yMm: Math.max(0, Math.min(record.heightMm - source.heightMm, source.yMm + 3)), locked: false };
    commit({ ...doc, objects: [...doc.objects, copy] }); setSelected(copy.id);
  };
  const copySelected = () => { if (selectedObject) copyObject(selectedObject.id); };
  const moveLayer = (direction: number) => {
    if (!selected) return; const index = doc.objects.findIndex((x) => x.id === selected); const target = Math.max(0, Math.min(doc.objects.length - 1, index + direction)); if (target === index) return;
    const objects = [...doc.objects]; const [item] = objects.splice(index, 1); objects.splice(target, 0, item); commit({ ...doc, objects });
  };
  const moveLayerToEdge = (id: string, edge: 'top' | 'bottom') => {
    const index = doc.objects.findIndex((item) => item.id === id);
    if (index < 0 || (edge === 'top' && index === doc.objects.length - 1) || (edge === 'bottom' && index === 0)) return;
    const objects = [...doc.objects]; const [item] = objects.splice(index, 1); edge === 'top' ? objects.push(item) : objects.unshift(item); commit({ ...doc, objects });
  };
  const moveLayerBeside = (id: string, targetId: string, above: boolean) => {
    if (id === targetId) return;
    const objects = [...doc.objects]; const sourceIndex = objects.findIndex((item) => item.id === id); if (sourceIndex < 0) return;
    const [item] = objects.splice(sourceIndex, 1); const targetIndex = objects.findIndex((candidate) => candidate.id === targetId); if (targetIndex < 0) return;
    objects.splice(targetIndex + (above ? 1 : 0), 0, item); commit({ ...doc, objects });
  };
  const centerSelected = (axis: 'horizontal' | 'vertical') => {
    if (!selectedObject) return;
    updateObject(selectedObject.id, centeredPosition(selectedObject, record.widthMm, record.heightMm, axis));
  };
  const fitSelectedToCanvas = () => {
    if (!selectedObject) return;
    updateObject(selectedObject.id, fitObjectToCanvas(selectedObject, record.widthMm, record.heightMm));
  };

  const save = async () => {
    if (readOnly) { setError('该模板已锁定，当前为只读模式。请复制副本后编辑。'); return; }
    setError(''); setMessage('');
    if (!defaultPrinterProfileId) { setSelected(null); setError('请先在右侧“默认打印”中选择打印配置，再保存模板。'); return; }
    try {
      const preview = renderDataUrl(0.55);
      const result = await api.updateTemplate(record.id, templatePayload(name, record.widthMm, record.heightMm, visibility, record.version, doc, preview, defaultPrinterProfileId || undefined));
      setRecord(result); setDirty(false); setMessage('模板已保存'); onSaved(result); window.setTimeout(() => setMessage(''), 2200);
    } catch (e) { setError((e as Error).message); }
  };
  const toggleTemplateLock = async () => { try { await api.lockTemplate(record.id, !record.locked); setRecord({ ...record, locked: !record.locked }); setMessage(!record.locked ? '模板已锁定' : '模板已解锁'); } catch (e) { setError((e as Error).message); } };
  const renderDataUrl = (pixelRatio: number) => {
    const stage = stageRef.current; if (!stage) return undefined; const transformer = transformerRef.current; transformer?.visible(false); stage.draw();
    const data = stage.toDataURL({ pixelRatio }); transformer?.visible(true); stage.draw(); return data;
  };
  const makePdf = () => makePdfFromDocument(record, doc);
  const previewPdf = async () => {
    const viewer = window.open('', '_blank');
    if (!viewer) { setError('浏览器阻止了 PDF 预览窗口，请允许此站点打开弹出式窗口'); return; }
    viewer.document.title = `正在生成 ${safeName(name)}.pdf`;
    viewer.document.body.innerHTML = '<p style="font:14px Segoe UI,Microsoft YaHei,sans-serif;padding:24px;color:#414743">正在生成矢量 PDF，请稍候…</p>';
    try {
      setMessage('正在生成矢量 PDF…'); const blob = await makePdf(); const preview = await api.savePdfPreview(blob, safeName(name)); viewer.location.replace(preview.url);
      setMessage('PDF 已在新标签页中打开');
    } catch (e) { viewer.close(); setError((e as Error).message); setMessage(''); }
  };

  const importPdf = async (file?: File) => {
    if (!file) return;
    setMessage('正在读取 PDF…'); setError('');
    try {
      const sourceBytes = new Uint8Array(await file.arrayBuffer());
      const pdfjs = await import('pdfjs-dist'); pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      const pdf = await pdfjs.getDocument({ data: sourceBytes.slice() }).promise;
      if (pdf.numPages === 1) {
        await insertPdfAsset({ pdf, count: 1, page: 1, sourceBytes });
      } else {
        setPdfImport({ pdf, count: pdf.numPages, page: 1, sourceBytes }); setMessage('');
      }
    } catch (e) { setError(`PDF 读取失败：${(e as Error).message}`); setMessage(''); }
    if (fileInput.current) fileInput.current.value = '';
  };
  const importImage = async (file?: File) => {
    if (!file || !file.type.startsWith('image/')) return;
    setMessage('正在读取图片…'); setError('');
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('图片读取失败'));
        reader.readAsDataURL(file);
      });
      const size = await new Promise<{ width: number; height: number }>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
        image.onerror = () => reject(new Error('图片格式无法读取'));
        image.src = dataUrl;
      });
      const widthMm = size.width * 25.4 / 96; const heightMm = size.height * 25.4 / 96;
      const item: LabelObject = { id: objectId(), type: 'image', xMm: 0, yMm: 0, widthMm, heightMm, originalWidthMm: widthMm, originalHeightMm: heightMm, keepAspectRatio: true, rotation: 0, dataUrl, opacity: 1 };
      commit({ ...doc, objects: [...doc.objects, item] }); setSelected(item.id); setMessage('图片已按 96 DPI 原始尺寸插入');
    } catch (e) { setError(`图片读取失败：${(e as Error).message}`); setMessage(''); }
  };
  const insertPdfAsset = async (source: { pdf: any; count: number; page: number; sourceBytes: Uint8Array }) => {
    setMessage('正在渲染 PDF 页面…');
    try {
      const page = await source.pdf.getPage(source.page); const raw = page.getViewport({ scale: 1 }); const scale = Math.min(3, 2400 / Math.max(raw.width, raw.height)); const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas'); canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height); const context = canvas.getContext('2d')!;
      context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: context, viewport }).promise;
      const sourceDocument = await PDFDocument.load(source.sourceBytes);
      const singlePageDocument = await normalizePdfPage(sourceDocument, source.page - 1);
      const singlePageBytes = await singlePageDocument.save();
      const asset = await api.savePdfPage(new Blob([new Uint8Array(singlePageBytes).buffer], { type: 'application/pdf' }));
      const widthMm = raw.width * 25.4 / 72; const heightMm = raw.height * 25.4 / 72;
      const item: LabelObject = { id: objectId(), type: 'image', xMm: 0, yMm: 0, widthMm, heightMm, originalWidthMm: widthMm, originalHeightMm: heightMm, keepAspectRatio: true, rotation: 0, dataUrl: canvas.toDataURL('image/jpeg', 0.92), pdfAssetId: asset.id, opacity: 1 };
      commit({ ...doc, objects: [...doc.objects, item] }); setSelected(item.id); setPdfImport(null); setMessage(`PDF 第 ${source.page} 页已按原始尺寸插入`);
    } catch (e) { setError((e as Error).message); setMessage(''); }
  };
  const insertPdfPage = () => { if (pdfImport) void insertPdfAsset(pdfImport); };
  const handleWorkspaceDrop = (event: DragEvent) => {
    event.preventDefault();
    const file = Array.from(event.dataTransfer?.files || []).find((item) => item.type === 'application/pdf' || item.type.startsWith('image/') || item.name.toLowerCase().endsWith('.pdf'));
    if (file?.type === 'application/pdf' || file?.name.toLowerCase().endsWith('.pdf')) void importPdf(file);
    else if (file?.type.startsWith('image/')) void importImage(file);
    else setError('请拖放 PDF 或图片文件到编辑工作区。');
  };
  const handleWorkspaceDragOver = (event: DragEvent) => {
    if (Array.from(event.dataTransfer?.items || []).some((item) => item.kind === 'file')) event.preventDefault();
  };

  return <div class={`editor-shell ${readOnly ? 'editor-readonly' : ''}`}>
    <header class="editor-toolbar">
      <div class="toolbar-group"><button class="icon-button" onClick={() => { if (!dirty) onBack(); else setConfirmBack(true); }} title="返回模板库"><ArrowLeft size={18} /></button><div class="doc-title"><input value={name} onInput={(e) => { setName(e.currentTarget.value); setDirty(true); }} aria-label="模板名称" /><span>{record.widthMm} × {record.heightMm} mm · v{record.version}{dirty ? ' · 未保存' : ''}</span></div></div>
      <div class="toolbar-group insert-tools"><Tool icon={<Type size={17} />} label="文字" onClick={() => add('text')} /><Tool icon={<AlignCenter size={17} />} label="多行" onClick={() => add('multiline')} /><Tool icon={<Barcode size={17} />} label="条码" onClick={() => add('barcode')} /><Tool icon={<Box size={17} />} label="矩形" onClick={() => add('rect')} /><Tool icon={<Circle size={17} />} label="圆形" onClick={() => add('ellipse')} /><Tool icon={<Minus size={17} />} label="线条" onClick={() => add('line')} /><Tool icon={<FileInput size={17} />} label="PDF" onClick={() => fileInput.current?.click()} /><Tool icon={<ImageIcon size={17} />} label="图片" onClick={() => imageInput.current?.click()} /><input ref={fileInput} type="file" accept="application/pdf" hidden onChange={(e) => importPdf(e.currentTarget.files?.[0])} /><input ref={imageInput} type="file" accept="image/*" hidden onChange={(e) => importImage(e.currentTarget.files?.[0])} /></div>
      <div class="toolbar-group"><button class="icon-button" disabled={!history.length || readOnly} onClick={undo} title="撤销 Ctrl+Z"><Undo2 size={17} /></button><button class="icon-button" disabled={!future.length || readOnly} onClick={redo} title="重做 Ctrl+Y"><Redo2 size={17} /></button><button class="icon-button" disabled={!selectedObject} onClick={copySelected} title="复制组件 Ctrl+D"><Copy size={17} /></button>{!readOnly && <button class="icon-button" onClick={toggleTemplateLock} title={record.locked ? '解锁模板' : '锁定模板'}><Lock size={17} /></button>}<button class="button secondary compact" onClick={previewPdf} title="在浏览器新标签页中预览 PDF"><Eye size={16} />预览 PDF</button><button class="button secondary compact" onClick={() => setPrinting(true)}><Printer size={16} />打印</button>{!readOnly && <button class="button primary compact" onClick={save}><Save size={16} />保存</button>}</div>
    </header>
    <div class="editor-body">
      <aside class="editor-panel layers-panel"><div class="panel-heading"><Layers3 size={16} /><strong>组件</strong><span>{doc.objects.length}</span></div><div class="layer-list">{[...doc.objects].reverse().map((item) => <button key={item.id} draggable class={`${selected === item.id ? 'active' : ''} ${draggedObject === item.id ? 'dragging' : ''}`} onClick={() => setSelected(item.id)} onDragStart={(event) => { setDraggedObject(item.id); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => setDraggedObject(null)} onDragOver={(event) => { if (draggedObject && draggedObject !== item.id) { event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'; } }} onDrop={(event) => { event.preventDefault(); if (draggedObject) moveLayerBeside(draggedObject, item.id, event.clientY < event.currentTarget.getBoundingClientRect().top + event.currentTarget.offsetHeight / 2); setDraggedObject(null); }}><ObjectIcon type={item.type} /><span>{objectLabel(item)}</span>{item.locked && <Lock size={12} />}</button>)}</div>{selected && <div class="layer-actions"><button onClick={() => moveLayer(1)}>上移</button><button onClick={() => moveLayer(-1)}>下移</button><button onClick={copySelected}><Copy size={13} />复制</button><button class="danger-text" onClick={removeSelected}>删除</button></div>}</aside>
      <main ref={workspaceRef} class="canvas-workspace" onDragOver={handleWorkspaceDragOver} onDrop={handleWorkspaceDrop} onPointerDown={(event) => { const target = event.target; if (target instanceof Element && !target.closest('.canvas-frame, .zoom-control')) { finishTextEditing(); setSelected(null); } }}><div class="ruler-note">单位：mm · Ctrl + 滚轮缩放 · 可拖放 PDF</div><div class="canvas-frame"><div class="ruler-corner"><span>0</span></div><Ruler orientation="horizontal" lengthMm={record.widthMm} ppm={ppm} markerMm={selectedObject?.xMm} /><Ruler orientation="vertical" lengthMm={record.heightMm} ppm={ppm} markerMm={selectedObject?.yMm} /><div class="paper-wrap" style={{ width: record.widthMm * ppm, height: record.heightMm * ppm }}><CanvasMount mountRef={stageHost} />{selectedObject && <div class="position-guides" aria-hidden="true"><i class="guide-vertical" style={{ left: selectedObject.xMm * ppm }} /><i class="guide-horizontal" style={{ top: selectedObject.yMm * ppm }} /><span style={{ left: Math.max(2, selectedObject.xMm * ppm + 5), top: Math.max(2, selectedObject.yMm * ppm + 5) }}>X {round(selectedObject.xMm)} · Y {round(selectedObject.yMm)}</span></div>}{editingText && (() => { const item = doc.objects.find((object) => object.id === editingText.id); if (!item || (item.type !== 'text' && item.type !== 'multiline')) return null; return <textarea class="canvas-text-editor" autoFocus value={editingText.value} onInput={(event) => setEditingText({ id: editingText.id, value: event.currentTarget.value })} onBlur={finishTextEditing} onKeyDown={(event) => { if (event.key === 'Escape') setEditingText(null); else if (event.key === 'Enter' && !event.shiftKey && item.type === 'text') { event.preventDefault(); finishTextEditing(); } }} style={{ left: item.xMm * ppm, top: item.yMm * ppm, width: item.widthMm * ppm, height: item.heightMm * ppm, transform: `rotate(${item.rotation}deg)`, transformOrigin: 'top left', fontFamily: item.fontFamily, fontSize: `${(item.fontSizePt || 12) * 96 / 72 * (ppm / PX_PER_MM)}px`, fontStyle: item.fontStyle || 'normal', textAlign: item.align, color: item.fill, lineHeight: 1.2 }} />; })()}</div></div><div class="zoom-control"><button onClick={() => setZoom(Math.max(.25, +(zoom - .1).toFixed(2)))} title="缩小"><ZoomOut size={16} /></button><input aria-label="画布缩放" type="range" min="25" max="400" step="5" value={Math.round(zoom * 100)} onInput={(e) => setZoom(+e.currentTarget.value / 100)} /><span>{Math.round(zoom * 100)}%</span><button onClick={() => setZoom(Math.min(4, +(zoom + .1).toFixed(2)))} title="放大"><ZoomIn size={16} /></button></div></main>
      <aside class="editor-panel properties-panel"><div class="panel-heading"><strong>属性</strong></div>{selectedObject ? <Properties item={selectedObject} fonts={fonts} onChange={(values) => updateObject(selectedObject.id, values)} onCenter={centerSelected} onFitCanvas={fitSelectedToCanvas} /> : <DocumentProperties record={record} readOnly={readOnly} visibility={visibility} onVisibility={setVisibility} printers={printerProfiles} defaultPrinterProfileId={defaultPrinterProfileId} onDefaultPrinter={(id) => { setDefaultPrinterProfileId(id); setDirty(true); }} onToggleLock={toggleTemplateLock} />}</aside>
    </div>
    {(message || error) && <div class={`editor-toast ${error ? 'error' : ''}`}>{error || message}<button onClick={() => { setError(''); setMessage(''); }}>×</button></div>}
    {printing && <PrintModal templateId={record.id} batchTemplates={batchTemplates} defaultPrinterProfileId={defaultPrinterProfileId} labelWidthMm={record.widthMm} labelHeightMm={record.heightMm} previewDataUrl={renderDataUrl(1)} makePdf={makePdf} onClose={() => printOnly ? onBack() : setPrinting(false)} onSuccess={(text) => { setPrinting(false); if (printOnly) onBack(); else setMessage(text); }} />}
    {pdfImport && <Modal title="选择 PDF 页面" width={720} onClose={() => setPdfImport(null)}><div class="modal-body pdf-import-body"><div class="pdf-preview-stage">{pdfPreviewLoading ? <span class="pdf-preview-loading">正在生成第 {pdfImport.page} 页预览…</span> : pdfPreview ? <img src={pdfPreview.dataUrl} alt={`PDF 第 ${pdfImport.page} 页预览`} /> : <span class="pdf-preview-loading">无法显示预览</span>}</div><div class="pdf-page-meta"><strong>第 {pdfImport.page} / {pdfImport.count} 页</strong>{pdfPreview && <span>{round(pdfPreview.widthMm)} × {round(pdfPreview.heightMm)} mm · PDF 原始尺寸</span>}</div><div class="pdf-page-controls"><button type="button" class="button secondary" disabled={pdfImport.page <= 1} onClick={() => setPdfImport({ ...pdfImport, page: pdfImport.page - 1 })}>上一页</button><label>页码<input type="number" min="1" max={pdfImport.count} value={pdfImport.page} onInput={(e) => { const value = +e.currentTarget.value; if (Number.isFinite(value)) setPdfImport({ ...pdfImport, page: Math.max(1, Math.min(pdfImport.count, Math.round(value))) }); }} /></label><button type="button" class="button secondary" disabled={pdfImport.page >= pdfImport.count} onClick={() => setPdfImport({ ...pdfImport, page: pdfImport.page + 1 })}>下一页</button></div><p class="field-help pdf-size-note">插入后保持该页原始物理尺寸，并从画布左上角放置；超出标签画布的部分不会自动缩小。</p></div><footer class="modal-actions"><button class="button secondary" onClick={() => setPdfImport(null)}>取消</button><button class="button primary" disabled={pdfPreviewLoading} onClick={insertPdfPage}><ImageIcon size={16} />按原始尺寸插入第 {pdfImport.page} 页</button></footer></Modal>}
    {contextMenu && <LayerContextMenu menu={contextMenu} objects={doc.objects} onClose={() => setContextMenu(null)} onCopy={() => { copyObject(contextMenu.objectId); setContextMenu(null); }} onStep={(direction) => { setSelected(contextMenu.objectId); const index = doc.objects.findIndex((item) => item.id === contextMenu.objectId); const target = Math.max(0, Math.min(doc.objects.length - 1, index + direction)); if (index >= 0 && target !== index) { const objects = [...doc.objects]; const [item] = objects.splice(index, 1); commit({ ...doc, objects }); } setContextMenu(null); }} onEdge={(edge) => { setSelected(contextMenu.objectId); moveLayerToEdge(contextMenu.objectId, edge); setContextMenu(null); }} />}
    {confirmBack && <ConfirmModal title="返回模板库" message="有未保存的更改，仍然返回吗？" danger onClose={() => setConfirmBack(false)} onConfirm={onBack} />}
  </div>;
}

const CanvasMount = memo(function CanvasMount({ mountRef }: { mountRef: RefObject<HTMLDivElement> }) {
  return <div ref={mountRef} />;
}, () => true);

function Ruler({ orientation, lengthMm, ppm, markerMm }: { orientation: 'horizontal' | 'vertical'; lengthMm: number; ppm: number; markerMm?: number }) {
  const majorMm = useMemo(() => [1, 2, 5, 10, 20, 50, 100, 200].find((value) => value * ppm >= 46) || 500, [ppm]);
  const minorMm = majorMm / 5;
  const ticks = [];
  const tickCount = Math.floor(lengthMm / minorMm + .0001);
  for (let index = 1; index <= tickCount; index++) {
    const value = index * minorMm;
    const position = value * ppm;
    const major = index % 5 === 0;
    if (orientation === 'horizontal') ticks.push(<g key={index}><line x1={position} y1={major ? 8 : 15} x2={position} y2="26" />{major && <text x={position} y="10" text-anchor="middle">{round(value)}</text>}</g>);
    else ticks.push(<g key={index}><line x1={major ? 8 : 15} y1={position} x2="26" y2={position} />{major && <text x="3" y={position} dominant-baseline="middle">{round(value)}</text>}</g>);
  }
  const lengthPx = lengthMm * ppm;
  return <svg class={`canvas-ruler ${orientation}`} width={orientation === 'horizontal' ? lengthPx : 26} height={orientation === 'vertical' ? lengthPx : 26} viewBox={`0 0 ${orientation === 'horizontal' ? lengthPx : 26} ${orientation === 'vertical' ? lengthPx : 26}`} aria-hidden="true">{ticks}{markerMm !== undefined && (orientation === 'horizontal' ? <line class="ruler-marker" x1={markerMm * ppm} y1="0" x2={markerMm * ppm} y2="26" /> : <line class="ruler-marker" x1="0" y1={markerMm * ppm} x2="26" y2={markerMm * ppm} />)}</svg>;
}

function Tool({ icon, label, onClick }: { icon: ComponentChildren; label: string; onClick: () => void }) { return <button class="tool-button" onClick={onClick} title={`添加${label}`}>{icon}<span>{label}</span></button>; }

function LayerContextMenu({ menu, objects, onClose, onCopy, onStep, onEdge }: { menu: { objectId: string; x: number; y: number }; objects: LabelObject[]; onClose: () => void; onCopy: () => void; onStep: (direction: number) => void; onEdge: (edge: 'top' | 'bottom') => void }) {
  const index = objects.findIndex((item) => item.id === menu.objectId);
  const atTop = index === objects.length - 1; const atBottom = index === 0;
  const style = { left: Math.min(menu.x, window.innerWidth - 156), top: Math.min(menu.y, window.innerHeight - 208) };
  return <div class="layer-context-menu" style={style} role="menu" onPointerDown={(event) => event.stopPropagation()} onContextMenu={(event) => event.preventDefault()}><button role="menuitem" onClick={onCopy}>复制组件</button><button role="menuitem" disabled={atTop} onClick={() => onEdge('top')}>到顶层</button><button role="menuitem" disabled={atTop} onClick={() => onStep(1)}>上一层</button><button role="menuitem" disabled={atBottom} onClick={() => onStep(-1)}>下一层</button><button role="menuitem" disabled={atBottom} onClick={() => onEdge('bottom')}>到底层</button><button class="context-close" onClick={onClose}>取消</button></div>;
}

function Properties({ item, fonts, onChange, onCenter, onFitCanvas }: { item: LabelObject; fonts: string[]; onChange: (value: Partial<LabelObject>) => void; onCenter: (axis: 'horizontal' | 'vertical') => void; onFitCanvas: () => void }) {
  const number = (key: keyof LabelObject, value: string, min = -1000) => onChange({ [key]: Math.max(min, +value || 0) } as Partial<LabelObject>);
  const dimension = (key: 'widthMm' | 'heightMm', value: string) => { const next = Math.max(.1, +value || 0); if (!item.keepAspectRatio) { onChange({ [key]: next }); return; } const ratio = item.widthMm / Math.max(.1, item.heightMm); onChange(key === 'widthMm' ? { widthMm: next, heightMm: next / ratio } : { heightMm: next, widthMm: next * ratio }); };
  return <div class="property-content"><section><h3>位置与尺寸</h3><div class="property-grid"><label>X（mm）<input type="number" step="0.1" value={round(item.xMm)} onInput={(e) => number('xMm', e.currentTarget.value)} /></label><label>Y（mm）<input type="number" step="0.1" value={round(item.yMm)} onInput={(e) => number('yMm', e.currentTarget.value)} /></label><label>宽（mm）<input type="number" min="0.1" step="0.1" value={round(item.widthMm)} onInput={(e) => dimension('widthMm', e.currentTarget.value)} /></label><label>高（mm）<input type="number" min="0.1" step="0.1" value={round(item.heightMm)} onInput={(e) => dimension('heightMm', e.currentTarget.value)} /></label><label class="span-2">旋转（°）<input type="number" step="1" value={round(item.rotation)} onInput={(e) => number('rotation', e.currentTarget.value)} /></label></div><label class="property-check"><input type="checkbox" checked={item.keepAspectRatio ?? false} onChange={(e) => onChange({ keepAspectRatio: e.currentTarget.checked })} /><span>锁定横纵比</span></label><div class="canvas-align-actions"><button type="button" onClick={() => onCenter('horizontal')} title="将整个组件在画布宽度范围内居中"><AlignHorizontalJustifyCenter size={16} />水平居中</button><button type="button" onClick={() => onCenter('vertical')} title="将整个组件在画布高度范围内居中"><AlignVerticalJustifyCenter size={16} />垂直居中</button><button type="button" onClick={onFitCanvas} title="按原比例缩放并居中，使组件外框完整放入画布">适应画布</button></div></section>
    {(item.type === 'text' || item.type === 'multiline') && <section><h3>文字</h3><label>内容<textarea rows={item.type === 'multiline' ? 5 : 2} value={item.text} onInput={(e) => onChange({ text: e.currentTarget.value })} /></label><div class="property-grid"><label>字号（pt）<input type="number" min="4" max="200" value={item.fontSizePt} onInput={(e) => number('fontSizePt', e.currentTarget.value, 4)} /></label><label>对齐<div class="text-align-buttons" role="group" aria-label="文字对齐方式"><button type="button" class={item.align === 'left' ? 'active' : ''} title="左对齐" aria-label="左对齐" aria-pressed={item.align === 'left'} onClick={() => onChange({ align: 'left' })}><AlignLeft size={16} /></button><button type="button" class={item.align === 'center' ? 'active' : ''} title="居中" aria-label="居中" aria-pressed={item.align === 'center'} onClick={() => onChange({ align: 'center' })}><AlignCenter size={16} /></button><button type="button" class={item.align === 'right' ? 'active' : ''} title="右对齐" aria-label="右对齐" aria-pressed={item.align === 'right'} onClick={() => onChange({ align: 'right' })}><AlignRight size={16} /></button></div></label><label>内容适应<select value={item.textFit || 'none'} onChange={(e) => onChange({ textFit: e.currentTarget.value as LabelObject['textFit'] })}><option value="none">不自动调整</option><option value="shrink">自动缩小字体</option><option value="wrap">自动换行</option><option value="ellipsis">超出省略</option></select></label><label>边框尺寸<select value={item.textAutoSize || 'fixed'} onChange={(e) => onChange({ textAutoSize: e.currentTarget.value as LabelObject['textAutoSize'] })}><option value="fixed">固定边框</option><option value="width">文字过长时向右撑大</option><option value="height">内容过多时向下撑大</option><option value="both">宽高自动撑大</option></select></label>{item.textFit === 'shrink' && <label>最小字号（pt）<input type="number" min="4" max="200" value={item.minFontSizePt || 6} onInput={(e) => number('minFontSizePt', e.currentTarget.value, 4)} /></label>}<label class="span-2">字体<select value={item.fontFamily || 'Microsoft YaHei'} onChange={(e) => onChange({ fontFamily: e.currentTarget.value })}>{item.fontFamily && !fonts.includes(item.fontFamily) && <option value={item.fontFamily}>{item.fontFamily}</option>}{fonts.map((font) => <option value={font} style={{ fontFamily: font }}>{font}</option>)}</select></label><label>文字颜色<input type="color" value={item.fill === 'transparent' ? '#171918' : item.fill} onInput={(e) => onChange({ fill: e.currentTarget.value })} /></label><label>背景颜色<input type="color" value={item.textBackground && item.textBackground !== 'transparent' ? item.textBackground : '#ffffff'} onInput={(e) => onChange({ textBackground: e.currentTarget.value })} /></label><label>内边距（mm）<input type="number" min="0" max="10" step="0.1" value={item.textPaddingMm || 0} onInput={(e) => number('textPaddingMm', e.currentTarget.value, 0)} /></label><label>字形<select value={item.fontStyle || 'normal'} onChange={(e) => onChange({ fontStyle: e.currentTarget.value })}><option value="normal">常规</option><option value="bold">粗体</option><option value="italic">斜体</option><option value="bold italic">粗斜体</option></select></label></div></section>}
    {item.type === 'barcode' && <section><h3>条形码（CODE128）</h3><label>编码内容<input value={item.value} onInput={(e) => onChange({ value: e.currentTarget.value })} /></label><label>条码宽度<select value={item.barcodeWidthMode || 'fixed'} onChange={(e) => onChange({ barcodeWidthMode: e.currentTarget.value as LabelObject['barcodeWidthMode'] })}><option value="fixed">固定宽度</option><option value="expand">自动扩展</option></select></label>{(item.barcodeWidthMode || 'fixed') === 'expand' && <label>扩展方向<div class="barcode-expand-buttons" role="group" aria-label="条码扩展方向"><button type="button" class={item.barcodeExpandDirection === 'left' ? 'active' : ''} title="向左扩展" aria-label="向左扩展" onClick={() => onChange({ barcodeExpandDirection: 'left' })}><ArrowLeft size={16} /></button><button type="button" class={(!item.barcodeExpandDirection || item.barcodeExpandDirection === 'right') ? 'active' : ''} title="向右扩展" aria-label="向右扩展" onClick={() => onChange({ barcodeExpandDirection: 'right' })}><ArrowRight size={16} /></button><button type="button" class={item.barcodeExpandDirection === 'both' ? 'active' : ''} title="向左右两侧扩展" aria-label="向左右两侧扩展" onClick={() => onChange({ barcodeExpandDirection: 'both' })}><ArrowLeftRight size={16} /></button></div></label>}<div class="property-grid"><label>文本字号（pt）<input type="number" min="4" max="72" step="1" value={item.barcodeFontSizePt ?? 12} onInput={(e) => number('barcodeFontSizePt', e.currentTarget.value, 4)} /></label><label>明文间距（mm）<input type="number" min="0" max="5" step="0.1" value={item.barcodeTextGapMm ?? 1} onInput={(e) => number('barcodeTextGapMm', e.currentTarget.value, 0)} /></label><label class="span-2">条码文本字体<select value={item.barcodeFontFamily || 'Arial'} onChange={(e) => onChange({ barcodeFontFamily: e.currentTarget.value })}>{item.barcodeFontFamily && !fonts.includes(item.barcodeFontFamily) && <option value={item.barcodeFontFamily}>{item.barcodeFontFamily}</option>}{fonts.map((font) => <option value={font} style={{ fontFamily: font }}>{font}</option>)}</select></label></div><label class="property-check"><input type="checkbox" checked={item.barcodeShowText ?? true} onChange={(e) => onChange({ barcodeShowText: e.currentTarget.checked })} /><span>显示条码文本</span></label></section>}
    {(['rect','ellipse','line'] as LabelObjectType[]).includes(item.type) && <section><h3>外观</h3><div class="property-grid"><label>线条颜色<input type="color" value={item.stroke || '#171918'} onInput={(e) => onChange({ stroke: e.currentTarget.value })} /></label><label>线宽（mm）<input type="number" min="0.1" max="10" step="0.1" value={item.strokeWidthMm} onInput={(e) => number('strokeWidthMm', e.currentTarget.value, .1)} /></label><label class="span-2">线条样式<select value={item.strokeStyle || 'solid'} onChange={(e) => onChange({ strokeStyle: e.currentTarget.value as LabelObject['strokeStyle'] })}><option value="solid">实线</option><option value="dashed">虚线</option><option value="dotted">点线</option></select></label>{item.type !== 'line' && <><label>填充方式<select value={item.fill === 'transparent' ? 'transparent' : 'color'} onChange={(e) => e.currentTarget.value === 'transparent' ? onChange({ fill: 'transparent', lastFill: item.fill === 'transparent' ? item.lastFill : item.fill }) : onChange({ fill: item.lastFill || '#ffffff' })}><option value="transparent">透明（仅边框）</option><option value="color">颜色填充</option></select></label><label>填充颜色<input type="color" disabled={item.fill === 'transparent'} value={item.fill === 'transparent' ? item.lastFill || '#ffffff' : item.fill || '#ffffff'} onInput={(e) => onChange({ fill: e.currentTarget.value, lastFill: e.currentTarget.value })} /></label></>}</div></section>}
    {item.type === 'image' && <section><h3>PDF / 图片</h3>{item.originalWidthMm && item.originalHeightMm && <button type="button" class="button secondary wide" onClick={() => onChange({ widthMm: item.originalWidthMm, heightMm: item.originalHeightMm })}>还原默认尺寸（{round(item.originalWidthMm)} × {round(item.originalHeightMm)} mm）</button>}<label>透明度<input type="range" min="0.1" max="1" step="0.05" value={item.opacity || 1} onInput={(e) => onChange({ opacity: +e.currentTarget.value })} /></label></section>}
    <section><button class="button secondary wide" onClick={() => onChange({ locked: !item.locked })}>{item.locked ? <Unlock size={16} /> : <Lock size={16} />}{item.locked ? '解除锁定' : '锁定对象'}</button></section>
  </div>;
}

function DocumentProperties({ record, readOnly, visibility, onVisibility, printers, defaultPrinterProfileId, onDefaultPrinter, onToggleLock }: { record: TemplateRecord; readOnly: boolean; visibility: string; onVisibility: (v: 'shared' | 'private') => void; printers: PrinterProfile[]; defaultPrinterProfileId: number; onDefaultPrinter: (id: number) => void; onToggleLock: () => void }) {
  return <div class="property-content"><section><h3>文档</h3><dl class="document-meta"><div><dt>物理尺寸</dt><dd>{record.widthMm} × {record.heightMm} mm</dd></div><div><dt>模板版本</dt><dd>v{record.version}</dd></div><div><dt>创建者</dt><dd>{record.ownerName}</dd></div></dl></section><section><h3>默认打印</h3><label>打印配置<select value={defaultPrinterProfileId} onChange={(e) => onDefaultPrinter(+e.currentTarget.value)}><option value="0" disabled>请选择打印配置</option>{printers.map((printer) => <option key={printer.id} value={printer.id}>{printer.name} — {printer.paperName}</option>)}</select></label>{!defaultPrinterProfileId && <p class="field-help">此旧模板尚未设置默认打印配置，请选择后保存。</p>}</section><section><h3>可见性</h3><label>访问范围<select value={visibility} onChange={(e) => onVisibility(e.currentTarget.value as 'shared' | 'private')}><option value="shared">共享 — 所有人可见</option><option value="private">私有 — 仅自己和管理员</option></select></label></section><section class="inspector-hint"><p>选择画布中的对象或左侧组件列表，编辑其位置、尺寸与内容。</p></section></div>;
}

export async function makePdfFromDocument(record: TemplateRecord, doc: LabelDocument) {
  const mmToPt = 72 / 25.4; const pageWidth = record.widthMm * mmToPt; const pageHeight = record.heightMm * mmToPt;
  let requestedFace: { family: string; bold: boolean; italic: boolean } | null = null;
  const selectingFontkit = { ...(fontkit as any), create(input: Uint8Array) { const resource: any = (fontkit as any).create(input); if (!resource.fonts || !requestedFace) return resource; const family = requestedFace.family.toLowerCase().replace(/\s+/g, ''); return [...resource.fonts].sort((a, b) => fontFaceScore(b, family, requestedFace!.bold, requestedFace!.italic) - fontFaceScore(a, family, requestedFace!.bold, requestedFace!.italic))[0]; } };
  const output = await PDFDocument.create(); output.registerFontkit(selectingFontkit); const page = output.addPage([pageWidth, pageHeight]);
  const fontText = new Map<string, { family: string; bold: boolean; italic: boolean; text: string }>();
  for (const item of doc.objects) {
    if (item.type !== 'text' && item.type !== 'multiline' && !(item.type === 'barcode' && (item.barcodeShowText ?? true))) continue;
    const family = item.type === 'barcode' ? item.barcodeFontFamily || 'Arial' : item.fontFamily || 'Microsoft YaHei'; const style = item.type === 'barcode' ? 'normal' : item.fontStyle || 'normal'; const bold = style.includes('bold'); const italic = style.includes('italic'); const key = `${family}\n${bold}\n${italic}`; const text = item.type === 'barcode' ? item.value || ' ' : item.text || ''; const current = fontText.get(key); fontText.set(key, { family, bold, italic, text: (current?.text || '') + text + '…INVALID' });
  }
  const embeddedFonts = new Map<string, PDFFont>();
  for (const [key, spec] of fontText) { const source = await api.fontFile(spec.family, spec.bold, spec.italic); requestedFace = spec; const pdfName = `WBLABL+${spec.family.replace(/[^A-Za-z0-9]/g, '') || 'EmbeddedFont'}${spec.bold ? '-Bold' : ''}${spec.italic ? '-Italic' : ''}`; embeddedFonts.set(key, await output.embedFont(source, { subset: true, customName: pdfName })); }
  requestedFace = null;
  for (const item of doc.objects) {
    if (item.pdfAssetId) { const source = await api.pdfAsset(item.pdfAssetId); const sourceDocument = await PDFDocument.load(source); const normalized = await normalizePdfPage(sourceDocument, 0); const [embedded] = await output.embedPdf(await normalized.save(), [0]); const width = item.widthMm * mmToPt; const height = item.heightMm * mmToPt; const angle = item.rotation * Math.PI / 180; page.drawPage(embedded, { x: item.xMm * mmToPt - height * Math.sin(angle), y: pageHeight - item.yMm * mmToPt - height * Math.cos(angle), width, height, rotate: degrees(item.rotation), opacity: item.opacity ?? 1 }); }
    else await drawVectorObject(output, page, item, pageHeight, embeddedFonts);
  }
  const bytes = await output.save(); return new Blob([new Uint8Array(bytes).buffer], { type: 'application/pdf' });
}

function PrintModal({ templateId, batchTemplates, defaultPrinterProfileId, labelWidthMm, labelHeightMm, previewDataUrl, makePdf, onClose, onSuccess }: { templateId: number; batchTemplates?: TemplateRecord[]; defaultPrinterProfileId: number; labelWidthMm: number; labelHeightMm: number; previewDataUrl?: string; makePdf: () => Promise<Blob>; onClose: () => void; onSuccess: (text: string) => void }) {
  const [profiles, setProfiles] = useState<PrinterProfile[]>([]); const [installed, setInstalled] = useState<InstalledPrinter[]>([]); const [profileId, setProfileId] = useState(0); const [copies, setCopies] = useState(1); const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(true); const [loadError, setLoadError] = useState('');
  const [scaleMode, setScaleMode] = useState<PrinterProfile['scaleMode']>('noscale');
  const [progress, setProgress] = useState('');
  const [horizontalAlign, setHorizontalAlign] = useState<PrintAlignment>('center'); const [verticalAlign, setVerticalAlign] = useState<PrintAlignment>('center'); const [monochrome, setMonochrome] = useState(false); const [extras, setExtras] = useState<Set<string>>(new Set());
  const selectProfile = (profile: PrinterProfile) => { setProfileId(profile.id); setScaleMode(profile.scaleMode); setHorizontalAlign(profile.centered ? 'center' : 'start'); setVerticalAlign(profile.centered ? 'center' : 'start'); setMonochrome(profile.monochrome); setExtras(new Set(profile.extraSettings.split(',').filter(Boolean))); };
  const loadProfiles = () => { setLoading(true); setLoadError(''); Promise.all([api.printers(), api.installedPrinters()]).then(([p, devices]) => { setInstalled(devices); const enabled = p.filter((x) => x.enabled); setProfiles(enabled); const preferred = enabled.find((item) => item.id === defaultPrinterProfileId); if (preferred) selectProfile(preferred); }).catch((e) => setLoadError((e as Error).message)).finally(() => setLoading(false)); };
  useEffect(() => { loadProfiles(); }, [defaultPrinterProfileId]);
  const toggleExtra = (value: string, checked: boolean) => { const next = new Set(extras); if (checked) { if (PRINT_SIDE_SETTINGS.has(value)) PRINT_SIDE_SETTINGS.forEach((item) => next.delete(item)); next.add(value); } else next.delete(value); setExtras(next); };
  const selectedProfile = profiles.find((profile) => profile.id === profileId);
  const paper = findPaper(installed, selectedProfile); const layout = paper ? calculatePrintLayout(paper, labelWidthMm, labelHeightMm, scaleMode, horizontalAlign, verticalAlign) : null;
  const submit = async () => { if (!layout || !paper) { setError('无法读取所选纸张的物理尺寸，请重新扫描打印机或检查驱动纸张设置。'); return; } setBusy(true); setError(''); const templates = batchTemplates?.length ? batchTemplates : [{ id: templateId, widthMm: labelWidthMm, heightMm: labelHeightMm } as TemplateRecord]; try { const orientation = paper.widthMm > paper.heightMm ? 'landscape' : 'portrait'; let lastJobId = 0; for (let index = 0; index < templates.length; index++) { const template = templates[index]; setProgress(templates.length > 1 ? `正在生成第 ${index + 1} / ${templates.length} 个模板…` : '正在生成 PDF…'); const sourcePdf = index === 0 ? await makePdf() : await makePdfFromDocument(template, parseDocument(template.contentJson)); const blob = await imposeOnPaper(sourcePdf, layout); const result = await api.print(blob, profileId, copies, template.id, { scaleMode: 'noscale', orientation, centered: false, monochrome, extraSettings: [...extras].join(',') }); lastJobId = result.id; } onSuccess(templates.length > 1 ? `已提交 ${templates.length} 个模板的打印任务` : `打印任务 #${lastJobId} 已进入队列`); } catch (e) { setError((e as Error).message); setBusy(false); setProgress(''); } };
  return <Modal title={batchTemplates && batchTemplates.length > 1 ? `批量打印（${batchTemplates.length} 个模板）` : '打印标签'} width={920} onClose={onClose}><div class="modal-body print-modal-body">{loading ? <div class="print-loading-state"><div class="loading-spinner" /><strong>正在加载打印配置</strong><span>正在读取打印机和纸张信息，请稍候…</span></div> : loadError ? <div class="print-loading-state print-load-error"><strong>打印配置加载失败</strong><span>{loadError}</span><button class="button secondary" onClick={loadProfiles}>重新加载</button></div> : <><label>打印配置<select value={profileId} onChange={(e) => { const profile = profiles.find((item) => item.id === +e.currentTarget.value); if (profile) selectProfile(profile); }}><option value="0" disabled>请选择打印配置</option>{profiles.map((p) => <option value={p.id}>{p.name}</option>)}</select></label>{selectedProfile && <div class="print-layout"><div class="print-settings-column"><dl class="print-device-summary"><div><dt>打印机</dt><dd>{selectedProfile.printerName}</dd></div><div><dt>纸张</dt><dd>{selectedProfile.paperName}{paper && ` · ${formatMm(paper.widthMm)} × ${formatMm(paper.heightMm)} mm`}</dd></div></dl><div class="form-grid print-parameter-grid"><label>缩放方式<select value={scaleMode} onChange={(e) => setScaleMode(e.currentTarget.value as PrinterProfile['scaleMode'])}><option value="noscale">实际大小（不缩放）</option><option value="fit">适合纸张</option><option value="shrink">仅缩小超出内容</option></select></label><label>水平位置<select value={horizontalAlign} onChange={(e) => setHorizontalAlign(e.currentTarget.value as PrintAlignment)}><option value="start">左侧</option><option value="center">居中</option><option value="end">右侧</option></select></label><label>垂直位置<select value={verticalAlign} onChange={(e) => setVerticalAlign(e.currentTarget.value as PrintAlignment)}><option value="start">顶部</option><option value="center">居中</option><option value="end">底部</option></select></label><label>打印份数<input type="number" min="1" max="100" value={copies} onInput={(e) => setCopies(+e.currentTarget.value)} /></label></div><p class="field-help print-rotation-note">打印方向跟随纸张尺寸；仅当标签原方向无法完整放入纸张时旋转 90°。</p><div class="check-row print-check-row"><label><input type="checkbox" checked={monochrome} onChange={(e) => setMonochrome(e.currentTarget.checked)} />黑白打印</label></div><fieldset class="extra-settings print-extra-settings"><legend>附加参数（仅本次打印）</legend><div>{PRINT_EXTRA_OPTIONS.map((option) => <label><input type="checkbox" checked={extras.has(option.value)} onChange={(e) => toggleExtra(option.value, e.currentTarget.checked)} /><span>{option.label}</span><code>{option.value}</code></label>)}</div></fieldset></div><PrintLayoutPreview layout={layout} previewDataUrl={previewDataUrl} labelWidthMm={labelWidthMm} labelHeightMm={labelHeightMm} /></div>}{profiles.length === 0 && <div class="alert warning">尚无可用打印配置，请让管理员先在系统设置中添加。</div>}{selectedProfile && !paper && <div class="alert warning">无法从打印机驱动读取“{selectedProfile.paperName}”的尺寸，请让管理员重新扫描并确认纸张。</div>}{progress && <p class="field-help">{progress}</p>}{error && <div class="alert error">{error}</div>}<p class="field-help print-temporary-note">这里的修改只对本次打印生效，不会改变已保存的打印配置。</p></>} </div><footer class="modal-actions"><button class="button secondary" disabled={busy} onClick={onClose}>取消</button><button class="button primary" disabled={loading || !!loadError || !profileId || !layout || busy} onClick={submit}>{busy ? '正在提交批量打印…' : batchTemplates && batchTemplates.length > 1 ? '确认批量打印' : '打印'}</button></footer></Modal>;
}

type PrintAlignment = 'start' | 'center' | 'end';
type PrintLayout = { paperWidthMm: number; paperHeightMm: number; contentWidthMm: number; contentHeightMm: number; xMm: number; yMm: number; scale: number; rotated: boolean; overflow: boolean };

function findPaper(printers: InstalledPrinter[], profile?: PrinterProfile): InstalledPaper | undefined {
  if (!profile) return undefined;
  const printer = printers.find(item => item.name.localeCompare(profile.printerName, undefined, { sensitivity: 'accent' }) === 0);
  return printer?.papers?.find(item => item.name.localeCompare(profile.paperName, undefined, { sensitivity: 'accent' }) === 0);
}

function calculatePrintLayout(paper: InstalledPaper, labelWidth: number, labelHeight: number, scaleMode: PrinterProfile['scaleMode'], horizontal: PrintAlignment, vertical: PrintAlignment): PrintLayout {
  const paperWidthMm = paper.widthMm; const paperHeightMm = paper.heightMm;
  const normalScore = Math.min(paperWidthMm / labelWidth, paperHeightMm / labelHeight);
  const rotatedScore = Math.min(paperWidthMm / labelHeight, paperHeightMm / labelWidth);
  const rotated = rotatedScore > normalScore + .0001;
  const placedWidth = rotated ? labelHeight : labelWidth;
  const placedHeight = rotated ? labelWidth : labelHeight;
  const fit = Math.min(paperWidthMm / placedWidth, paperHeightMm / placedHeight); const scale = scaleMode === 'fit' ? fit : scaleMode === 'shrink' ? Math.min(1, fit) : 1;
  const contentWidthMm = placedWidth * scale; const contentHeightMm = placedHeight * scale;
  const position = (available: number, content: number, alignment: PrintAlignment) => alignment === 'center' ? (available - content) / 2 : alignment === 'end' ? available - content : 0;
  return { paperWidthMm, paperHeightMm, contentWidthMm, contentHeightMm, xMm: position(paperWidthMm, contentWidthMm, horizontal), yMm: position(paperHeightMm, contentHeightMm, vertical), scale, rotated, overflow: contentWidthMm > paperWidthMm + .01 || contentHeightMm > paperHeightMm + .01 };
}

async function imposeOnPaper(labelPdf: Blob, layout: PrintLayout) {
  const pt = 72 / 25.4; const source = await PDFDocument.load(await labelPdf.arrayBuffer()); const output = await PDFDocument.create();
  const [label] = await output.embedPdf(source, [0]); const page = output.addPage([layout.paperWidthMm * pt, layout.paperHeightMm * pt]);
  const bottom = (layout.paperHeightMm - layout.yMm - layout.contentHeightMm) * pt;
  if (layout.rotated) page.drawPage(label, { x: (layout.xMm + layout.contentWidthMm) * pt, y: bottom, width: layout.contentHeightMm * pt, height: layout.contentWidthMm * pt, rotate: degrees(90) });
  else page.drawPage(label, { x: layout.xMm * pt, y: bottom, width: layout.contentWidthMm * pt, height: layout.contentHeightMm * pt });
  const bytes = await output.save(); return new Blob([new Uint8Array(bytes).buffer], { type: 'application/pdf' });
}

function PrintLayoutPreview({ layout, previewDataUrl, labelWidthMm, labelHeightMm }: { layout: PrintLayout | null; previewDataUrl?: string; labelWidthMm: number; labelHeightMm: number }) {
  if (!layout) return <section class="print-preview-panel"><h3>打印预览</h3><div class="print-preview-empty">等待纸张尺寸</div></section>;
  const style = { left: `${layout.xMm / layout.paperWidthMm * 100}%`, top: `${layout.yMm / layout.paperHeightMm * 100}%`, width: `${layout.contentWidthMm / layout.paperWidthMm * 100}%`, height: `${layout.contentHeightMm / layout.paperHeightMm * 100}%` };
  const imageStyle = layout.rotated ? { width: `${labelWidthMm / labelHeightMm * 100}%`, height: `${labelHeightMm / labelWidthMm * 100}%` } : undefined;
  return <section class="print-preview-panel"><div class="print-preview-heading"><h3>打印预览</h3><span>{layout.rotated ? '自动旋转 90°' : '保持原方向'}</span></div><div class="print-preview-stage">{previewDataUrl ? <div class={`print-paper ${layout.paperWidthMm >= layout.paperHeightMm ? 'wide' : 'tall'}`} style={{ aspectRatio: `${layout.paperWidthMm} / ${layout.paperHeightMm}` }}><div class={`print-label-placement ${layout.rotated ? 'rotated' : ''} ${layout.overflow ? 'overflow' : ''}`} style={style}><img src={previewDataUrl} style={imageStyle} alt="标签内容预览" /></div></div> : <div class="print-preview-empty">正在生成标签预览…</div>}</div><dl class="print-preview-meta"><div><dt>纸张</dt><dd>{formatMm(layout.paperWidthMm)} × {formatMm(layout.paperHeightMm)} mm</dd></div><div><dt>标签</dt><dd>{formatMm(labelWidthMm)} × {formatMm(labelHeightMm)} mm</dd></div><div><dt>输出</dt><dd>{formatMm(layout.contentWidthMm)} × {formatMm(layout.contentHeightMm)} mm · {Math.round(layout.scale * 100)}%</dd></div><div><dt>位置</dt><dd>X {formatMm(layout.xMm)} · Y {formatMm(layout.yMm)} mm</dd></div></dl>{layout.overflow && <div class="alert warning">实际大小超出纸张，红色区域将被裁切。请改用“适合纸张”。</div>}</section>;
}

function formatMm(value: number) { return Number(value.toFixed(2)).toString(); }

const PRINT_EXTRA_OPTIONS = [
  { value: 'simplex', label: '单面打印' }, { value: 'duplex', label: '双面打印（驱动默认）' },
  { value: 'duplexlong', label: '双面长边翻转' }, { value: 'duplexshort', label: '双面短边翻转' },
  { value: 'ignore-pdf-print-settings', label: '忽略 PDF 内置打印设置' }
];
const PRINT_SIDE_SETTINGS = new Set(['simplex', 'duplex', 'duplexlong', 'duplexshort']);

function addKonvaNode(layer: Konva.Layer, item: LabelObject, ppm: number, select: (id: string) => void, update: (id: string, value: Partial<LabelObject>) => void, openContextMenu: (id: string, x: number, y: number) => void, editText?: (id: string) => void, readOnly = false) {
  let common = { id: item.id, x: item.xMm * ppm, y: item.yMm * ppm, width: item.widthMm * ppm, height: item.heightMm * ppm, rotation: item.rotation, draggable: !item.locked && !readOnly, opacity: item.opacity ?? 1 };
  const strokeWidth = (item.strokeWidthMm || .3) * ppm;
  const strokeAppearance = { stroke: item.stroke, strokeWidth, dash: strokeDash(item.strokeStyle, ppm, strokeWidth), lineCap: item.strokeStyle === 'dotted' ? 'round' as const : 'butt' as const };
  let node: Konva.Shape | Konva.Group;
  if (item.type === 'text' || item.type === 'multiline') {
    const text = resolveDateTokens(item.text || ''); const auto = autoSizeText(item, text); common = { ...common, x: (item.xMm + auto.xMm) * ppm, y: (item.yMm + auto.yMm) * ppm, width: auto.widthMm * ppm, height: auto.heightMm * ppm }; const padding = Math.max(0, (item.textPaddingMm || 0) * ppm); const fit = fitCanvasText(text, item, common.width - padding * 2, common.height - padding * 2, ppm); const textNode = new Konva.Text({ x: padding, y: padding, width: Math.max(1, common.width - padding * 2), height: Math.max(1, common.height - padding * 2), text: fit.text, fontFamily: item.fontFamily, fontSize: fit.fontSize, fontStyle: item.fontStyle || 'normal', fill: item.fill, align: item.align, wrap: fit.wrap, ellipsis: fit.ellipsis, verticalAlign: 'middle', lineHeight: 1.2 });
    const group = new Konva.Group(common); if (item.textBackground && item.textBackground !== 'transparent') group.add(new Konva.Rect({ x: 0, y: 0, width: common.width, height: common.height, fill: item.textBackground })); group.add(textNode); node = group;
  }
  else if (item.type === 'rect') node = new Konva.Rect({ ...common, fill: item.fill, ...strokeAppearance });
  else if (item.type === 'ellipse') node = new Konva.Ellipse({ ...common, x: common.x + common.width / 2, y: common.y + common.height / 2, radiusX: common.width / 2, radiusY: common.height / 2, fill: item.fill, ...strokeAppearance });
  else if (item.type === 'line') node = new Konva.Line({ ...common, points: [0, 0, common.width, 0], ...strokeAppearance, hitStrokeWidth: 10 });
  else if (item.type === 'barcode') {
    const fontSize = (item.barcodeFontSizePt || 12) * 96 / 72 * (ppm / PX_PER_MM); const showText = item.barcodeShowText ?? true; const expandedWidth = item.barcodeWidthMode === 'expand' ? Math.max(common.width, common.width * Math.max(1, (item.value || '').replace(/\{\{.*?\}\}/g, '').length / 10)) : common.width; const expandDelta = expandedWidth - common.width; const barcodeCommon = { ...common, width: expandedWidth, x: common.x + (item.barcodeExpandDirection === 'left' ? -expandDelta : item.barcodeExpandDirection === 'both' ? -expandDelta / 2 : 0) };
    const textGap = showText ? (item.barcodeTextGapMm ?? 1) * ppm : 0; const textHeight = showText ? fontSize * 1.45 : 0; const barHeight = Math.max(1, common.height - textHeight - textGap);
    const group = new Konva.Group(barcodeCommon); const barcode = new Konva.Image({ x: 0, y: 0, width: expandedWidth, height: barHeight, image: document.createElement('canvas') });
    const image = new Image(); image.onload = () => { barcode.image(image); layer.batchDraw(); }; image.src = barcodeData(item, false); group.add(barcode);
    if (showText) group.add(new Konva.Text({ x: 0, y: barHeight + textGap, width: expandedWidth, height: textHeight, text: item.value || '', fontFamily: item.barcodeFontFamily || 'Arial', fontSize, fill: '#000', align: 'center', verticalAlign: 'middle', wrap: 'none', ellipsis: true }));
    node = group;
  }
  else {
    node = new Konva.Image({ ...common, image: document.createElement('canvas') }); const image = new Image(); image.onload = () => { (node as Konva.Image).image(image); layer.batchDraw(); }; image.src = item.dataUrl || '';
  }
  const eventNode = node as Konva.Node;
  eventNode.on('pointerdown', (e) => { e.cancelBubble = true; select(item.id); });
  if (!readOnly && editText && (item.type === 'text' || item.type === 'multiline')) eventNode.on('dblclick dbltap', (e) => { e.cancelBubble = true; select(item.id); editText(item.id); });
  eventNode.on('contextmenu', (e) => { e.evt.preventDefault(); e.cancelBubble = true; select(item.id); openContextMenu(item.id, e.evt.clientX, e.evt.clientY); });
  eventNode.on('dragend', () => update(item.id, item.type === 'ellipse'
    ? { xMm: (node.x() - node.width() / 2) / ppm, yMm: (node.y() - node.height() / 2) / ppm }
    : { xMm: node.x() / ppm, yMm: node.y() / ppm }));
  eventNode.on('transformend', () => {
    const width = Math.max(.1, node.width() * node.scaleX() / ppm); const height = Math.max(.1, node.height() * node.scaleY() / ppm);
    const xMm = item.type === 'ellipse' ? (node.x() - width * ppm / 2) / ppm : node.x() / ppm;
    const yMm = item.type === 'ellipse' ? (node.y() - height * ppm / 2) / ppm : node.y() / ppm;
    node.scale({ x: 1, y: 1 }); update(item.id, { xMm, yMm, widthMm: width, heightMm: height, rotation: node.rotation() });
  });
  layer.add(node);
}

function strokeDash(style: LabelObject['strokeStyle'], ppm: number, strokeWidth: number) { if (style === 'dashed') return [3 * ppm, 2 * ppm]; if (style === 'dotted') return [Math.max(.1, strokeWidth), Math.max(2, strokeWidth * 2.2)]; return []; }
function barcodeData(item: LabelObject, displayValue = item.barcodeShowText ?? true) { const canvas = document.createElement('canvas'); const options = { format: 'CODE128', displayValue, margin: 4, height: 70, font: item.barcodeFontFamily || 'Arial', fontSize: Math.round((item.barcodeFontSizePt || 12) * 96 / 72) }; try { JsBarcode(canvas, item.value || ' ', options); } catch { JsBarcode(canvas, 'INVALID', options); } return canvas.toDataURL('image/png'); }
function barcodeExpandedWidth(item: LabelObject, value: string) { if (item.barcodeWidthMode !== 'expand') return item.widthMm; const raw = value.replace(/\{\{.*?\}\}/g, '').trim(); return Math.max(item.widthMm, Math.max(1, raw.length) * 2.75 + 10); }
function resolveDateTokens(value: string) { return value.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (full, format: string) => isDateFormat(format) ? formatDateToken(format) : full); }
function isDateFormat(format: string) { return /[yMdHhms]/.test(format) && /^[yMdHhms年月日时分秒:\-\/\s]+$/.test(format); }
function formatDateToken(format: string) { const now = new Date(); const pad = (value: number, size = 2) => String(value).padStart(size, '0'); return format.replace(/yyyy|yy|MM|dd|HH|hh|mm|ss|y|M|d|H|h|m|s/g, (token) => ({ yyyy: String(now.getFullYear()), yy: pad(now.getFullYear() % 100), MM: pad(now.getMonth() + 1), dd: pad(now.getDate()), HH: pad(now.getHours()), hh: pad((now.getHours() % 12) || 12), mm: pad(now.getMinutes()), ss: pad(now.getSeconds()), y: String(now.getFullYear()), M: String(now.getMonth() + 1), d: String(now.getDate()), H: String(now.getHours()), h: String((now.getHours() % 12) || 12), m: String(now.getMinutes()), s: String(now.getSeconds()) } as Record<string, string>)[token]); }
function fitCanvasText(text: string, item: LabelObject, width: number, height: number, ppm: number) { const base = (item.fontSizePt || 12) * 96 / 72 * (ppm / PX_PER_MM); const mode = item.textFit || 'none'; const canvas = document.createElement('canvas'); const context = canvas.getContext('2d')!; const style = item.fontStyle || 'normal'; const family = item.fontFamily || 'Arial'; const measure = (size: number, value: string) => { context.font = `${style} ${size}px "${family}"`; return Math.max(...value.split(/\r?\n/).map((line) => context.measureText(line).width)); }; let fontSize = base; if (mode === 'shrink') { const minimum = Math.max(4, (item.minFontSizePt || 6) * 96 / 72 * (ppm / PX_PER_MM)); while (fontSize > minimum && measure(fontSize, text) > width) fontSize -= .5; fontSize = Math.max(minimum, fontSize); } fontSize = Math.min(fontSize, Math.max(4, height / 1.2)); return { fontSize, text, wrap: mode === 'wrap' || item.type === 'multiline' ? 'word' as const : 'none' as const, ellipsis: mode === 'ellipsis' || (mode === 'none' && item.type === 'text'), height } }
function autoSizeText(item: LabelObject, text: string) { const mode = item.textAutoSize || 'fixed'; if (mode === 'fixed') return { xMm: 0, yMm: 0, widthMm: item.widthMm, heightMm: item.heightMm }; const canvas = document.createElement('canvas'); const context = canvas.getContext('2d')!; context.font = `${item.fontStyle || 'normal'} ${(item.fontSizePt || 12) * 96 / 72}px "${item.fontFamily || 'Arial'}"`; const lines = text.split(/\r?\n/); const requiredWidth = Math.max(...lines.map((line) => context.measureText(line).width)) / PX_PER_MM + (item.textPaddingMm || 0) * 2; const requiredHeight = lines.length * (item.fontSizePt || 12) * 1.2 / PX_PER_MM + (item.textPaddingMm || 0) * 2; return { xMm: 0, yMm: 0, widthMm: mode === 'height' ? item.widthMm : Math.max(item.widthMm, requiredWidth), heightMm: mode === 'width' ? item.heightMm : Math.max(item.heightMm, requiredHeight) }; }
function parseDocument(json: string): LabelDocument { try { const parsed = JSON.parse(json); return parsed?.schemaVersion === 1 && Array.isArray(parsed.objects) ? parsed : { schemaVersion: 1, objects: [] }; } catch { return { schemaVersion: 1, objects: [] }; } }
function objectLabel(item: LabelObject) { if (item.type === 'text' || item.type === 'multiline') return item.text?.split('\n')[0] || '文字'; if (item.type === 'barcode') return `条码 ${item.value}`; return ({ rect: '矩形', ellipse: '椭圆', line: '线条', image: 'PDF / 图片' } as Record<string,string>)[item.type] || item.type; }
function ObjectIcon({ type }: { type: LabelObjectType }) { return type === 'barcode' ? <Barcode size={14} /> : type === 'image' ? <ImageIcon size={14} /> : type === 'text' || type === 'multiline' ? <Type size={14} /> : type === 'line' ? <Minus size={14} /> : type === 'ellipse' ? <Circle size={14} /> : <Box size={14} />; }
function round(n: number) { return Math.round(n * 100) / 100; }
function centeredPosition(item: LabelObject, canvasWidth: number, canvasHeight: number, axis: 'horizontal' | 'vertical'): Partial<LabelObject> {
  if (item.type === 'ellipse') return axis === 'horizontal'
    ? { xMm: round((canvasWidth - item.widthMm) / 2) }
    : { yMm: round((canvasHeight - item.heightMm) / 2) };
  const radians = item.rotation * Math.PI / 180;
  const corners = [[0, 0], [item.widthMm, 0], [0, item.heightMm], [item.widthMm, item.heightMm]];
  const rotated = corners.map(([x, y]) => ({ x: x * Math.cos(radians) - y * Math.sin(radians), y: x * Math.sin(radians) + y * Math.cos(radians) }));
  if (axis === 'horizontal') {
    const values = rotated.map((point) => point.x);
    return { xMm: round(canvasWidth / 2 - (Math.min(...values) + Math.max(...values)) / 2) };
  }
  const values = rotated.map((point) => point.y);
  return { yMm: round(canvasHeight / 2 - (Math.min(...values) + Math.max(...values)) / 2) };
}
function fitObjectToCanvas(item: LabelObject, canvasWidth: number, canvasHeight: number): Partial<LabelObject> {
  const radians = item.rotation * Math.PI / 180;
  const boundsWidth = Math.abs(item.widthMm * Math.cos(radians)) + Math.abs(item.heightMm * Math.sin(radians));
  const boundsHeight = Math.abs(item.widthMm * Math.sin(radians)) + Math.abs(item.heightMm * Math.cos(radians));
  const scale = Math.min(canvasWidth / Math.max(.1, boundsWidth), canvasHeight / Math.max(.1, boundsHeight));
  const resized = { ...item, widthMm: Math.floor(item.widthMm * scale * 100) / 100, heightMm: Math.floor(item.heightMm * scale * 100) / 100 };
  return { widthMm: resized.widthMm, heightMm: resized.heightMm, ...centeredPosition(resized, canvasWidth, canvasHeight, 'horizontal'), ...centeredPosition(resized, canvasWidth, canvasHeight, 'vertical') };
}
async function normalizePdfPage(source: PDFDocument, pageIndex: number) {
  const sourcePage = source.getPage(pageIndex);
  const crop = sourcePage.getCropBox();
  const rotation = ((sourcePage.getRotation().angle % 360) + 360) % 360;
  const output = await PDFDocument.create();
  const embedded = await output.embedPage(sourcePage, { left: crop.x, bottom: crop.y, right: crop.x + crop.width, top: crop.y + crop.height });
  const swapped = rotation === 90 || rotation === 270;
  const page = output.addPage(swapped ? [crop.height, crop.width] : [crop.width, crop.height]);
  if (rotation === 90) page.drawPage(embedded, { x: 0, y: crop.width, width: crop.width, height: crop.height, rotate: degrees(-90) });
  else if (rotation === 180) page.drawPage(embedded, { x: crop.width, y: crop.height, width: crop.width, height: crop.height, rotate: degrees(180) });
  else if (rotation === 270) page.drawPage(embedded, { x: crop.height, y: 0, width: crop.width, height: crop.height, rotate: degrees(90) });
  else page.drawPage(embedded, { x: 0, y: 0, width: crop.width, height: crop.height });
  page.setRotation(degrees(0));
  return output;
}
function safeName(value: string) { return value.replace(/[\\/:*?"<>|]/g, '_').trim() || 'label'; }

function fontFaceScore(face: any, family: string, bold: boolean, italic: boolean) {
  const faceFamily = String(face.familyName || '').toLowerCase().replace(/\s+/g, ''); const subfamily = String(face.subfamilyName || '').toLowerCase();
  return (faceFamily === family ? 40 : faceFamily.includes(family) || family.includes(faceFamily) ? 20 : 0)
    + ((subfamily.includes('bold') || subfamily.includes('semibold')) === bold ? 8 : 0)
    + ((subfamily.includes('italic') || subfamily.includes('oblique')) === italic ? 4 : 0);
}

async function drawVectorObject(output: PDFDocument, page: PDFPage, item: LabelObject, pageHeight: number, fonts: Map<string, PDFFont>) {
  const pt = 72 / 25.4; const opacity = item.opacity ?? 1; const color = pdfColor(item.fill === 'transparent' ? '#171918' : item.fill || '#171918');
  if (item.type === 'text' || item.type === 'multiline') {
    const family = item.fontFamily || 'Microsoft YaHei'; const style = item.fontStyle || 'normal'; const font = fonts.get(`${family}\n${style.includes('bold')}\n${style.includes('italic')}`)!;
    const text = resolveDateTokens(item.text || ''); const auto = autoSizeText(item, text); const renderItem = { ...item, xMm: item.xMm + auto.xMm, yMm: item.yMm + auto.yMm, widthMm: auto.widthMm, heightMm: auto.heightMm }; const padding = Math.max(0, item.textPaddingMm || 0) * pt; const width = renderItem.widthMm * pt; const height = renderItem.heightMm * pt; const contentWidth = Math.max(1, width - padding * 2); const contentHeight = Math.max(1, height - padding * 2); const size = Math.min(fitPdfFont(text, font, renderItem, contentWidth, contentHeight), Math.max(4, contentHeight / 1.2)); const mode = item.textFit || 'none';
    if (item.textBackground && item.textBackground !== 'transparent') drawPdfRect(page, renderItem, 0, 0, width, height, pageHeight, pdfColor(item.textBackground), opacity);
    const lines = item.type === 'multiline' || mode === 'wrap' ? wrapPdfText(text, font, size, contentWidth) : [mode === 'ellipsis' || mode === 'none' ? ellipsizePdfText(text.replace(/\n/g, ' '), font, size, contentWidth) : text.replace(/\n/g, ' ')];
    const lineHeight = size * 1.2; const total = lines.length * lineHeight; let localBaseline = padding + Math.max(size, (contentHeight - total) / 2 + size);
    for (const line of lines) {
      const lineWidth = font.widthOfTextAtSize(line, size); const localX = padding + (item.align === 'center' ? (contentWidth - lineWidth) / 2 : item.align === 'right' ? contentWidth - lineWidth : 0);
      const point = pdfPoint(renderItem, Math.max(0, localX), localBaseline, pageHeight);
      page.drawText(line, { x: point.x, y: point.y, size, font, color, rotate: degrees(item.rotation), opacity, maxWidth: contentWidth });
      localBaseline += lineHeight; if (localBaseline > height + size) break;
    }
    return;
  }
  if (item.type === 'barcode') {
    const canvas = document.createElement('canvas');
    try { JsBarcode(canvas, item.value || ' ', { format: 'CODE128', displayValue: false, margin: 4, height: 70, width: 2 }); }
    catch { JsBarcode(canvas, 'INVALID', { format: 'CODE128', displayValue: false, margin: 4, height: 70, width: 2 }); }
    const context = canvas.getContext('2d')!; const pixels = context.getImageData(0, Math.min(5, canvas.height - 1), canvas.width, 1).data;
    const value = item.value || ' '; const expandedWidthMm = barcodeExpandedWidth(item, value); const deltaMm = expandedWidthMm - item.widthMm; const renderItem = { ...item, xMm: item.xMm + (item.barcodeExpandDirection === 'left' ? -deltaMm : item.barcodeExpandDirection === 'both' ? -deltaMm / 2 : 0), widthMm: expandedWidthMm }; const totalWidth = expandedWidthMm * pt; const textSize = item.barcodeFontSizePt || 12; const showText = item.barcodeShowText ?? true; const textGap = showText ? (item.barcodeTextGapMm ?? 1) * pt : 0; const textHeight = showText ? textSize * 1.45 : 0; const barHeight = Math.max(pt, item.heightMm * pt - textHeight - textGap);
    let start = -1;
    for (let x = 0; x <= canvas.width; x++) {
      const black = x < canvas.width && pixels[x * 4] < 80 && pixels[x * 4 + 3] > 0;
      if (black && start < 0) start = x;
      else if (!black && start >= 0) { drawPdfRect(page, renderItem, start / canvas.width * totalWidth, 0, (x - start) / canvas.width * totalWidth, barHeight, pageHeight, rgb(0, 0, 0), opacity); start = -1; }
    }
    if (showText) {
      const family = item.barcodeFontFamily || 'Arial'; const font = fonts.get(`${family}\nfalse\nfalse`)!;
      const textWidth = font.widthOfTextAtSize(value, textSize); const textBaseline = barHeight + textGap + textSize * .9; const point = pdfPoint(renderItem, Math.max(0, (totalWidth - textWidth) / 2), textBaseline, pageHeight);
      page.drawText(value, { x: point.x, y: point.y, size: textSize, font, color: rgb(0, 0, 0), rotate: degrees(item.rotation), opacity });
    }
    return;
  }
  if (item.type === 'rect') {
    const fill = item.fill && item.fill !== 'transparent' ? pdfColor(item.fill) : undefined;
    drawPdfRect(page, item, 0, 0, item.widthMm * pt, item.heightMm * pt, pageHeight, fill, opacity, pdfColor(item.stroke || '#171918'), (item.strokeWidthMm || .3) * pt, pdfDash(item)); return;
  }
  if (item.type === 'ellipse') {
    const width = item.widthMm * pt; const height = item.heightMm * pt; const center = pdfPoint(item, width / 2, height / 2, pageHeight);
    page.drawEllipse({ x: center.x, y: center.y, xScale: width / 2, yScale: height / 2, rotate: degrees(item.rotation), color: item.fill && item.fill !== 'transparent' ? pdfColor(item.fill) : undefined, borderColor: pdfColor(item.stroke || '#171918'), borderWidth: (item.strokeWidthMm || .3) * pt, borderDashArray: pdfDash(item), opacity, borderOpacity: opacity }); return;
  }
  if (item.type === 'line') {
    page.drawLine({ start: pdfPoint(item, 0, 0, pageHeight), end: pdfPoint(item, item.widthMm * pt, 0, pageHeight), thickness: (item.strokeWidthMm || .3) * pt, color: pdfColor(item.stroke || '#171918'), dashArray: pdfDash(item), opacity }); return;
  }
  if (item.type === 'image' && item.dataUrl) {
    const image = item.dataUrl.startsWith('data:image/png') ? await output.embedPng(item.dataUrl) : await output.embedJpg(item.dataUrl);
    const width = item.widthMm * pt; const height = item.heightMm * pt; const angle = item.rotation * Math.PI / 180;
    page.drawImage(image, { x: item.xMm * pt - height * Math.sin(angle), y: pageHeight - item.yMm * pt - height * Math.cos(angle), width, height, rotate: degrees(item.rotation), opacity });
  }
}

function pdfPoint(item: LabelObject, localX: number, localY: number, pageHeight: number) {
  const pt = 72 / 25.4; const angle = item.rotation * Math.PI / 180;
  const screenX = item.xMm * pt + localX * Math.cos(angle) - localY * Math.sin(angle);
  const screenY = item.yMm * pt + localX * Math.sin(angle) + localY * Math.cos(angle);
  return { x: screenX, y: pageHeight - screenY };
}

function drawPdfRect(page: PDFPage, item: LabelObject, localX: number, localY: number, width: number, height: number, pageHeight: number, color?: ReturnType<typeof rgb>, opacity = 1, borderColor?: ReturnType<typeof rgb>, borderWidth?: number, borderDashArray?: number[]) {
  const bottomLeft = pdfPoint(item, localX, localY + height, pageHeight);
  page.drawRectangle({ x: bottomLeft.x, y: bottomLeft.y, width, height, rotate: degrees(item.rotation), color, opacity, borderColor, borderWidth, borderOpacity: opacity, borderDashArray });
}

function wrapPdfText(value: string, font: PDFFont, size: number, width: number) { const lines: string[] = []; for (const paragraph of value.replace(/\r/g, '').split('\n')) { let line = ''; for (const char of paragraph) { const next = line + char; if (line && font.widthOfTextAtSize(next, size) > width) { lines.push(line); line = char; } else line = next; } lines.push(line); } return lines; }
function fitPdfFont(value: string, font: PDFFont, item: LabelObject, width: number, height: number) { let size = item.fontSizePt || 12; if (item.textFit !== 'shrink') return size; const minimum = Math.max(4, item.minFontSizePt || 6); while (size > minimum && (font.widthOfTextAtSize(value.replace(/\n/g, ' '), size) > width || (item.type === 'multiline' && wrapPdfText(value, font, size, width).length * size * 1.2 > height))) size -= .25; return Math.max(minimum, size); }
function ellipsizePdfText(value: string, font: PDFFont, size: number, width: number) { if (font.widthOfTextAtSize(value, size) <= width) return value; const chars = [...value]; while (chars.length && font.widthOfTextAtSize(chars.join('') + '…', size) > width) chars.pop(); return chars.join('') + '…'; }
function pdfDash(item: LabelObject) { const pt = 72 / 25.4; const stroke = (item.strokeWidthMm || .3) * pt; return item.strokeStyle === 'dashed' ? [3 * pt, 2 * pt] : item.strokeStyle === 'dotted' ? [Math.max(.1, stroke), Math.max(2, stroke * 2.2)] : undefined; }
function pdfColor(value: string) { const match = /^#([0-9a-f]{6})$/i.exec(value); if (!match) return rgb(0, 0, 0); const number = parseInt(match[1], 16); return rgb(((number >> 16) & 255) / 255, ((number >> 8) & 255) / 255, (number & 255) / 255); }
