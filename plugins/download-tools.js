import { execFile } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const legacyDir = path.join(__dirname, '..', 'legacy');
const timeout = 55_000;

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

function runLegacy(file, input) {
    return new Promise((resolve, reject) => {
        execFile(process.execPath, [path.join(legacyDir, file), input], {
            timeout,
            maxBuffer: 5 * 1024 * 1024,
            windowsHide: true
        }, (error, stdout, stderr) => {
            if (error) {
                const detail = stderr.trim() || stdout.trim() || error.message;
                reject(new Error(detail.slice(0, 500)));
                return;
            }

            const output = stdout.trim();
            try {
                resolve(JSON.parse(output));
            } catch {
                resolve({ output });
            }
        });
    });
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
            res.status(500).json({ creator: 'API KENNX', success: false, source: file, error: error.message });
        }
    }
}));
