export type SessionUser = { id: number; username: string; displayName: string; role: 'admin' | 'user'; mustChangePassword: boolean };

export type TemplateSummary = {
  id: number; name: string; widthMm: number; heightMm: number; visibility: 'shared' | 'private';
  ownerUserId: number; ownerName: string; version: number; updatedAt: string; previewDataUrl?: string; defaultPrinterProfileId?: number; locked: boolean; groupId?: number; groupName?: string;
};

export type LabelObjectType = 'text' | 'multiline' | 'barcode' | 'rect' | 'ellipse' | 'line' | 'image';

export type LabelObject = {
  id: string;
  type: LabelObjectType;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  rotation: number;
  text?: string;
  value?: string;
  barcodeFontFamily?: string;
  barcodeFontSizePt?: number;
  barcodeShowText?: boolean;
  barcodeTextGapMm?: number;
  barcodeWidthMode?: 'fixed' | 'expand';
  barcodeExpandDirection?: 'left' | 'right' | 'both';
  fontFamily?: string;
  fontSizePt?: number;
  fontStyle?: string;
  align?: 'left' | 'center' | 'right';
  textFit?: 'none' | 'shrink' | 'wrap' | 'ellipsis';
  textAutoSize?: 'fixed' | 'width' | 'height' | 'both';
  minFontSizePt?: number;
  textBackground?: string;
  textPaddingMm?: number;
  fill?: string;
  lastFill?: string;
  stroke?: string;
  strokeWidthMm?: number;
  strokeStyle?: 'solid' | 'dashed' | 'dotted';
  dataUrl?: string;
  pdfAssetId?: string;
  originalWidthMm?: number;
  originalHeightMm?: number;
  keepAspectRatio?: boolean;
  locked?: boolean;
  opacity?: number;
};

export type LabelDocument = { schemaVersion: 1; objects: LabelObject[] };

export type TemplateRecord = TemplateSummary & { contentJson: string; createdAt: string };
export type TemplateGroup = { id: number; name: string; parentId?: number; sortOrder: number };

export type PrinterProfile = {
  id: number; name: string; printerName: string; paperName: string; scaleMode: 'noscale' | 'fit' | 'shrink';
  orientation: 'auto' | 'portrait' | 'landscape'; centered: boolean; monochrome: boolean;
  defaultCopies: number; extraSettings: string; enabled: boolean; updatedAt: string;
};

export type InstalledPaper = { name: string; widthMm: number; heightMm: number };
export type InstalledPrinter = { name: string; paperNames: string[]; papers: InstalledPaper[] };

export type UserRecord = {
  id: number; username: string; displayName: string; role: 'admin' | 'user'; status: 'active' | 'disabled';
  mustChangePassword: boolean; createdAt: string; lastLoginAt?: string;
};

export type PrintJob = { id: number; templateName?: string; printerName: string; userName: string; copies: number; status: string; exitCode?: number; error?: string; createdAt: string; completedAt?: string };
export type WindowsPrintJob = { printerName: string; jobId: number; documentName: string; userName: string; status: string; submitted: string; pages?: number; size?: number };
export type IntegrationClient = { id: number; name: string; enabled: boolean; createdByUserId: number; createdAt: string };
export type WarehousePrintRoute = { id: number; channelCode: string; warehouseCode: string; templateId: number; printerProfileId: number; enabled: boolean; createdAt: string };

export const emptyDocument = (): LabelDocument => ({ schemaVersion: 1, objects: [] });
