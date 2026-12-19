import { execFile } from 'child_process';
import path from 'path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, realpath, rm, stat } from 'node:fs/promises';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const legacyDir = path.join(__dirname, '..', 'legacy');
const timeout = 55_000;
const downloadRoot = path.join(os.tmpdir(), 'api-kennx-downloads');
const downloads = new Map();
let activeProcesses = 0;

const reapDownloads = setInterval(async () => {
    for (const [token, record] of downloads) {
        if (record.expiresAt > Date.now()) continue;
        downloads.delete(token);
        await rm(record.directory, { recursive: true, force: true }).catch(() => {});
    }
}, 60_000);
reapDownloads.unref();

const tools = [
    ['animebypas', 'Anime Bypass', 'animebypas.mjs', 'Gateway URL anime'],
    ['animed', 'Anime Download', 'animed.mjs', 'URL anime'],
    ['animes', 'Anime Search', 'animes.mjs', 'Judul anime'],
    ['dm3', 'DM3 Downloader', 'dm3.mjs', 'URL atau kata kunci'],
    ['fbdl2', 'Facebook Downloader', 'fbdl2.mjs', 'URL Facebook'],
    ['kingbokep', 'KingBokep Scraper', 'kingbokep.mjs', 'URL halaman'],
    ['pormat', 'YouTube Info', 'pormat.mjs', 'URL YouTube'],
    ['scrape', 'Video Page Scraper', 'scrape.mjs', 'URL halaman'],
    ['tiktokcli', 'TikTok CLI Downloader', 'tiktokcli.mjs', 'URL TikTok'],
    ['tiktokdl', 'TikTok Downloader V2', 'tiktokdl.mjs', 'URL TikTok'],
    ['ttdl', 'TikTok Downloader', 'ttdl.mjs', 'URL TikTok'],
    ['ttdl2', 'TikTok Downloader V3', 'ttdl2.mjs', 'URL TikTok'],
    ['ttstalk', 'TikTok Profile', 'ttstalk.mjs', 'Username atau URL TikTok'],
    ['xnxx', 'XNXX Video', 'xnxx.mjs', 'ID atau URL video'],
    ['xnxxs', 'XNXX Search', 'xnxxs.mjs', 'Kata kunci'],
    ['ytdl', 'YouTube Downloader', 'ytdl.mjs', 'URL YouTube'],
    ['ytdlp', 'YouTube Downloader Pro', 'ytdlp.mjs', 'URL YouTube'],
    ['ytmp3', 'YouTube MP3', 'ytmp3.mjs', 'URL atau pencarian YouTube'],
    ['ytmp4', 'YouTube MP4', 'ytmp4.mjs', 'URL YouTube'],
    ['ytmp4dl', 'YouTube MP4 Download', 'ytmp4dl.mjs', 'URL YouTube']
];

async function runLegacy(file, input) {
    if (activeProcesses >= 4) throw Object.assign(new Error('Server sedang sibuk. Coba kembali sebentar lagi.'), { status: 503 });
    activeProcesses++;
    let directory;
    try {
        await mkdir(downloadRoot, { recursive: true });
        directory = await mkdtemp(path.join(downloadRoot, 'request-'));
    } catch (error) {
        activeProcesses--;
        throw error;
    }
    return new Promise((resolve, reject) => {
        execFile(process.execPath, [path.join(legacyDir, file), input], {
            cwd: directory,
            timeout,
            maxBuffer: 5 * 1024 * 1024,
            windowsHide: true
        }, (error, stdout, stderr) => {
            if (error) {
                const detail = stderr.trim() || stdout.trim() || error.message;
                void rm(directory, { recursive: true, force: true }).then(() => reject(new Error(detail.slice(0, 500))));
                return;
            }

            const output = stdout.trim();
            let data;
            try { data = parseOutput(output); } catch { data = { output: output.replaceAll(directory, '[sementara]') }; }
            const linkedFiles = new Set();
            void linkFiles(data, directory, linkedFiles).then(async () => {
                const artifacts = await collectArtifacts(directory, linkedFiles);
                if (artifacts.length && data && typeof data === 'object' && !Array.isArray(data)) data.downloads = artifacts;
                if (!linkedFiles.size) await rm(directory, { recursive: true, force: true });
                resolve(data);
            }).catch(async (linkError) => {
                await rm(directory, { recursive: true, force: true });
                reject(linkError);
            });
        });
    }).finally(() => { activeProcesses--; });
}

