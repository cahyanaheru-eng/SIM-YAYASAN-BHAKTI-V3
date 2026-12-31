import React, { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, Loader2 } from 'lucide-react';
import { fetchAuthObjectUrl } from '../lib/api';

interface ProtectedImageProps {
  src?: string | null;
  alt: string;
  className?: string;
  fallback?: React.ReactNode;
}

export function ProtectedImage({ src, alt, className = '', fallback = null }: ProtectedImageProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!src) {
      setObjectUrl(null);
      setFailed(false);
      return;
    }
    let active = true;
    let createdUrl: string | null = null;
    setFailed(false);

    fetchAuthObjectUrl(src)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setObjectUrl(url);
      })
      .catch(() => {
        if (active) {
          setFailed(true);
          setObjectUrl(null);
        }
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [src]);

  if (!src || failed) {
    return <>{fallback}</>;
  }

  if (!objectUrl) {
    return <div className={`bg-slate-100 animate-pulse ${className}`} aria-label={alt} />;
  }

  return <img src={objectUrl} alt={alt} className={className} referrerPolicy="no-referrer" />;
}

interface ProtectedPdfFrameProps {
  src: string | null;
  title: string;
  className?: string;
  iframeRef?: React.RefObject<HTMLIFrameElement | null>;
}

export function ProtectedPdfFrame({ src, title, className = 'w-full h-[640px]', iframeRef }: ProtectedPdfFrameProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!src) {
      setObjectUrl(null);
      setError('');
      setLoading(false);
      return;
    }
    let active = true;
    let createdUrl: string | null = null;
    setLoading(true);
    setError('');
    setObjectUrl(null);

    fetchAuthObjectUrl(src)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setObjectUrl(url);
        setLoading(false);
      })
      .catch((err: any) => {
        if (active) {
          setError(err?.message || 'Gagal memuat pratinjau dokumen PDF.');
          setLoading(false);
        }
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [src]);

  if (!src) return null;

  if (loading) {
    return (
      <div className={`flex flex-col items-center justify-center bg-slate-100 text-slate-600 gap-2 ${className}`}>
        <Loader2 className="w-6 h-6 animate-spin text-emerald-800" />
        <span className="text-xs font-medium">Menyiapkan dokumen PDF terautentikasi...</span>
      </div>
    );
  }

  if (error || !objectUrl) {
    return (
      <div className={`flex flex-col items-center justify-center bg-red-50 text-red-700 p-6 gap-2 ${className}`}>
        <AlertCircle className="w-6 h-6" />
        <span className="text-xs font-semibold text-center">{error || 'Pratinjau dokumen tidak tersedia.'}</span>
      </div>
    );
  }

  return <iframe ref={iframeRef} src={objectUrl} title={title} className={className} />;
}

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Ya, Lanjutkan',
  cancelLabel = 'Batal',
  danger = true,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 no-print">
      <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-md w-full overflow-hidden">
        <div className="p-5 flex items-start gap-3">
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
              danger ? 'bg-red-50 text-red-700 border border-red-200' : 'bg-amber-50 text-amber-700 border border-amber-200'
            }`}
          >
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900">{title}</h3>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">{message}</p>
          </div>
        </div>
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-60"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`px-3.5 py-1.5 text-xs font-semibold text-white rounded-lg disabled:opacity-60 ${
              danger ? 'bg-red-700 hover:bg-red-800' : 'bg-emerald-900 hover:bg-emerald-800'
            }`}
          >
            {busy ? 'Memproses...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
