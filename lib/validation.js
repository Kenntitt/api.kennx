import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

const privateNetwork = new BlockList();
for (const [subnet, prefix, family] of [
    ['0.0.0.0', 8, 'ipv4'], ['10.0.0.0', 8, 'ipv4'], ['100.64.0.0', 10, 'ipv4'],
    ['127.0.0.0', 8, 'ipv4'], ['169.254.0.0', 16, 'ipv4'], ['172.16.0.0', 12, 'ipv4'],
    ['192.0.0.0', 24, 'ipv4'], ['192.0.2.0', 24, 'ipv4'], ['192.88.99.0', 24, 'ipv4'],
    ['192.168.0.0', 16, 'ipv4'], ['198.18.0.0', 15, 'ipv4'], ['198.51.100.0', 24, 'ipv4'],
    ['203.0.113.0', 24, 'ipv4'], ['224.0.0.0', 4, 'ipv4'], ['240.0.0.0', 4, 'ipv4'],
    ['::', 128, 'ipv6'], ['::1', 128, 'ipv6'], ['::ffff:0:0', 96, 'ipv6'],
    ['64:ff9b:1::', 48, 'ipv6'], ['100::', 64, 'ipv6'], ['2001:db8::', 32, 'ipv6'],
    ['fc00::', 7, 'ipv6'], ['fe80::', 10, 'ipv6'], ['ff00::', 8, 'ipv6']
]) privateNetwork.addSubnet(subnet, prefix, family);

export function badRequest(message) {
    return Object.assign(new Error(message), { status: 400 });
}

export function validateRequest(req, meta) {
    const input = meta.method === 'GET' ? req.query : req.body;
    if (input !== undefined && (input === null || typeof input !== 'object' || Array.isArray(input))) {
        throw badRequest('Parameter harus berupa objek.');
    }
    for (const [key, value] of Object.entries(input || {})) {
        if (typeof value !== 'string' || value.length > 8192 || value.includes('\0')) {
            throw badRequest(`Parameter "${key}" harus berupa teks maksimal 8192 karakter.`);
        }
    }
    for (const param of meta.params) {
        const value = input?.[param.key];
        if (param.required === true && (!value || !value.trim())) {
            throw badRequest(`Parameter "${param.key}" wajib diisi.`);
        }
        if (value && param.type === 'number' && (!Number.isFinite(Number(value)) || Number(value) < (param.min ?? -Infinity) || Number(value) > (param.max ?? Infinity))) {
            throw badRequest(`Parameter "${param.key}" harus berupa angka dalam rentang yang valid.`);
        }
        if (value && param.type === 'url') httpUrl(value);
        if (value && param.type === 'tiktok-url' && !isTikTokUrl(value)) throw badRequest('Gunakan URL TikTok yang valid.');
    }
}

function isTikTokUrl(value) {
    const url = httpUrl(value);
    return url.hostname === 'tiktok.com' || url.hostname.endsWith('.tiktok.com');
}

export function httpUrl(value) {
    let url;
    try { url = new URL(value); } catch { throw badRequest('URL tidak valid.'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        throw badRequest('URL harus menggunakan HTTP/HTTPS tanpa kredensial.');
    }
    return url;
}

export async function assertPublicUrl(value) {
    const url = httpUrl(value);
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const family = isIP(hostname);
    let addresses;
    try {
        addresses = family ? [{ address: hostname, family }] : await lookup(hostname, { all: true, verbatim: true });
    } catch {
        throw badRequest('Nama host gambar tidak dapat ditemukan.');
    }
    if (!addresses.length || addresses.some(({ address, family: version }) => privateNetwork.check(address, version === 6 ? 'ipv6' : 'ipv4'))) {
        throw badRequest('URL gambar tidak boleh mengarah ke alamat jaringan privat.');
    }
    return url;
}

export function tiktokUrl(value) {
    const url = httpUrl(value);
    if (url.hostname !== 'tiktok.com' && !url.hostname.endsWith('.tiktok.com')) {
        throw badRequest('Gunakan URL TikTok yang valid.');
    }
    return url.href;
}
