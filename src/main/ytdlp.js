// Everything that runs yt-dlp: finding the bundled tools, fetching info, building presets, downloading.

const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const { log, logError } = require('./utils');
const cookies = require('./cookies');
const { parseCustomOptions } = require('./custom-options');

// Video codec preference.
// 'auto' keeps yt-dlp's own ranking. The rest are expressed through --format-sort
// rather than a hard [vcodec^=...] filter, so a download never fails when the
// requested codec is missing - it just falls back to the next best format.
const VIDEO_CODEC_SORT = {
    h264: 'vcodec:h264',
    vp9: 'vcodec:vp9,acodec:opus',
    av1: 'vcodec:av01',
};

// The container each codec muxes into most reliably.
// VP9 goes to WebM with Opus audio, or MKV when the fallback format can't go in WebM (H.264, AAC).
const VIDEO_CODEC_CONTAINER = {
    h264: 'mp4',
    vp9: 'webm/mkv',
    av1: 'mp4',
};

let proxyUrl = '';

function setProxyUrl(url) {
    proxyUrl = (url || '').trim();
    if (proxyUrl) log('Proxy set:', proxyUrl);
}

function appendProxyArgs(args) {
    if (proxyUrl) args.push('--proxy', proxyUrl);
}

// Vimeo dropped anonymous access to vimeo.com/<id> pages ("only works when logged-in"),
// but the embed endpoint still works for public videos. Rewriting before handing off to yt-dlp.
function normalizeVimeoUrl(url) {
    if (!url || typeof url !== 'string') return url;
    try {
        const u = new URL(url);
        if (!/(^|\.)vimeo\.com$/.test(u.hostname) || u.hostname === 'player.vimeo.com') {
            return url;
        }
        const m = u.pathname.match(/^\/(\d+)(?:\/([A-Za-z0-9]+))?\/?$/);
        if (m) {
            const id = m[1];
            const hash = m[2];
            let out = `https://player.vimeo.com/video/${id}`;
            if (hash) out += `?h=${encodeURIComponent(hash)}`;
            return out;
        }
    } catch {
        /* */
    }
    return url;
}

// Feeds chunks in and calls onLine once per complete line, carrying partial lines over
function lineReader(onLine) {
    let buf = '';
    const feed = (d) => {
        buf += d.toString();
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || '';
        lines.forEach(onLine);
    };
    feed.flush = () => {
        if (buf) onLine(buf);
        buf = '';
    };
    return feed;
}

const VIDEO_CODEC_LABELS = {
    auto: 'Auto',
    h264: 'H.264',
    vp9: 'VP9',
    av1: 'AV1',
};

// Does a yt-dlp vcodec string belong to the requested codec family?
function matchesVideoCodec(vcodec, codec) {
    if (!codec || codec === 'auto') return true;
    if (!vcodec || vcodec === 'none') return false;
    const v = String(vcodec).toLowerCase();
    if (codec === 'h264') return v.startsWith('avc') || v.startsWith('h264') || v.startsWith('h.264');
    if (codec === 'vp9') return v.startsWith('vp9') || v.startsWith('vp09');
    if (codec === 'av1') return v.startsWith('av01') || v.startsWith('av1');
    return true;
}

// Adds --cookies when signed in: Instagram cookies for Instagram URLs, YouTube cookies otherwise.
// Returns the temp cookie file so the caller can delete it when yt-dlp exits.
async function appendCookieArgs(args, url) {
    try {
        if (url && url.includes('instagram.com')) {
            const cookieFile = await cookies.getInstaCookieFile();
            if (cookieFile) {
                args.push('--cookies', cookieFile);
                log('Using Instagram cookie file:', cookieFile);
                return cookieFile;
            }
        } else {
            const cookieFile = await cookies.getCookieFile();
            if (cookieFile) {
                args.push('--cookies', cookieFile);
                log('Using cookie file:', cookieFile);
                return cookieFile;
            }
        }
    } catch (err) {
        logError('Cookie file error:', err.message);
    }
    return null;
}

