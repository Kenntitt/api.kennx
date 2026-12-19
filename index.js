import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { validateRequest } from './lib/validation.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable('x-powered-by');
app.set('query parser', 'simple');
app.use(cors());
app.use(express.json({ limit: '64kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const apiList = [];
const pluginsDir = path.join(__dirname, 'plugins');
const pluginErrors = [];
const registeredIds = new Set();
const registeredRoutes = new Set();
let serveDownload;

async function loadPlugins() {
    try {
        const files = fs.readdirSync(pluginsDir).sort();
        
        for (const file of files) {
            if (file.endsWith('.js')) {
              try {
                const pluginPath = pathToFileURL(path.join(pluginsDir, file)).href;
                const plugin = await import(pluginPath);
                if (typeof plugin.serveDownload === 'function') serveDownload = plugin.serveDownload;
                const pluginData = Array.isArray(plugin.default) ? plugin.default : [plugin.default];

                for (const item of pluginData) {
                    if (!item?.meta || typeof item.handler !== 'function') throw new Error('Plugin tidak valid.');
                    const meta = { ...item.meta, method: item.meta.method?.toUpperCase(), params: item.meta.params || [] };
                    const routeKey = `${meta.method} ${meta.path}`;
                    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(meta.method) || !meta.path?.startsWith('/api/') || !meta.id || !Array.isArray(meta.params)) {
                        throw new Error('Metadata plugin tidak valid.');
                    }
                    if (registeredIds.has(meta.id) || registeredRoutes.has(routeKey)) throw new Error('ID atau route plugin duplikat.');
                    registeredIds.add(meta.id);
                    registeredRoutes.add(routeKey);
                    app[meta.method.toLowerCase()](meta.path, (req, res, next) => {
                        Promise.resolve().then(() => {
                            validateRequest(req, meta);
                            return item.handler(req, res);
                        }).catch(next);
                    });
                    apiList.push(meta);
                        console.log(`✅ Loaded: ${item.meta.name}`);
                }
              } catch (error) {
                pluginErrors.push(file);
                console.error(`❌ Gagal load plugin ${file}:`, error.message);
              }
            }
        }
    } catch (error) {
        pluginErrors.push('plugins');
        console.error("❌ Gagal load plugins:", error);
    }
}

await loadPlugins();

app.get('/api/list', (req, res) => {
    res.json({ creator: 'API KENNX', success: true, total: apiList.length, data: apiList });
});

app.get('/api/health', (req, res) => {
    res.status(pluginErrors.length ? 503 : 200).json({ creator: 'API KENNX', success: pluginErrors.length === 0, total: apiList.length, failedPlugins: pluginErrors });
});

app.get('/api/files/:token', (req, res, next) => {
    if (!/^[a-f0-9]{32}$/.test(req.params.token) || !serveDownload) {
        return res.status(404).json({ creator: 'API KENNX', success: false, error: 'File tidak ditemukan.' });
    }
    Promise.resolve().then(() => serveDownload(req, res)).catch(next);
});

app.use((req, res) => {
    res.status(404).json({ creator: 'API KENNX', success: false, error: 'Endpoint tidak ditemukan.' });
});

app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error.status || (error.type === 'entity.too.large' ? 413 : 500);
    res.status(status).json({ creator: 'API KENNX', success: false, error: error.type === 'entity.parse.failed' ? 'Body JSON tidak valid.' : status < 500 ? error.message : 'Terjadi kesalahan internal server.' });
});

export default app;

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
    const port = Number(process.env.PORT || 3000);
    const server = app.listen(port, () => console.log(`🔥 API KENNX running at http://localhost:${server.address().port}`));
    server.on('error', (error) => { console.error('Gagal menjalankan server:', error.message); process.exitCode = 1; });
}
