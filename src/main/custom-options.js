// Parses the user's custom yt-dlp options. Arguments go straight to spawn, never through a shell.

const RUNS_CODE = [
    '--exec',
    '--exec-before-download',
    '--use-postprocessor',
    '--netrc-cmd',
    '--downloader',
    '--external-downloader',
    '--downloader-args',
    '--external-downloader-args',
    '--plugin-dirs',
    '--ffmpeg-location',
    '--js-runtimes',
    '--remote-components',
    '--config-locations',
    '--alias',
    '--update-to',
];

// These change or silence the output ArcDLP reads, or stop the download from happening
const BREAKS_APP = [
    '--print',
    '--print-to-file',
    '--progress-template',
    '--no-progress',
    '--quiet',
    '--simulate',
    '--skip-download',
    '--no-download',
    '--dump-json',
    '--dump-single-json',
    '--load-info-json',
    '--batch-file',
    '--list-formats',
    '--list-subs',
    '--list-thumbnails',
    '--list-extractors',
    '--list-impersonate-targets',
    '--extractor-descriptions',
    '--get-url',
    '--get-id',
    '--get-title',
    '--get-thumbnail',
    '--get-description',
    '--get-duration',
    '--get-filename',
    '--get-format',
    '--help',
    '--version',
];

// Real options that are also the start of a blocked one
const ALLOWED = new Set(['--netrc', '--progress']);

const BLOCKED_SHORT = new Set(['q', 's', 'j', 'J', 'O', 'F', 'g', 'e', 'a', 'U', 'h']);
const SHORT_WITH_VALUE = new Set(['o', 'P', 'f', 'S', 'N', 'r', 'R', 'u', 'p', '2', 'I', 't']);

// Splits on spaces and new lines. Quotes group words, and backslashes stay as typed for Windows paths.
function tokenize(text) {
    const input = text.replace(/[ \t]+[\\^]\r?\n/g, ' ');
    const tokens = [];
    let token = '';
    let started = false;
    let quote = null;

    for (let i = 0; i < input.length; i++) {
        const c = input[i];
        if (quote) {
            if (c === quote) quote = null;
            else if (quote === '"' && c === '\\' && input[i + 1] === '"') token += input[++i];
            else token += c;
        } else if (c === '"' || c === "'") {
            quote = c;
            started = true;
        } else if (/\s/.test(c)) {
            if (started) tokens.push(token);
            token = '';
            started = false;
        } else {
            token += c;
            started = true;
        }
    }

    if (quote) throw new Error(`Custom options: a ${quote} quote is never closed`);
    if (started) tokens.push(token);
    return tokens;
}

function reject(flag) {
    throw new Error(`Custom options: ${flag} isn't allowed in ArcDLP`);
}

// yt-dlp accepts shortened long names (--exe for --exec), so match on the start of the name
function checkLong(name) {
    if (ALLOWED.has(name)) return;
    if ([...RUNS_CODE, ...BREAKS_APP].some((blocked) => blocked.startsWith(name))) reject(name);
}

// Short options can be bundled (-xq) or carry their value (-N4)
function checkShort(token) {
    for (const c of token.slice(1)) {
        if (BLOCKED_SHORT.has(c)) reject('-' + c);
        if (SHORT_WITH_VALUE.has(c)) return;
    }
}

function parseCustomOptions(text) {
    const args = tokenize(String(text || ''));
    const flags = [];

    args.forEach((arg, i) => {
        if (arg === '--') throw new Error('Custom options: remove the "--"');

        if (arg.startsWith('--')) {
            const name = arg.split('=')[0];
            checkLong(name);
            flags.push(name);
        } else if (arg.startsWith('-') && arg.length > 1) {
            checkShort(arg);
            flags.push(arg.slice(0, 2));
        } else if (i === 0 || (/^https?:\/\//i.test(arg) && !args[i - 1].startsWith('-'))) {
            throw new Error('Custom options: enter only options, without "yt-dlp" or the video URL');
        }
    });

    const hasCookies = flags.some((f) => f.startsWith('--cookies'));
    return { args, flags, hasCookies };
}

module.exports = { parseCustomOptions };