function getFfmpegPath() {
    const ext = process.platform === 'win32' ? '.exe' : '';

    try {
        const resBase = process.resourcesPath || '';
        const candidates = [path.join(resBase, 'ffmpeg-static', 'ffmpeg' + ext), path.join(resBase, 'ffmpeg-static', 'ffmpeg')];
        for (const p of candidates) {
            if (fs.existsSync(p)) {
                log('Using extraResources ffmpeg:', p);
                return p;
            }
        }
    } catch {
        //
    }

    try {
        const ffmpegStatic = require('ffmpeg-static');
        if (ffmpegStatic) {
            const unpackedPath = ffmpegStatic.replace('app.asar', 'app.asar.unpacked');
            if (fs.existsSync(unpackedPath)) {
                log('Using unpacked ffmpeg-static:', unpackedPath);
                return unpackedPath;
            }
            if (fs.existsSync(ffmpegStatic)) {
                log('Using ffmpeg-static:', ffmpegStatic);
                return ffmpegStatic;
            }
        }
    } catch {
        //
    }

    log('Falling back to system ffmpeg');
    return 'ffmpeg';
}

function getYtdlpPath() {
    const ext = process.platform === 'win32' ? '.exe' : '';
    const binary = 'yt-dlp' + ext;

    // A yt-dlp updated from Settings takes priority over the bundled one
    const updated = require('./ytdlp-update').getInstalledPath();
    if (updated) {
        log('Using updated yt-dlp:', updated);
        return updated;
    }

    try {
        const resPath = path.join(process.resourcesPath || '', 'bin', binary);
        if (fs.existsSync(resPath)) {
            log('Using extraResources yt-dlp:', resPath);
            return resPath;
        }
    } catch {
        //
    }

    const devPath = path.join(__dirname, '..', '..', 'bin', binary);
    if (fs.existsSync(devPath)) {
        log('Using dev yt-dlp:', devPath);
        return devPath;
    }

    logError('yt-dlp binary not found!');
    return null;
}

function getDenoPath() {
    const ext = process.platform === 'win32' ? '.exe' : '';
    const binary = 'deno' + ext;

    try {
        const resPath = path.join(process.resourcesPath || '', 'bin', binary);
        if (fs.existsSync(resPath)) {
            log('Using extraResources deno:', resPath);
            return resPath;
        }
    } catch {
        //
    }

    const devPath = path.join(__dirname, '..', '..', 'bin', binary);
    if (fs.existsSync(devPath)) {
        log('Using dev deno:', devPath);
        return devPath;
    }

    log('Bundled deno not found, hoping system PATH has it');
    return null;
}

// yt-dlp looks for Deno on PATH (YouTube needs it), so put the bundled one first
function getSpawnEnv() {
    const env = { ...process.env };
    const deno = getDenoPath();
    if (deno) {
        const denoDir = path.dirname(deno);
        env.PATH = denoDir + path.delimiter + (env.PATH || '');
        log('Injected deno dir into PATH:', denoDir);
    }
    return env;
}

function checkDeps() {
    const ytdlp = getYtdlpPath();
    const ffmpeg = getFfmpegPath();
    const deno = getDenoPath();

    const result = {
        ytdlp: { found: !!ytdlp, path: ytdlp },
        ffmpeg: { found: !!ffmpeg && ffmpeg !== 'ffmpeg', path: ffmpeg },
        deno: { found: !!deno, path: deno },
    };

    log('Dependencies:', JSON.stringify(result, null, 2));
    return result;
}

function execVersion(binPath, args) {
    return new Promise((resolve) => {
        execFile(binPath, args, { encoding: 'utf8', timeout: 60000 }, (err, stdout) => {
            if (err) return resolve(null);
            resolve(stdout);
        });
    });
}

async function getVersions() {
    const versions = { ytdlp: null, ffmpeg: null, deno: null };

    const ytdlpPath = getYtdlpPath();
    if (ytdlpPath) {
        try {
            const out = await execVersion(ytdlpPath, ['--version']);
            if (out) versions.ytdlp = out.trim();
        } catch (err) {
            logError('yt-dlp version check failed:', err.message);
        }
    }

    const ffmpegPath = getFfmpegPath();
    if (ffmpegPath && ffmpegPath !== 'ffmpeg') {
        try {
            const out = await execVersion(ffmpegPath, ['-version']);
            if (out) {
                const match = out.match(/ffmpeg version (\S+)/);
                versions.ffmpeg = match ? match[1] : out.split('\n')[0].trim();
            }
        } catch (err) {
            logError('ffmpeg version check failed:', err.message);
        }
    }

    const denoPath = getDenoPath();
    if (denoPath) {
        try {
            const out = await execVersion(denoPath, ['--version']);
            if (out) {
                versions.deno = out
                    .split('\n')[0]
                    .replace(/^deno\s+/, '')
                    .trim();
            }
        } catch (err) {
            logError('deno version check failed:', err.message);
        }
    }

    log('Versions:', JSON.stringify(versions));
    return versions;
}

