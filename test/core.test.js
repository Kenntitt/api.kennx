import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { assertPublicUrl, badRequest, httpUrl, validateRequest } from '../lib/validation.js';

const { default: app } = await import('../index.js');
let server;
let baseUrl;

before(async () => {
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
        server.once('listening', resolve);
        server.once('error', reject);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    if (server?.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});

test('validates route parameters and rejects missing required input', () => {
    const meta = { method: 'GET', params: [{ key: 'q', required: true }] };
    assert.throws(() => validateRequest({ query: {} }, meta), { status: 400 });
    assert.doesNotThrow(() => validateRequest({ query: { q: 'test' } }, meta));
});

test('rejects malformed URLs, credentials, and private network destinations', async () => {
    assert.throws(() => httpUrl('javascript:alert(1)'), { status: 400 });
    assert.throws(() => httpUrl('https://user:pass@example.com'), { status: 400 });
    for (const address of ['127.0.0.1', '192.168.1.1', '[::1]']) {
        await assert.rejects(assertPublicUrl(`http://${address}/image.png`), { status: 400 });
    }
});

test('serves health and lists registered API routes', async () => {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    const listing = await fetch(`${baseUrl}/api/list`);
    const body = await listing.json();
    assert.equal(listing.status, 200);
    assert.ok(body.total >= 25);
    assert.equal(new Set(body.data.map(route => route.id)).size, body.total);
});

test('serves the dashboard and its API metadata', async () => {
    const dashboard = await fetch(baseUrl);
    assert.equal(dashboard.status, 200);
    assert.match(dashboard.headers.get('content-type'), /text\/html/);
    assert.match(await dashboard.text(), /API KENNX/);
});

test('validates QR parameters and produces an encoded image URL', async () => {
    const missing = await fetch(`${baseUrl}/api/qr`);
    assert.equal(missing.status, 400);
    const valid = await fetch(`${baseUrl}/api/qr?text=${encodeURIComponent('https://example.com/?a=1&b=2')}`);
    const body = await valid.json();
    assert.equal(valid.status, 200);
    assert.equal(body.data.text, 'https://example.com/?a=1&b=2');
    assert.ok(body.data.image.includes('data=https%3A%2F%2Fexample.com'));
});

test('rejects malformed TikTok URLs and JSON payloads', async () => {
    const invalidUrl = await fetch(`${baseUrl}/api/download/tiktok`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: 'https://example.com/video' })
    });
    assert.equal(invalidUrl.status, 400);
    const malformedJson = await fetch(`${baseUrl}/api/download/tiktok`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{'
    });
    assert.equal(malformedJson.status, 400);
    assert.equal((await malformedJson.json()).error, 'Body JSON tidak valid.');
});

test('returns JSON 404s and limits oversized request bodies', async () => {
    const missing = await fetch(`${baseUrl}/not-an-endpoint`);
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).success, false);
    const oversized = await fetch(`${baseUrl}/api/download/tiktok`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: `https://www.tiktok.com/${'a'.repeat(70 * 1024)}` })
    });
    assert.equal(oversized.status, 413);
});

test('validates numeric bounds and rejects array-valued query parameters', async () => {
    const meta = { method: 'GET', params: [{ key: 'battery', type: 'number', min: 0, max: 100 }] };
    assert.doesNotThrow(() => validateRequest({ query: { battery: '0' } }, meta));
    assert.throws(() => validateRequest({ query: { battery: '101' } }, meta), { status: 400 });
    const repeated = await fetch(`${baseUrl}/api/qr?text=first&text=second`);
    assert.equal(repeated.status, 400);
});

test('rejects inaccessible temporary download links safely', async () => {
    const response = await fetch(`${baseUrl}/api/files/${'a'.repeat(32)}`);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).success, false);
});
