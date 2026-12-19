#!/usr/bin/env node

const USER_AGENT = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36';
const REQUEST_HEADERS = {
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.8,id;q=0.6',
  'user-agent': USER_AGENT,
};

function usage() {
  console.error('Usage: node ttstalk.mjs <username|profile-url> [--pretty]');
  console.error('Example: node ttstalk.mjs tiktok --pretty');
}

function fail(message, status = 1) {
  console.error(JSON.stringify({ ok: false, error: message }, null, 2));
  process.exitCode = status;
}

function cleanUsername(input) {
  const value = String(input || '').trim().replace(/^@/, '');
  if (!value) throw new Error('Username wajib diisi.');

  let username = value;
  if (/^https?:\/\//i.test(value)) {
    const url = new URL(value);
    if (!/(^|\.)tiktok\.com$/i.test(url.hostname)) {
      throw new Error('URL harus berasal dari tiktok.com.');
    }
    username = url.pathname.split('/').filter(Boolean)[0]?.replace(/^@/, '') || '';
  }

  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(username)) {
    throw new Error('Username TikTok tidak valid.');
  }
  return username;
}

function decodeHtml(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function parseJsonScript(html, id) {
  const pattern = new RegExp(
    `<script[^>]+id=["']${id}["'][^>]*>([\\s\\S]*?)<\\/script>`,
    'i',
  );
  const match = html.match(pattern);
  if (!match) return null;
  try {
    return JSON.parse(match[1].trim());
  } catch {
    return null;
  }
}

function getPath(value, path) {
  return path.reduce((current, key) => current?.[key], value);
}

function findUserInfo(value) {
  if (!value || typeof value !== 'object') return null;
  if (value.userInfo?.user && (value.userInfo.stats || value.userInfo.user.stats)) {
    return value.userInfo;
  }
  if (value.user && (value.stats || value.user.stats)) {
    return { user: value.user, stats: value.stats || value.user.stats };
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findUserInfo(item);
      if (found) return found;
    }
    return null;
  }
  for (const item of Object.values(value)) {
    const found = findUserInfo(item);
    if (found) return found;
  }
  return null;
}

function parseProfile(html, username, finalUrl) {
  const universal = parseJsonScript(html, '__UNIVERSAL_DATA_FOR_REHYDRATION__');
  const sigi = parseJsonScript(html, 'SIGI_STATE');
  let info = findUserInfo(universal) || findUserInfo(sigi);

  if (!info && sigi?.UserModule?.users && sigi.UserModule.users[username]) {
    const user = sigi.UserModule.users[username];
    const stats = sigi.UserModule.stats?.[username] || user.stats || {};
    info = { user, stats };
  }

  const title = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)/i)?.[1];
  const description = html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)/i)?.[1];
  const image = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']*)/i)?.[1];

  const user = info?.user || {};
  const stats = info?.stats || {};
  const profile = {
    id: user.id ?? null,
    username: user.uniqueId || user.unique_id || username,
    nickname: user.nickname ?? null,
    signature: user.signature ?? null,
    verified: Boolean(user.verified),
    privateAccount: Boolean(user.privateAccount ?? user.private_account),
    avatar: {
      thumb: user.avatarThumb || user.avatar_thumb || image || null,
      medium: user.avatarMedium || user.avatar_medium || null,
      large: user.avatarLarger || user.avatar_larger || null,
    },
    stats: {
      followers: stats.followerCount ?? stats.follower_count ?? null,
      following: stats.followingCount ?? stats.following_count ?? null,
      likes: stats.heartCount ?? stats.heart_count ?? stats.totalFavorited ?? null,
      videos: stats.videoCount ?? stats.video_count ?? null,
    },
    profileUrl: `https://www.tiktok.com/@${encodeURIComponent(user.uniqueId || username)}`,
  };

  if (!info && !title && !description && !image) {
    throw new Error('Profil tidak ditemukan atau TikTok mengembalikan halaman verifikasi/blokir.');
  }

  return {
    ok: true,
    source: finalUrl,
    fetchedAt: new Date().toISOString(),
    profile,
    page: {
      title: title ? decodeHtml(title) : null,
      description: description ? decodeHtml(description) : null,
      image: image ? decodeHtml(image) : null,
    },
    metadata: info ? { user, stats } : null,
  };
}

async function main() {
  const args = process.argv.slice(2);
  if (!args[0] || args.includes('-h') || args.includes('--help')) {
    usage();
    return;
  }

  const username = cleanUsername(args[0]);
  const profileUrl = `https://www.tiktok.com/@${encodeURIComponent(username)}`;
  const response = await fetch(profileUrl, {
    headers: REQUEST_HEADERS,
    redirect: 'follow',
    signal: AbortSignal.timeout(20_000),
  });

  const html = await response.text();
  if (!response.ok) throw new Error(`TikTok mengembalikan HTTP ${response.status}.`);
  if (/captcha|verify to continue|robot/i.test(html) && html.length < 100_000) {
    throw new Error('TikTok meminta verifikasi/CAPTCHA; scraper tidak mencoba melewatinya.');
  }

  const result = parseProfile(html, username, response.url);
  console.log(JSON.stringify(result, null, args.includes('--pretty') ? 2 : 0));
}

main().catch((error) => fail(error.message));