// Added after ArcDLP's own arguments so the user's value wins. Their cookies replace the app's.
async function appendUserArgs(args, url, custom) {
    const cookieFile = custom.hasCookies ? null : await appendCookieArgs(args, url);
    appendProxyArgs(args);
    args.push(...custom.args);
    return cookieFile;
}

// A mistyped option makes yt-dlp print its whole usage text, keep only the reason
function errorMessage(stderr, code) {
    const usage = stderr.match(/^\S*yt-dlp\S*: error: (.+)$/m);
    if (usage) return `yt-dlp: ${usage[1]}`;
    return stderr.trim() || `yt-dlp exited with code ${code}`;
}

async function fetchInfo(url, { onLog, customOptions } = {}) {
    url = normalizeVimeoUrl(url);
    const ytdlp = getYtdlpPath();
    if (!ytdlp) {
        throw new Error('yt-dlp not found. Reinstall ArcDLP, or run npm install if you build from source.');
    }

    const _log = (msg) => {
        log(msg);
        if (onLog) onLog(msg);
    };

    const custom = parseCustomOptions(customOptions);
    _log('Launching yt-dlp...');
    log('Fetching info:', url);

    const args = [
        '--dump-single-json',
        '--no-playlist',
        '--no-warnings',
        '--ignore-config',
        '--no-check-formats',
        '--socket-timeout',
        '30',
    ];
    const ffmpeg = getFfmpegPath();
    if (ffmpeg && ffmpeg !== 'ffmpeg') {
        args.push('--ffmpeg-location', path.dirname(ffmpeg));
    }
    const cookieFile = await appendUserArgs(args, url, custom);
    args.push('--', url);

    return new Promise((resolve, reject) => {
        const proc = spawn(ytdlp, args, { env: getSpawnEnv() });
        let stdout = '';
        let stderr = '';
        let killed = false;
        let receiving = false;

        // Own timer instead of spawn's timeout option, so the error says it timed out
        const timer = setTimeout(() => {
            killed = true;
            try {
                proc.kill('SIGTERM');
            } catch {
                /* */
            }
            reject(new Error('Fetch timed out after 60 seconds'));
        }, 60000);

        proc.stdout.on('data', (d) => {
            stdout += d.toString();
            if (!receiving) {
                receiving = true;
                _log('Receiving video data...');
            }
        });

        proc.stderr.on('data', (d) => {
            const text = d.toString();
            stderr += text;
            const lines = text.split('\n');
            for (const line of lines) {
                const t = line.trim();
                if (t && t.length < 200) {
                    _log(t);
                }
            }
        });

        proc.on('close', (code) => {
            clearTimeout(timer);
            cookies.removeCookieFile(cookieFile);
            if (killed) return; // already rejected by timeout

            if (code !== 0) {
                const msg = errorMessage(stderr, code);
                logError('Fetch failed:', msg);
                log(`Fetch exit code: ${code}`);
                return reject(new Error(msg));
            }

            try {
                const raw = JSON.parse(stdout);
                // Posts with several videos (Instagram carousels, Reddit galleries) come back as a playlist
                if (raw._type === 'playlist') {
                    const playlist = toPostPlaylist(raw, url);
                    _log(`Found ${playlist.items.length} videos in this post`);
                    return resolve({ playlist });
                }
                const info = cleanInfo(raw);
                _log(`Found: ${info.title}`);
                log('Fetched:', info.title, `(${info.formats.length} formats)`);
                resolve({ info });
            } catch (e) {
                logError('Parse failed:', e.message);
                reject(new Error('Failed to parse video info'));
            }
        });

        proc.on('error', (err) => {
            clearTimeout(timer);
            cookies.removeCookieFile(cookieFile);
            if (killed) return;
            logError('Spawn error:', err.message);
            reject(new Error(`Cannot run yt-dlp: ${err.message}`));
        });
    });
}

