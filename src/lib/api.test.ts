import test from 'node:test';
import assert from 'node:assert/strict';
import { apiFetch, apiFetchBlob, setAuthToken, uploadExcelFile, uploadFile } from './api';

test('apiFetch rejects HTML 200 responses with a clear non-SyntaxError message', async () => {
  const originalFetch = globalThis.fetch;
  setAuthToken('dummy-token');
  globalThis.fetch = async () =>
    new Response('<!doctype html><html><body>SPA Fallback</body></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  try {
    await assert.rejects(
      () => apiFetch('/api/ustadz/excel-export'),
      (err: any) =>
        err instanceof Error &&
        !(err instanceof SyntaxError) &&
        /HTML/i.test(err.message)
    );
  } finally {
    globalThis.fetch = originalFetch;
    setAuthToken(null);
  }
});

test('apiFetch rejects HTML 404/500 responses cleanly without SyntaxError', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response('<!doctype html><html><body>Not Found</body></html>', {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  try {
    await assert.rejects(
      () => apiFetch('/api/nonexistent'),
      (err: any) =>
        err instanceof Error &&
        !(err instanceof SyntaxError) &&
        /404/.test(err.message)
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('apiFetchBlob rejects HTML content-type and HTML body payloads', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response('<!doctype html><html><body>Fallback</body></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  try {
    await assert.rejects(
      () => apiFetchBlob('/api/ustadz/excel-export'),
      (err: any) => err instanceof Error && /HTML/i.test(err.message)
    );

    globalThis.fetch = async () =>
      new Response('<!doctype html><html><body>Mislabelled</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
    await assert.rejects(
      () => apiFetchBlob('/api/ustadz/excel-export'),
      (err: any) => err instanceof Error && /HTML/i.test(err.message)
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('apiFetchBlob accepts valid xlsx payload and extracts filename', async () => {
  const originalFetch = globalThis.fetch;
  const xlsxMock = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
  globalThis.fetch = async () =>
    new Response(xlsxMock, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="guru_export.xlsx"',
      },
    });
  try {
    const result = await apiFetchBlob('/api/ustadz/excel-export');
    assert.equal(result.filename, 'guru_export.xlsx');
    assert.equal(result.blob.size, xlsxMock.length);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('uploadExcelFile and uploadFile reject HTML error responses cleanly', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response('<!doctype html><html><body>Unexpected HTML</body></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html' },
    });
  const file = new File(['abc'], 'guru.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  try {
    await assert.rejects(
      () => uploadExcelFile('/api/ustadz/excel-import', file),
      (err: any) => err instanceof Error && !(err instanceof SyntaxError) && /HTML/i.test(err.message)
    );
    await assert.rejects(
      () => uploadFile(file),
      (err: any) => err instanceof Error && !(err instanceof SyntaxError) && /HTML/i.test(err.message)
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('apiFetch retries transient Failed to fetch on GET and recovers', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) {
      throw new TypeError('Failed to fetch');
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    const res = await apiFetch<{ ok: boolean }>('/api/health');
    assert.equal(res.ok, true);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('apiFetch retries transient HTML 200 on GET and recovers', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) {
      return new Response('<!doctype html><html><body>Warming up</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    return new Response(JSON.stringify({ recovered: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    const res = await apiFetch<{ recovered: boolean }>('/api/jenjang');
    assert.equal(res.recovered, true);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('apiFetch maps persistent Failed to fetch to a friendly error and does not retry POST', async () => {
  const originalFetch = globalThis.fetch;
  let getCalls = 0;
  globalThis.fetch = async () => {
    getCalls += 1;
    throw new TypeError('Failed to fetch');
  };
  try {
    await assert.rejects(
      () => apiFetch('/api/health'),
      (err: any) => err instanceof Error && /Gagal terhubung ke server/i.test(err.message)
    );
    assert.equal(getCalls, 3);

    let postCalls = 0;
    globalThis.fetch = async () => {
      postCalls += 1;
      throw new TypeError('Failed to fetch');
    };
    await assert.rejects(
      () => apiFetch('/api/transaksi', { method: 'POST', body: '{}' }),
      (err: any) => err instanceof Error && /Gagal terhubung ke server/i.test(err.message)
    );
    assert.equal(postCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

