let authToken: string | null = null;
let currentJenjangId: number = 1;
let onUnauthorizedCb: (() => void) | null = null;

let currentTahun: number = (() => {
  try {
    const saved = Number(typeof window !== 'undefined' ? window.localStorage.getItem('spj_active_tahun') : 0);
    return Number.isFinite(saved) && saved >= 2020 ? saved : 2026;
  } catch {
    return 2026;
  }
})();

let currentSemester: 'GANJIL' | 'GENAP' = (() => {
  try {
    const saved = String(typeof window !== 'undefined' ? window.localStorage.getItem('spj_active_semester') : '').toUpperCase();
    return saved === 'GENAP' ? 'GENAP' : 'GANJIL';
  } catch {
    return 'GANJIL';
  }
})();

export function setAuthToken(token: string | null) {
  authToken = token && token.trim() ? token.trim() : null;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function clearAuthToken() {
  authToken = null;
}

export function setOnUnauthorized(cb: (() => void) | null) {
  onUnauthorizedCb = cb;
}

export function setApiJenjangId(id: number) {
  currentJenjangId = id > 0 ? id : 1;
}

export function getApiJenjangId(): number {
  return currentJenjangId;
}

export function setApiTahun(tahun: number) {
  if (Number.isFinite(tahun) && tahun >= 2020 && tahun <= 2100) {
    currentTahun = Math.floor(tahun);
  }
}

export function getApiTahun(): number {
  return currentTahun;
}

export function setApiSemester(semester: 'GANJIL' | 'GENAP') {
  currentSemester = semester === 'GENAP' ? 'GENAP' : 'GANJIL';
}

export function getApiSemester(): 'GANJIL' | 'GENAP' {
  return currentSemester;
}

export function withJenjang(url: string): string {
  let out = url;
  if (!/[?&]jenjangId=/.test(out)) {
    out += `${out.includes('?') ? '&' : '?'}jenjangId=${currentJenjangId}`;
  }
  if (!/[?&]tahun=/.test(out)) {
    out += `${out.includes('?') ? '&' : '?'}tahun=${currentTahun}`;
  }
  if (!/[?&]semester=/.test(out)) {
    out += `${out.includes('?') ? '&' : '?'}semester=${currentSemester}`;
  }
  return out;
}

function buildAuthHeaders(extra?: Record<string, string>, skipContentType = false): Record<string, string> {
  const headers: Record<string, string> = {
    ...(extra || {}),
  };
  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }
  headers['x-jenjang-id'] = String(currentJenjangId);
  headers['x-tahun-anggaran'] = String(currentTahun);
  headers['x-semester'] = currentSemester;
  if (!skipContentType && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

function handleUnauthorizedIfNeeded(status: number) {
  if (status === 401 && authToken && onUnauthorizedCb) {
    authToken = null;
    onUnauthorizedCb();
  }
}

function isIdempotentMethod(method?: string): boolean {
  const m = String(method || 'GET').toUpperCase();
  return m === 'GET' || m === 'HEAD';
}

function isAbortError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError');
}

function isTransientNetworkError(err: unknown): boolean {
  if (isAbortError(err)) return false;
  const msg = String((err as { message?: string } | null)?.message || err || '');
  return /failed to fetch|networkerror|load failed|network request failed/i.test(msg);
}

function isHtmlPayload(contentType: string, text: string): boolean {
  const trimmed = text.trim();
  return (
    contentType.toLowerCase().includes('text/html') ||
    /^<!doctype\b/i.test(trimmed) ||
    /^<html\b/i.test(trimmed)
  );
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const NETWORK_ERROR_MSG =
  'Gagal terhubung ke server. Pastikan server berjalan normal atau muat ulang halaman.';

async function fetchWithTransientRetry(url: string, options: RequestInit, headers: Record<string, string>): Promise<Response> {
  const canRetry = isIdempotentMethod(options.method);
  const backoffs = canRetry ? [300, 700] : [];
  let lastErr: unknown;
  for (let attempt = 0; attempt <= backoffs.length; attempt++) {
    try {
      return await fetch(url, { ...options, headers });
    } catch (err) {
      lastErr = err;
      if (!isTransientNetworkError(err)) {
        throw err;
      }
      if (attempt < backoffs.length) {
        await waitMs(backoffs[attempt]);
        continue;
      }
      throw new Error(NETWORK_ERROR_MSG);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(NETWORK_ERROR_MSG);
}

async function parseJsonSafe<T = any>(res: Response, fallbackMsg = 'Respons server bukan JSON yang valid.'): Promise<T> {
  const ct = (res.headers.get('Content-Type') || '').toLowerCase();
  const rawText = await res.text();
  const trimmed = rawText.trim();
  if (isHtmlPayload(ct, trimmed)) {
    throw new Error('Server mengembalikan halaman HTML bukan data JSON. Pastikan server berjalan normal atau muat ulang halaman.');
  }
  if (!trimmed) {
    return {} as T;
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(fallbackMsg);
  }
}

async function extractErrorMessage(res: Response, defaultMsg: string): Promise<{ message: string; data?: any }> {
  const ct = (res.headers.get('Content-Type') || '').toLowerCase();
  const rawText = await res.text().catch(() => '');
  const trimmed = rawText.trim();
  if (!trimmed) return { message: defaultMsg };
  if (isHtmlPayload(ct, trimmed)) {
    return {
      message: `${defaultMsg} (Endpoint API tidak merespons JSON — kemungkinan rute server belum tersedia).`,
    };
  }
  try {
    const data = JSON.parse(trimmed);
    if (data?.error && typeof data.error === 'string') {
      return { message: data.error, data };
    }
    return { message: defaultMsg, data };
  } catch {
    return { message: defaultMsg };
  }
}

export async function apiFetch<T = any>(url: string, options: RequestInit = {}): Promise<T> {
  const isFormData = options.body instanceof FormData;
  const headers = buildAuthHeaders(options.headers as Record<string, string> | undefined, isFormData);
  if (!headers['Accept']) {
    headers['Accept'] = 'application/json';
  }
  const canRetryHtml = isIdempotentMethod(options.method);
  const maxHtmlAttempts = canRetryHtml ? 2 : 1;

  for (let htmlAttempt = 0; htmlAttempt < maxHtmlAttempts; htmlAttempt++) {
    const res = await fetchWithTransientRetry(url, options, headers);
    if (!res.ok) {
      handleUnauthorizedIfNeeded(res.status);
      const { message, data } = await extractErrorMessage(res, `Permintaan gagal (${res.status})`);
      const err: any = new Error(message);
      if (data) err.data = data;
      throw err;
    }
    const ct = (res.headers.get('Content-Type') || '').toLowerCase();
    const rawText = await res.text();
    const trimmed = rawText.trim();
    if (isHtmlPayload(ct, trimmed)) {
      if (htmlAttempt + 1 < maxHtmlAttempts) {
        await waitMs(300);
        continue;
      }
      throw new Error('Server mengembalikan halaman HTML bukan data JSON. Pastikan server berjalan normal atau muat ulang halaman.');
    }
    if (!trimmed) {
      return {} as T;
    }
    try {
      return JSON.parse(trimmed) as T;
    } catch {
      throw new Error('Format respons server tidak valid (bukan JSON).');
    }
  }
  throw new Error('Server mengembalikan halaman HTML bukan data JSON. Pastikan server berjalan normal atau muat ulang halaman.');
}

export async function apiFetchBlob(url: string, options: RequestInit = {}): Promise<{ blob: Blob; filename?: string; contentType?: string }> {
  const isFormData = options.body instanceof FormData;
  const headers = buildAuthHeaders(options.headers as Record<string, string> | undefined, isFormData || !options.body);
  const canRetryHtml = isIdempotentMethod(options.method);
  const maxHtmlAttempts = canRetryHtml ? 2 : 1;

  for (let htmlAttempt = 0; htmlAttempt < maxHtmlAttempts; htmlAttempt++) {
    const res = await fetchWithTransientRetry(url, options, headers);
    if (!res.ok) {
      handleUnauthorizedIfNeeded(res.status);
      const { message } = await extractErrorMessage(res, `Gagal mengunduh berkas (${res.status})`);
      throw new Error(message);
    }
    const contentType = (res.headers.get('Content-Type') || '').toLowerCase();
    if (contentType.includes('text/html')) {
      if (htmlAttempt + 1 < maxHtmlAttempts) {
        await waitMs(300);
        continue;
      }
      throw new Error('Server mengembalikan halaman HTML bukan berkas unduhan. Muat ulang aplikasi atau periksa endpoint unduhan.');
    }
    const cd = res.headers.get('Content-Disposition') || '';
    let filename: string | undefined;
    const utf8Match = cd.match(/filename\*=UTF-8''([^;\n]+)/i);
    const plainMatch = cd.match(/filename="?([^";\n]+)"?/i);
    if (utf8Match?.[1]) {
      try {
        filename = decodeURIComponent(utf8Match[1]);
      } catch {
        filename = utf8Match[1];
      }
    } else if (plainMatch?.[1]) {
      filename = plainMatch[1];
    }
    const blob = await res.blob();
    if (blob.size > 0) {
      const head = (await blob.slice(0, 64).text()).trim();
      if (/^<!doctype\b/i.test(head) || /^<html\b/i.test(head)) {
        if (htmlAttempt + 1 < maxHtmlAttempts) {
          await waitMs(300);
          continue;
        }
        throw new Error('Berkas unduhan tidak valid (server mengembalikan HTML). Muat ulang halaman atau hubungi administrator.');
      }
    }
    return { blob, filename, contentType: res.headers.get('Content-Type') || undefined };
  }
  throw new Error('Server mengembalikan halaman HTML bukan berkas unduhan. Muat ulang aplikasi atau periksa endpoint unduhan.');
}

export async function downloadAuthFile(url: string, fallbackFilename = 'dokumen', options: RequestInit = {}): Promise<void> {
  const { blob, filename } = await apiFetchBlob(url, options);
  const objectUrl = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = filename || fallbackFilename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  }
}

export async function fetchAuthObjectUrl(url: string, options: RequestInit = {}): Promise<string> {
  const { blob } = await apiFetchBlob(url, options);
  return URL.createObjectURL(blob);
}

export async function uploadFile(file: File, folder = 'bukti_transaksi') {
  const fd = new FormData();
  fd.append('file', file);
  const headers = buildAuthHeaders(undefined, true);
  let res: Response;
  try {
    res = await fetch(`/api/upload?folder=${encodeURIComponent(folder)}`, {
      method: 'POST',
      headers,
      body: fd,
    });
  } catch (err) {
    if (isTransientNetworkError(err)) {
      throw new Error('Gagal terhubung ke server saat mengunggah file. Pastikan server aktif, lalu coba kembali.');
    }
    throw err;
  }
  if (!res.ok) {
    handleUnauthorizedIfNeeded(res.status);
    const { message } = await extractErrorMessage(res, 'Gagal mengunggah file');
    throw new Error(message);
  }
  return parseJsonSafe<{ nama_file: string; lokasi_file: string; url: string }>(res, 'Respons unggah file bukan JSON yang valid.');
}

export async function uploadYayasanFile(
  file: File,
  params?: { sub?: string; kategori?: string; jenjangId?: number | null }
) {
  const fd = new FormData();
  fd.append('file', file);
  const qs = new URLSearchParams();
  if (params?.sub) qs.set('sub', params.sub);
  if (params?.kategori) qs.set('kategori', params.kategori);
  if (params?.jenjangId) qs.set('jenjangId', String(params.jenjangId));
  return apiFetch<{ nama_file: string; lokasi_file: string; ukuran_bytes: number; url: string }>(
    `/api/yayasan/upload?${qs.toString()}`,
    {
      method: 'POST',
      body: fd,
    }
  );
}

export async function uploadExcelFile<
  T = {
    imported: number;
    updated: number;
    skipped: number;
    createdClasses?: string[];
    sheetsProcessed?: Array<{ name: string; imported: number; updated: number; skipped: number }>;
    errors: string[];
  },
>(url: string, file: File): Promise<T> {
  let bufferedBlob: Blob;
  try {
    const ab = await file.arrayBuffer();
    bufferedBlob = new Blob([ab], {
      type: file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
  } catch {
    throw new Error(
      'File Excel tidak dapat dibaca (kemungkinan file baru diubah/disimpan ulang di Excel). Simpan file lalu pilih ulang file tersebut.'
    );
  }

  const fd = new FormData();
  fd.append('file', bufferedBlob, file.name || 'import.xlsx');
  const headers = buildAuthHeaders(undefined, true);
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      body: fd,
    });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (/failed to fetch|networkerror|load failed/i.test(msg)) {
      throw new Error(
        'Gagal terhubung ke server saat mengunggah file Excel. Pastikan server aktif, sesi login masih berlaku, lalu coba kembali.'
      );
    }
    throw err;
  }
  if (!res.ok) {
    handleUnauthorizedIfNeeded(res.status);
    const { message } = await extractErrorMessage(res, 'Gagal mengimpor file Excel (.xlsx)');
    throw new Error(message);
  }
  return parseJsonSafe<T>(res, 'Respons impor Excel bukan JSON yang valid.');
}