// Playlist view items for the videos inside one post. Each downloads with --playlist-items.
function toPostPlaylist(raw, url) {
    const postUrl = raw.webpage_url || url;
    const items = (raw.entries || [])
        .map((e, i) =>
            e
                ? {
                      id: `${raw.id || 'post'}-${i + 1}`,
                      title: `${e.title || raw.title || 'Video'} (${i + 1})`,
                      url: postUrl,
                      webpage_url: postUrl,
                      duration: e.duration || null,
                      duration_string: e.duration_string || null,
                      thumbnail: e.thumbnail || raw.thumbnail || null,
                      uploader: e.uploader || raw.uploader || '',
                      extractor_key: e.extractor_key || raw.extractor_key || '',
                      playlistItem: i + 1,
                      _playlist_index: i + 1,
                  }
                : null,
        )
        .filter(Boolean);
    return { title: raw.title || raw.id || 'Post', items };
}

function cleanInfo(raw) {
    const formats = (raw.formats || []).map((f) => ({
        format_id: f.format_id,
        ext: f.ext,
        height: f.height || null,
        fps: f.fps || null,
        vcodec: f.vcodec || 'none',
        acodec: f.acodec || 'none',
        filesize: f.filesize || f.filesize_approx || null,
        tbr: f.tbr || null,
        format_note: f.format_note || '',
    }));

    return {
        id: raw.id,
        title: raw.title || raw.id,
        thumbnail: raw.thumbnail || null,
        duration: raw.duration || null,
        duration_string: raw.duration_string || null,
        uploader: raw.uploader || raw.channel || '',
        uploader_id: raw.uploader_id || raw.channel_id || '',
        channel: raw.channel || '',
        channel_url: raw.channel_url || '',
        view_count: raw.view_count || null,
        like_count: raw.like_count || null,
        upload_date: raw.upload_date || null,
        description: raw.description || null,
        categories: raw.categories || [],
        tags: raw.tags || [],
        extractor: raw.extractor || '',
        extractor_key: raw.extractor_key || '',
        webpage_url: raw.webpage_url || '',
        webpage_url_domain: raw.webpage_url_domain || '',
        age_limit: raw.age_limit || 0,
        live_status: raw.live_status || 'not_live',
        formats,
        chapters: raw.chapters || [],
        _fetched_at: Date.now(),
    };
}

