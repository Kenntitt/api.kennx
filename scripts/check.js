import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Script } from 'node:vm';

function checkDirectory(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (['node_modules', '.git', '.vercel', '.cache'].includes(entry.name)) continue;
        const filename = join(directory, entry.name);
        if (entry.isDirectory()) checkDirectory(filename);
        else if (/\.(mjs|js)$/.test(entry.name)) {
            const result = spawnSync(process.execPath, ['--check', filename], { stdio: 'inherit' });
            if (result.status !== 0 || result.error) process.exitCode = 1;
        } else if (entry.name.endsWith('.html')) {
            const html = readFileSync(filename, 'utf8');
            for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
                try { new Script(match[1], { filename }); } catch (error) { console.error(error); process.exitCode = 1; }
            }
        }
    }
}

checkDirectory('.');
if (!process.exitCode) console.log('Semua file JavaScript lolos pemeriksaan sintaks.');