function parseOutput(output) {
    const candidates = [...output.matchAll(/(?:^|\n)\s*\{/g)];
    for (const candidate of candidates.reverse()) {
        try { return JSON.parse(output.slice(candidate.index + candidate[0].indexOf('{'))); } catch { continue; }
    }
    if (!output) return { output: '' };
    return { output };
}

async function collectArtifacts(directory, linkedFiles) {
    const artifacts = [];
    async function visit(folder) {
        for (const entry of await readdir(folder, { withFileTypes: true })) {
            const filename = path.join(folder, entry.name);
            if (entry.isDirectory()) {
                await visit(filename);
                continue;
            }
            if (!/\.(?:mp4|m4a|mp3|webm|mkv|ts|mov|jpg|jpeg|png|gif)$/i.test(entry.name)) continue;
            const token = randomUUID().replaceAll('-', '');
            downloads.set(token, { directory, filename, expiresAt: Date.now() + 4 * 60 * 60 * 1000 });
            linkedFiles.add(token);
            artifacts.push({ filename: entry.name, bytes: (await stat(filename)).size, download_url: `/api/files/${token}` });
        }
    }
    await visit(directory);
    return artifacts;
}

async function linkFiles(value, directory, linkedFiles, parent, key) {
    if (Array.isArray(value)) {
        for (let index = 0; index < value.length; index++) await linkFiles(value[index], directory, linkedFiles, value, String(index));
        return;
    }
    if (!value || typeof value !== 'object') {
        if (typeof value !== 'string' || typeof key !== 'string' || !/(?:^path$|_file$|_path$)/i.test(key) || !path.isAbsolute(value)) return;
        let filename;
        try { filename = await realpath(value); } catch { return; }
        if (!filename.startsWith(directory + path.sep) || !(await stat(filename)).isFile()) return;
        const token = randomUUID().replaceAll('-', '');
        const field = key === 'path' ? 'download_url' : key.replace(/_file$/i, '_download_url').replace(/_path$/i, '_download_url');
        delete parent[key];
        parent[field] = `/api/files/${token}`;
        downloads.set(token, { directory, filename, expiresAt: Date.now() + 4 * 60 * 60 * 1000 });
        linkedFiles.add(token);
        return;
    }
    for (const [childKey, childValue] of Object.entries(value)) {
        await linkFiles(childValue, directory, linkedFiles, value, childKey);
    }
}

export async function serveDownload(req, res) {
    const record = downloads.get(req.params.token);
    if (!record || record.expiresAt <= Date.now()) {
        return res.status(404).json({ creator: 'API KENNX', success: false, error: 'File tidak ditemukan atau tautannya sudah kedaluwarsa.' });
    }
    try {
        const filename = await realpath(record.filename);
        if (!filename.startsWith(record.directory + path.sep) || !(await stat(filename)).isFile()) {
            return res.status(404).json({ creator: 'API KENNX', success: false, error: 'File tidak ditemukan.' });
        }
        return res.download(filename, path.basename(filename), (error) => {
            if (error && !res.headersSent) res.status(500).json({ creator: 'API KENNX', success: false, error: 'Gagal mengunduh file.' });
        });
    } catch {
        downloads.delete(req.params.token);
        await rm(record.directory, { recursive: true, force: true }).catch(() => {});
        return res.status(404).json({ creator: 'API KENNX', success: false, error: 'File tidak ditemukan.' });
    }
}

export default tools.map(([id, name, file, label]) => ({
    meta: {
        id: `download-${id}`,
        name,
        path: `/api/tools/${id}`,
        method: 'GET',
        category: 'Imported Tools',
        desc: `Fitur yang diadaptasi dari ${file}.`,
        params: [{ key: 'input', label, placeholder: label }]
    },
    handler: async (req, res) => {
        const input = String(req.query.input || '').trim();
        if (!input) return res.status(400).json({ creator: 'API KENNX', success: false, error: 'Parameter "input" wajib diisi.' });

        try {
            const data = await runLegacy(file, input);
            res.json({ creator: 'API KENNX', success: true, source: file, data });
        } catch (error) {
            res.status(error.status || 500).json({ creator: 'API KENNX', success: false, source: file, error: error.message });
        }
    }
}));