function buildPresets(formats, videoCodec = 'auto') {
    // Collect every unique height yt-dlp reports
    // Any format with a height is video, regardless of codec reporting.
    // Some sites report vcodec/acodec as 'none' for muxed streams.
    const heightSet = new Set();
    for (const f of formats) {
        if (f.height) heightSet.add(f.height);
    }

    const heights = [...heightSet].sort((a, b) => b - a);

    const tags = { 2160: '4K', 1440: '2K', 1080: 'Full HD', 720: 'HD' };

    function estimateSize(h) {
        const atHeight = formats.filter((f) => f.height === h && f.filesize);
        if (atHeight.length === 0) return null;
        // Prefer sizes from the requested codec - AV1 and VP9 are meaningfully
        // smaller than H.264 at the same height, so a mixed max reads high.
        // If nothing matches, fall back to any format so a size still shows.
        const matching = atHeight.filter((f) => matchesVideoCodec(f.vcodec, videoCodec));
        const pool = matching.length > 0 ? matching : atHeight;
        return Math.max(...pool.map((f) => f.filesize));
    }

    // Some sites report vcodec as 'none' on every stream. A codec preference is
    // meaningless there, so don't flag anything as a fallback.
    const codecInfoAvailable = formats.some((f) => f.vcodec && f.vcodec !== 'none');

    // Is the requested codec actually offered at this height?
    function hasCodecAtHeight(h) {
        if (!videoCodec || videoCodec === 'auto' || !codecInfoAvailable) return true;
        return formats.some((f) => f.height === h && matchesVideoCodec(f.vcodec, videoCodec));
    }

    function formatBytes(bytes) {
        if (!bytes) return null;
        if (bytes >= 1e9) return (bytes / 1e9).toFixed(1) + ' GB';
        if (bytes >= 1e6) return (bytes / 1e6).toFixed(1) + ' MB';
        return (bytes / 1e3).toFixed(0) + ' KB';
    }

    const presets = [];

    if (heights.length > 0) {
        presets.push({
            id: 'best',
            label: 'Best',
            tag: '',
            size: null,
            formatId: 'bv*+ba/b',
            type: 'video',
            codecFallback: videoCodec !== 'auto' && codecInfoAvailable && !formats.some((f) => matchesVideoCodec(f.vcodec, videoCodec)),
        });
    }

    for (const h of heights) {
        presets.push({
            id: `${h}p`,
            label: `${h}p`,
            tag: tags[h] || '',
            size: formatBytes(estimateSize(h)),
            formatId: `bv*[height<=${h}]+ba/b[height<=${h}]/b`,
            type: 'video',
            codecFallback: !hasCodecAtHeight(h),
        });
    }

    // Audio sizes come from the highest-bitrate audio-only stream that matches each format
    const audioStreams = formats
        .filter((f) => f.vcodec === 'none' && f.acodec !== 'none' && f.filesize)
        .sort((a, b) => (b.tbr || 0) - (a.tbr || 0));

    const audioSize = (filterFn) => {
        const match = audioStreams.find(filterFn);
        return (match || audioStreams[0])?.filesize || null;
    };

    presets.push({
        id: 'audio-mp3',
        label: 'MP3',
        tag: '',
        size: formatBytes(audioSize(() => true)),
        formatId: 'ba/b',
        type: 'audio',
        audioFormat: 'mp3',
    });

    presets.push({
        id: 'audio-opus',
        label: 'OPUS',
        tag: '',
        size: formatBytes(audioSize((f) => f.acodec?.includes('opus'))),
        formatId: 'ba[acodec*=opus]/ba/b',
        type: 'audio',
        audioFormat: 'opus',
    });

    presets.push({
        id: 'audio-m4a',
        label: 'M4A',
        tag: '',
        size: formatBytes(audioSize((f) => f.ext === 'm4a')),
        formatId: 'ba[ext=m4a]/ba/b',
        type: 'audio',
        audioFormat: 'm4a',
    });

    return presets;
}

// Post-processing steps shown in the queue so long merges don't look frozen
const STAGES = {
    Merger: 'Merging',
    ExtractAudio: 'Converting audio',
    FixupM3u8: 'Fixing container',
    FixupM4a: 'Fixing container',
    FixupTimestamp: 'Fixing timestamps',
    FixupDuplicateMoov: 'Fixing container',
    Metadata: 'Adding metadata',
    EmbedThumbnail: 'Adding cover art',
    SplitChapters: 'Splitting chapters',
};

// Adds .temp before the extension, the way yt-dlp names in-progress post-processing output
function tempName(p) {
    const ext = path.extname(p);
    return p.slice(0, p.length - ext.length) + '.temp' + ext;
}

// Deletes what a cancelled download left behind. Best effort, files may still be locked.
function removePartialFiles(paths) {
    for (const p of paths || []) {
        for (const f of [p, `${p}.part`, `${p}.ytdl`]) {
            try {
                fs.unlinkSync(f);
            } catch {
                //
            }
        }
        try {
            const dir = path.dirname(p);
            const frag = path.basename(p) + '.part-Frag';
            for (const f of fs.readdirSync(dir)) {
                if (f.startsWith(frag)) fs.unlinkSync(path.join(dir, f));
            }
        } catch {
            //
        }
    }
}

async function download(
    { url, formatId, outputDir, extractAudio, audioFormat, videoCodec, playlistItem, embedChapters, splitChapters, customOptions },
    callbacks,
) {
    url = normalizeVimeoUrl(url);
    const { onProgress, onLog } = callbacks;

    const ytdlp = getYtdlpPath();
    if (!ytdlp) throw new Error('yt-dlp not found');

    const custom = parseCustomOptions(customOptions);
    log('Starting download:', url);
    onLog('Starting download...');

    const args = [
        '--newline',
        '--no-warnings',
        '--ignore-config',
        '--socket-timeout',
        '30',
        '--progress-template',
        'download:DLPROG %(progress._percent_str)s %(progress._speed_str)s %(progress._eta_str)s',
        '-o',
        path.join(outputDir, '%(title)s [%(id)s].%(ext)s'),
    ];

    const ffmpeg = getFfmpegPath();
    if (ffmpeg && ffmpeg !== 'ffmpeg') {
        args.push('--ffmpeg-location', path.dirname(ffmpeg));
    }

    if (extractAudio) {
        // Title, artist and cover art go into the audio file
        args.push('-x', '--audio-format', audioFormat || 'mp3', '--audio-quality', '0', '--embed-metadata', '--embed-thumbnail');
    } else if (formatId) {
        const codec = videoCodec && VIDEO_CODEC_SORT[videoCodec] ? videoCodec : null;
        const container = codec ? VIDEO_CODEC_CONTAINER[codec] : 'mp4';

        args.push('-f', formatId);

        if (codec) {
            // Preference, not a filter. If the codec isn't offered, yt-dlp keeps
            // going with the next best format instead of failing the download.
            args.push('-S', VIDEO_CODEC_SORT[codec]);
            log('Codec preference:', codec, '->', VIDEO_CODEC_SORT[codec]);
            onLog(`Preferring ${VIDEO_CODEC_LABELS[codec]} video`);
        }

        args.push('--merge-output-format', container);

        if (container === 'mp4') {
            // Re-encode audio to AAC for universal playback.
            // YouTube serves Opus audio which Windows Media Player can't decode in MP4.
            // AAC is fast to encode and works on every player on every OS.
            // Scoped to the merge step. A plain "ffmpeg:" key would also apply to the chapter,
            // metadata and fixup steps and re-encode the audio again.
            args.push('--postprocessor-args', 'Merger+ffmpeg:-c:v copy -c:a aac');
        }
        // WebM takes yt-dlp's default straight copy merge. AAC is not valid in
        // WebM, and the format sort above already biases audio to Opus.
    }

    // Only this video when the URL is a multi-video post
    if (playlistItem) {
        args.push('--playlist-items', String(playlistItem));
    }

    // Split replaces the full file with one file per chapter, so embedding is skipped when splitting
    if (splitChapters || embedChapters) {
        if (ffmpeg && ffmpeg !== 'ffmpeg') {
            if (splitChapters) args.push('--split-chapters');
            else args.push('--embed-chapters');
        } else {
            onLog('Chapter options need ffmpeg, skipping them for this download.');
        }
    }

    const cookieFile = await appendUserArgs(args, url, custom);
    args.push('--', url);
    log('Download args:', args.join(' '));

    // Cancelled while the cookie file was being written
    if (callbacks.isCancelled && callbacks.isCancelled()) {
        cookies.removeCookieFile(cookieFile);
        throw new Error('Cancelled');
    }

    // Files this run writes, so a cancel can clean them up
    const partials = callbacks.partials || [];

    return new Promise((resolve, reject) => {
        // --split-chapters writes its files relative to the working directory, not next to -o
        const proc = spawn(ytdlp, args, { env: getSpawnEnv(), cwd: outputDir });
        if (callbacks.onSpawn) callbacks.onSpawn(proc);

        // The full file, deleted once a split has written the chapter files
        let mainOutputFile = null;
        let splitProducedChapters = false;

        // Progress and step messages can arrive on either stream
        // A custom -o makes yt-dlp print paths relative to the download folder
        const full = (p) => path.resolve(outputDir, p);

        function parseLine(line) {
            if (line.startsWith('DLPROG ')) {
                const parts = line.slice(7).trim().split(/\s+/);
                const percent = (parts[0] || '0%').trim();
                const speed = (parts[1] || '').trim();
                const eta = (parts[2] || '').trim();
                log('Progress:', percent, speed, eta);
                onProgress({ percent, speed, eta });
                return;
            }

            const trimmed = line.trim();
            const dest = trimmed.match(/^\[(download|ExtractAudio)\] Destination: (.+)$/);
            if (dest) {
                partials.push(full(dest[2]));
                mainOutputFile = full(dest[2]);
            }
            const thumb = trimmed.match(/^\[info\] Writing video thumbnail .* to: (.+)$/);
            if (thumb) partials.push(full(thumb[1]));
            const merge = trimmed.match(/^\[Merger\] Merging formats into "(.+)"$/);
            if (merge) {
                partials.push(tempName(full(merge[1])));
                mainOutputFile = full(merge[1]);
            }
            if (trimmed.startsWith('[SplitChapters] Chapter') && !trimmed.includes('unavailable')) {
                splitProducedChapters = true;
            }

            const step = trimmed.match(/^\[(\w+)\]/);
            if (step && STAGES[step[1]]) {
                onProgress({ percent: '100%', speed: '', eta: '', stage: STAGES[step[1]] });
            }

            if (trimmed && !trimmed.startsWith('WARNING')) {
                if (
                    trimmed.startsWith('[download]') ||
                    trimmed.startsWith('[Merger]') ||
                    trimmed.startsWith('[ExtractAudio]') ||
                    trimmed.startsWith('[EmbedChapters]') ||
                    trimmed.startsWith('[SplitChapters]') ||
                    trimmed.startsWith('[info]') ||
                    trimmed.startsWith('Deleting')
                ) {
                    onLog(trimmed);
                }
            }
        }

        const readOut = lineReader(parseLine);
        const readErr = lineReader(parseLine);

        proc.stdout.on('data', readOut);

        let stderrBuf = '';
        proc.stderr.on('data', (d) => {
            stderrBuf += d.toString();
            readErr(d);
        });

        proc.on('close', (code) => {
            readOut.flush();
            readErr.flush();
            cookies.removeCookieFile(cookieFile);
            if (code !== 0) {
                const msg = errorMessage(stderrBuf, code);
                logError('Download failed:', msg);
                onLog('Download failed.');
                return reject(new Error(msg));
            }
            log('Download completed');
            onLog('Download complete ✓');
            if (splitChapters && splitProducedChapters && mainOutputFile) {
                try {
                    fs.unlinkSync(mainOutputFile);
                    log('Removed full file after chapter split:', mainOutputFile);
                } catch (e) {
                    log('Could not remove full file after split:', e.message);
                }
            }
            resolve({ ok: true });
        });

        proc.on('error', (err) => {
            cookies.removeCookieFile(cookieFile);
            logError('Download spawn error:', err.message);
            reject(new Error(`Cannot run yt-dlp: ${err.message}`));
        });
    });
}

// One playlist view item from a --flat-playlist JSON line
function toPlaylistItem(raw, index) {
    return {
        id: raw.id || `item-${index}`,
        title: raw.title || raw.id || 'Untitled',
        url: raw.url || raw.webpage_url || '',
        webpage_url: raw.webpage_url || raw.url || '',
        duration: raw.duration || null,
        duration_string: raw.duration_string || null,
        thumbnail: raw.thumbnails?.[0]?.url || raw.thumbnail || null,
        uploader: raw.uploader || raw.channel || '',
        extractor_key: raw.ie_key || raw.extractor_key || '',
        _playlist_index: index,
    };
}

async function fetchPlaylist(url, { onLog, onItem, onSpawn, isCancelled, customOptions } = {}) {
    url = normalizeVimeoUrl(url);
    const ytdlp = getYtdlpPath();
    if (!ytdlp) {
        throw new Error('yt-dlp not found. Reinstall ArcDLP, or run npm install if you build from source.');
    }

    const _log = (msg) => {
        log(msg);
        if (onLog) onLog(msg);
    };

    const custom = parseCustomOptions(customOptions);
    _log('Fetching playlist info...');
    log('Fetching playlist:', url);

    const args = ['--flat-playlist', '--dump-json', '--no-warnings', '--ignore-config', '--socket-timeout', '30'];
    const ffmpeg = getFfmpegPath();
    if (ffmpeg && ffmpeg !== 'ffmpeg') {
        args.push('--ffmpeg-location', path.dirname(ffmpeg));
    }
    const cookieFile = await appendUserArgs(args, url, custom);
    args.push('--', url);

    // Stopped before yt-dlp started
    if (isCancelled && isCancelled()) {
        cookies.removeCookieFile(cookieFile);
        return { items: [], cancelled: true };
    }

    return new Promise((resolve, reject) => {
        const proc = spawn(ytdlp, args, { env: getSpawnEnv() });
        if (onSpawn) onSpawn(proc);
        let stderr = '';
        const items = [];
        let buffer = '';
        let killed = false;

        // 15 minute limit for very large playlists and channels, items found by then are kept
        const timer = setTimeout(() => {
            killed = true;
            try {
                proc.kill('SIGTERM');
            } catch {
                /* */
            }
            if (items.length > 0) {
                _log(`Playlist timed out after fetching ${items.length} items`);
                resolve({ items });
            } else {
                reject(new Error('Playlist fetch timed out after 15 minutes'));
            }
        }, 900000);

        proc.stdout.on('data', (d) => {
            buffer += d.toString();

            // One JSON object per line, the last line may still be incomplete
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed) continue;
                try {
                    const raw = JSON.parse(trimmed);
                    const item = toPlaylistItem(raw, items.length + 1);
                    items.push(item);

                    if (onItem) onItem(item, items.length);
                    _log(`Found: ${items.length}. ${item.title}`);
                } catch {
                    //
                }
            }
        });

        proc.stderr.on('data', (d) => {
            const text = d.toString();
            stderr += text;
            const lines = text.split('\n');
            for (const line of lines) {
                const t = line.trim();
                if (t && !t.startsWith('WARNING') && t.length < 200) {
                    _log(t);
                }
            }
        });

        proc.on('close', (code) => {
            clearTimeout(timer);
            cookies.removeCookieFile(cookieFile);
            if (killed) return; // already resolved/rejected by timeout

            // The last line has no trailing newline
            if (buffer.trim()) {
                try {
                    const raw = JSON.parse(buffer.trim());
                    const item = toPlaylistItem(raw, items.length + 1);
                    items.push(item);
                    if (onItem) onItem(item, items.length);
                } catch {
                    /* */
                }
            }

            // Stopped by the user, keep what was found so far
            if (isCancelled && isCancelled()) {
                _log(`Fetch stopped, ${items.length} item${items.length !== 1 ? 's' : ''} found`);
                return resolve({ items, cancelled: true });
            }

            if (code !== 0 && items.length === 0) {
                const msg = errorMessage(stderr, code);
                logError('Playlist fetch failed:', msg);
                return reject(new Error(msg));
            }

            // A non-zero exit with items means some entries failed, the rest are still usable
            if (items.length > 0) {
                _log(`Found ${items.length} item${items.length !== 1 ? 's' : ''} in playlist`);
                log('Playlist fetched:', items.length, 'items');
            }

            resolve({ items });
        });

        proc.on('error', (err) => {
            clearTimeout(timer);
            cookies.removeCookieFile(cookieFile);
            if (killed) return;
            logError('Playlist spawn error:', err.message);
            reject(new Error(`Cannot run yt-dlp: ${err.message}`));
        });
    });
}

function looksLikePlaylist(url) {
    if (!url) return false;
    const u = url.toLowerCase();
    let parsed = null;
    try {
        parsed = new URL(url);
    } catch {
        //
    }
    // YouTube Mix and radio lists (list=RD...) are endless, a watch link with one is a single video
    if (parsed && /(^|\.)youtube\.com$/.test(parsed.hostname) && parsed.searchParams.get('v')) {
        if ((parsed.searchParams.get('list') || '').startsWith('RD')) return false;
    }
    // YouTube playlists
    if (u.includes('list=')) return true;
    if (u.includes('/playlist')) return true;
    // YouTube channel/user pages (uploads = implicit playlist)
    if (u.includes('/channel/') || u.includes('/c/')) {
        return true;
    }
    // Profile pages like /@name or /@name/videos, not posts under them (TikTok /@user/video/123, Mastodon /@user/123)
    if (parsed && /^\/@[^/]+\/?(videos|shorts|streams|featured|playlists|releases|podcasts)?\/?$/i.test(parsed.pathname)) {
        return true;
    }
    // SoundCloud sets
    if (u.includes('/sets/')) return true;
    // Albums (Bandcamp and similar)
    if (u.includes('/album/') || u.includes('/albums/')) return true;
    // Instagram saved collections
    if (u.includes('instagram.com') && u.includes('/saved/')) return true;
    return false;
}

module.exports = {
    VIDEO_CODEC_LABELS,
    checkDeps,
    getVersions,
    fetchInfo,
    fetchPlaylist,
    looksLikePlaylist,
    buildPresets,
    download,
    removePartialFiles,
    setProxyUrl,
};
