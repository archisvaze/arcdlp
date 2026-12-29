let videoInfo = null;
let presets = [];
let selectedPreset = null;
// Chapter options for the video on screen, reset on every fetch
let selectedChapters = { embed: false, split: false };
// Chapter options for a playlist batch
let playlistChapters = { embed: false, split: false };
let isFetching = false;
let historyCache = [];

// Custom yt-dlp options. Each fetched item keeps the ones it was fetched with.
let customOptions = { text: '', enabled: false };
let customCheck = { flags: [], error: null };
let videoOptions = '';
let playlistOptions = '';

// Fetch queue - allows multiple URLs to be fetched without blocking
let fetchQueue = [];
let fetchQueueIdCounter = 0;
let isFetchProcessing = false;
let activeFetchId = null;

let playlistItems = [];
let playlistSelected = new Set();
let isPlaylistMode = false;

let queueData = {
    items: [],
    counts: { total: 0, pending: 0, downloading: 0, completed: 0, failed: 0 },
    isActive: false,
};
let hasAutoSwitchedToQueue = false;
let wasQueueActive = false;

let isSignedIn = false;
let isInstaSignedIn = false;
let updateInfo = null;

const $ = (id) => document.getElementById(id);

const $url = $('urlInput');
const $fetchBtn = $('fetchBtn');
const $clearBtn = $('clearBtn');
const $error = $('errorMsg');
const $card = $('videoCard');
const $empty = $('emptyState');
const $thumbWrap = $('thumbWrap');
const $vThumb = $('vThumb');
const $vDuration = $('vDuration');
const $vTitle = $('vTitle');
const $vChannel = $('vChannel');
const $vMeta = $('vMeta');
const $vidFmts = $('videoFormats');
const $audFmts = $('audioFormats');
const $dlBtn = $('dlBtn');
const $logBody = $('logBody');
const $toastContainer = $('toastContainer');

// Fetch panel
const $fetchPanel = $('fetchPanel');
const $fetchPanelItems = $('fetchPanelItems');

// History
const $historyList = $('historyList');
const $historyEmpty = $('historyEmpty');
const $historyToolbar = $('historyToolbar');
const $historyCountLabel = $('historyCountLabel');
const $historyCount = $('historyCount');

// Playlist
const $plCard = $('playlistCard');
const $plItems = $('playlistItems');
const $plItemCount = $('plItemCount');
const $plFormatSelect = $('plFormatSelect');
const $plDownloadBtn = $('plDownloadBtn');

// Chapter options
const $chapterOptions = $('chapterOptions');
const $optEmbed = $('optEmbedChapters');
const $optSplit = $('optSplitChapters');
const $plChapterOptions = $('plChapterOptions');
const $plOptEmbed = $('plOptEmbedChapters');
const $plOptSplit = $('plOptSplitChapters');

// Queue
const $queueToolbar = $('queueToolbar');
const $queueItems = $('queueItems');
const $queueEmpty = $('queueEmpty');
const $queueStatus = $('queueStatus');
const $queueCount = $('queueCount');
const $qRetryFailedBtn = $('qRetryFailedBtn');
const $qClearDoneBtn = $('qClearDoneBtn');
const $qCancelAllBtn = $('qCancelAllBtn');

function switchTab(tabId) {
    document.querySelectorAll('.tab-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.tab === tabId);
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
        panel.classList.toggle('active', panel.id === 'tab-' + tabId);
    });

    if (tabId === 'history') loadHistory();
    if (tabId === 'settings') loadSettings();
    if (tabId === 'about') loadAbout();
}

function addLog(msg, type = '') {
    const now = new Date();
    const time = now.toLocaleTimeString('en-US', {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    });

    const line = document.createElement('div');
    line.className = 'log-line' + (type ? ' ' + type : '');
    line.innerHTML = `<span class="log-time">${time}</span>${escapeHtml(msg)}`;
    $logBody.appendChild(line);
    $logBody.scrollTop = $logBody.scrollHeight;

    while ($logBody.children.length > 200) {
        $logBody.removeChild($logBody.firstChild);
    }
}

function clearLog() {
    $logBody.innerHTML = '';
    addLog('Log cleared');
}

function showToast(msg, type = '') {
    const toast = document.createElement('div');
    toast.className = 'toast' + (type ? ' ' + type : '');
    toast.textContent = msg;
    $toastContainer.appendChild(toast);

    setTimeout(() => {
        toast.classList.add('hiding');
        setTimeout(() => toast.remove(), 150);
    }, 3000);
}

function escapeHtml(str) {
    if (typeof str !== 'string') return '';
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// IPC listeners
window.api.onLog((msg) => {
    let type = '';
    if (msg.includes('✓') || msg.includes('complete') || msg.includes('Completed:')) type = 'success';
    else if (msg.startsWith('Error') || msg.includes('failed') || msg.includes('Failed:')) type = 'error';
    else if (msg.startsWith('[') || msg.startsWith('Downloading ')) {
        type = 'highlight';
    }
    addLog(msg, type);
});

// Queue event listeners
window.api.onQueueUpdate((data) => {
    const wasActive = wasQueueActive;
    const isNowActive = data.isActive;
    const hasCompleted = data.counts.completed > 0;

    queueData = data;
    wasQueueActive = isNowActive;

    renderQueue();
    updateQueueCount();

    // Show toast when queue finishes (was active, now idle, has completed items)
    if (wasActive && !isNowActive && hasCompleted) {
        const { completed, failed } = data.counts;
        if (failed > 0) {
            showToast(`Downloads complete: ${completed} done, ${failed} failed`);
        } else {
            showToast(`${completed} download${completed !== 1 ? 's' : ''} complete ✓`, 'success');
        }
        maybeShowThanks();
    }
});

window.api.onQueueItemUpdate((item) => {
    const idx = queueData.items.findIndex((i) => i.id === item.id);
    if (idx !== -1) queueData.items[idx] = item;
    renderQueueItem(item);
});

// Playlist streaming
window.api.onPlaylistItem(({ item, count }) => {
    if (!playlistItems.find((i) => i.id === item.id)) {
        playlistItems.push(item);
        playlistSelected.add(item.id);
        appendPlaylistItem(item);
        $plItemCount.textContent = `${count} item${count !== 1 ? 's' : ''}`;
        updatePlDownloadBtn();
    }
});

window.api.onScraperItem(({ item, count }) => {
    if (!playlistItems.find((i) => i.id === item.id)) {
        playlistItems.push(item);
        playlistSelected.add(item.id);
        appendPlaylistItem(item);
        $plItemCount.textContent = `${count} post${count !== 1 ? 's' : ''}`;
        updatePlDownloadBtn();
    }
});

// Update notification
window.api.onUpdateAvailable((data) => {
    updateInfo = data;
    addLog(`Update available: v${data.latest}`, 'highlight');
    showUpdateBanner();
});

$url.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doFetch();
});

// Dropping a link fetches it instead of letting the window navigate away
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
    e.preventDefault();
    if ($('customDialog').open) return;
    const dropped = (e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain') || '')
        .split('\n')
        .map((s) => s.trim())
        .find((s) => s && !s.startsWith('#'));
    if (!dropped || !/^https?:\/\//i.test(dropped)) return;
    switchTab('download');
    $url.value = dropped;
    doFetch();
});

// Ctrl+V / Cmd+V on the Download tab fills the URL box even when it isn't focused, like the
// Paste button. Text fields keep their normal paste.
document.addEventListener('paste', (e) => {
    if (!$('tab-download').classList.contains('active') || $('thanksDialog').open || $('customDialog').open) return;
    const focused = document.activeElement;
    if (focused && (focused.matches('input:not([type="checkbox"]), textarea') || focused.isContentEditable)) return;
    e.preventDefault();
    useClipboardText(e.clipboardData.getData('text/plain'));
});

// The Fetch button turns into Stop while a playlist or collection is loading
function onFetchBtn() {
    if (isFetching) stopFetch();
    else doFetch();
}

async function stopFetch() {
    $fetchBtn.disabled = true;
    addLog('Stopping fetch...', 'highlight');
    try {
        await window.api.cancelFetch();
    } catch {
        //
    }
}

async function doFetch() {
    const url = $url.value.trim();
    if (!url) return;

    if (!url.startsWith('http://') && !url.startsWith('https://')) {
        showError('Please enter a valid URL starting with http:// or https://');
        return;
    }

    hideError();

    const options = activeCustomOptions();
    if (options) {
        await saveCustomOptions();
        if (customCheck.error) {
            openCustomDialog();
            showError(customCheck.error);
            return;
        }
    }

    // Instagram collections and playlists use the original blocking flow because they have streaming UI that needs the main panel
    const isInstaCollection = isInstagramCollection(url);
    if (isInstaCollection) {
        if (isFetching) return;
        hideCard();
        hidePlaylist();
        isFetching = true;
        $fetchBtn.disabled = false;
        $fetchBtn.innerHTML = '<span class="spinner"></span> Stop';
        activeFetchId = null;

        try {
            addLog('Detected Instagram saved collection', 'highlight');
            playlistOptions = options;
            await fetchInstaCollection(url);
        } catch (err) {
            handleFetchError(err, url);
        } finally {
            isFetching = false;
            $fetchBtn.disabled = false;
            $fetchBtn.textContent = 'Fetch';
        }
        return;
    }

    let isPlaylist = false;
    try {
        isPlaylist = await window.api.detectPlaylist(url);
    } catch {
        //
    }

    if (isPlaylist) {
        if (isFetching) return;
        hideCard();
        hidePlaylist();
        isFetching = true;
        $fetchBtn.disabled = false;
        $fetchBtn.innerHTML = '<span class="spinner"></span> Stop';
        activeFetchId = null;

        try {
            addLog('Detected playlist URL, fetching items...', 'highlight');
            playlistOptions = options;
            await fetchPlaylist(url, options);
        } catch (err) {
            handleFetchError(err, url);
        } finally {
            isFetching = false;
            $fetchBtn.disabled = false;
            $fetchBtn.textContent = 'Fetch';
        }
        return;
    }

    // Single videos go through the fetch panel, skip a URL that's already being fetched
    const alreadyQueued = fetchQueue.find((item) => item.url === url && item.status === 'fetching');
    if (alreadyQueued) {
        showToast('Already fetching this URL');
        return;
    }

    addToFetchQueue(url, options);
    // The link stays until its fetch succeeds. Selected, so the next paste replaces it.
    showClearBtn();
    $url.select();
}

// Electron prefixes invoke errors with "Error invoking remote method '...': Error: "
function cleanIpcError(msg) {
    return String(msg || '').replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '');
}

function friendlyFetchError(msg) {
    if (msg.includes('yt-dlp not found') || msg.includes('Cannot run yt-dlp')) {
        return 'yt-dlp could not start. Reinstall ArcDLP, or run npm install if you build from source.';
    }
    if (msg.includes('Unsupported URL') || msg.includes('No video formats')) {
        return 'This URL is not supported or the video is unavailable.';
    }
    if (msg.includes('HTTP Error 403') || msg.includes('HTTP Error 429')) {
        return 'Access denied or rate limited. Try again later.';
    }
    if (msg.includes('timed out') || msg.includes('ETIMEDOUT') || msg.includes('ENOTFOUND')) {
        return 'Network error. Check your internet connection.';
    }
    return msg;
}

function handleFetchError(err, url) {
    const msg = cleanIpcError(err.message) || 'Failed to fetch';
    addLog('Fetch failed: ' + msg, 'error');

    hideCard();
    hidePlaylist();
    $empty.style.display = 'block';

    if (isAuthError(msg, url)) {
        showAuthError();
    } else if (msg.includes('Instagram login required') || msg.includes('Sign in via Settings')) {
        showInstaAuthError();
    } else {
        showError(friendlyFetchError(msg));
    }
}

// Fetch Queue

function addToFetchQueue(url, options) {
    const item = {
        id: ++fetchQueueIdCounter,
        url: url,
        customOptions: options,
        status: 'fetching', // fetching | ready | error
        info: null,
        presets: [],
        error: null,
    };
    fetchQueue.push(item);
    renderFetchPanel();
    addLog('Fetching: ' + url, 'highlight');

    if (!isFetchProcessing) {
        processFetchQueue();
    }
}

async function processFetchQueue() {
    if (isFetchProcessing) return;

    const next = fetchQueue.find((item) => item.status === 'fetching');
    if (!next) {
        isFetchProcessing = false;
        return;
    }

    isFetchProcessing = true;

    try {
        const result = await window.api.fetchVideo(next.url, next.customOptions);
        // Item may have been removed while we were fetching
        if (!fetchQueue.find((item) => item.id === next.id)) {
            isFetchProcessing = false;
            processFetchQueue();
            return;
        }

        next.status = 'ready';
        next.info = result.info || null;
        next.presets = result.presets || [];
        next.playlist = result.playlist || null;
        if ($url.value.trim() === next.url) $url.value = '';

        addLog(`Fetched: ${next.playlist ? next.playlist.title : next.info.title}`, 'success');

        // Auto-select the first completed item, or if nothing is currently shown
        // But don't clobber the playlist/collection UI if one is active
        if (!isPlaylistMode) {
            const nothingShown = !activeFetchId || !fetchQueue.find((i) => i.id === activeFetchId && i.status === 'ready');
            if (nothingShown) {
                selectFetchItem(next.id);
            }
        }

        renderFetchPanel();
        updateHistoryCount();
    } catch (err) {
        // item may have been removed
        if (!fetchQueue.find((item) => item.id === next.id)) {
            isFetchProcessing = false;
            processFetchQueue();
            return;
        }

        const msg = cleanIpcError(err.message) || 'Failed to fetch';
        next.status = 'error';
        next.error = friendlyFetchError(msg);
        addLog('Fetch failed: ' + msg, 'error');
        if (isAuthError(msg, next.url)) showAuthError();
        renderFetchPanel();
    }

    isFetchProcessing = false;

    const hasMore = fetchQueue.find((item) => item.status === 'fetching');
    if (hasMore) {
        processFetchQueue();
    }
}

function selectFetchItem(id) {
    const item = fetchQueue.find((i) => i.id === id);
    if (!item || item.status !== 'ready') return;

    activeFetchId = id;
    videoInfo = item.info;
    videoOptions = item.customOptions;
    presets = item.presets;
    selectedPreset = null;
    selectedChapters = { embed: false, split: false };
    isPlaylistMode = false;

    hideError();
    hidePlaylist();
    if (item.playlist) {
        playlistOptions = item.customOptions;
        showPostItems(item.playlist.items);
    } else {
        showCard();
    }
    showClearBtn();
    renderFetchPanel();
}

// Multi-video posts (Instagram carousels, Reddit galleries) reuse the playlist view
function showPostItems(items) {
    isPlaylistMode = true;
    playlistItems = [];
    playlistSelected = new Set();
    playlistChapters = { embed: false, split: false };
    $plItems.innerHTML = '';
    showPlaylist();

    for (const item of items) {
        playlistItems.push(item);
        playlistSelected.add(item.id);
        appendPlaylistItem(item);
    }

    $plItemCount.textContent = `${items.length} video${items.length !== 1 ? 's' : ''}`;
    updatePlDownloadBtn();
    showPlaylistFooter();
}

function removeFetchItem(id) {
    fetchQueue = fetchQueue.filter((i) => i.id !== id);
    if (activeFetchId === id) {
        activeFetchId = null;
        // show next ready item if available, otherwise show empty state
        const nextReady = fetchQueue.find((i) => i.status === 'ready');
        if (nextReady) {
            selectFetchItem(nextReady.id);
        } else {
            hideCard();
            hidePlaylist();
            $empty.style.display = 'block';
            videoInfo = null;
            presets = [];
            selectedPreset = null;
            $clearBtn.style.display = $url.value ? '' : 'none';
        }
    }
    renderFetchPanel();
}

function clearFetchQueue() {
    fetchQueue = [];
    activeFetchId = null;
    renderFetchPanel();
}

function retryFetchItem(id) {
    const item = fetchQueue.find((i) => i.id === id);
    if (!item || item.status !== 'error') return;

    item.status = 'fetching';
    item.error = null;
    // A retry picks up the options as they are now, so a fix takes effect
    item.customOptions = activeCustomOptions();
    renderFetchPanel();
    addLog('Retrying: ' + item.url, 'highlight');

    if (!isFetchProcessing) {
        processFetchQueue();
    }
}

function renderFetchPanel() {
    if (fetchQueue.length === 0) {
        $fetchPanel.classList.remove('visible');
        return;
    }

    $fetchPanel.classList.add('visible');

    $fetchPanelItems.innerHTML = fetchQueue
        .map((item) => {
            const isActive = item.id === activeFetchId;
            const stateClass = item.status === 'error' ? 'error' : item.status === 'fetching' ? 'fetching' : '';
            const activeClass = isActive ? 'active' : '';
            const title = item.info
                ? escapeHtml(item.info.title || 'Untitled')
                : item.playlist
                  ? escapeHtml(item.playlist.title || 'Post')
                  : escapeHtml(truncateUrl(item.url));
            const thumbUrl = item.info?.thumbnail || item.playlist?.items[0]?.thumbnail;

            let thumbHtml;
            if (thumbUrl) {
                thumbHtml = `<img class="fp-item-thumb" src="${escapeHtml(thumbUrl)}" alt="" onerror="this.style.display='none'" />`;
            } else {
                thumbHtml = `<div class="fp-item-thumb-placeholder">${item.status === 'fetching' ? '<div class="fp-item-spinner"></div>' : '🎬'}</div>`;
            }

            let statusHtml;
            if (item.status === 'fetching') {
                statusHtml = '<span class="fp-item-status fetching-status">Fetching...</span>';
            } else if (item.status === 'error') {
                statusHtml = `<span class="fp-item-status error-status" title="${escapeHtml(item.error)}">${escapeHtml(truncateText(item.error, 30))}</span>`;
            } else if (item.playlist) {
                const n = item.playlist.items.length;
                statusHtml = `<span class="fp-item-status ready-status">${n} video${n !== 1 ? 's' : ''}</span>`;
            } else {
                const source = item.info?.extractor_key || '';
                const duration = item.info?.duration_string || '';
                const parts = [source, duration].filter(Boolean).join(' · ');
                statusHtml = `<span class="fp-item-status ready-status">${escapeHtml(parts) || 'Ready'}</span>`;
            }

            let actionsHtml = '';
            if (item.status === 'error') {
                actionsHtml = `<button class="fp-item-remove" data-action="retry" data-id="${item.id}" title="Retry">↻</button>`;
            }
            actionsHtml += `<button class="fp-item-remove" data-action="remove" data-id="${item.id}" title="Remove">×</button>`;

            return `
                <div class="fp-item ${stateClass} ${activeClass}" data-id="${item.id}">
                    ${thumbHtml}
                    <div class="fp-item-info">
                        <div class="fp-item-title">${title}</div>
                        ${statusHtml}
                    </div>
                    ${actionsHtml}
                </div>`;
        })
        .join('');

    $fetchPanelItems.querySelectorAll('.fp-item').forEach((el) => {
        el.addEventListener('click', (e) => {
            if (e.target.closest('[data-action]')) return;
            const id = parseInt(el.dataset.id);
            selectFetchItem(id);
        });
    });

    $fetchPanelItems.querySelectorAll('[data-action="remove"]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            removeFetchItem(parseInt(btn.dataset.id));
        });
    });

    $fetchPanelItems.querySelectorAll('[data-action="retry"]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            retryFetchItem(parseInt(btn.dataset.id));
        });
    });
}

function truncateUrl(url) {
    try {
        const u = new URL(url);
        const path = u.pathname.length > 20 ? u.pathname.slice(0, 20) + '...' : u.pathname;
        return u.hostname + path;
    } catch {
        return url.length > 40 ? url.slice(0, 40) + '...' : url;
    }
}

function truncateText(text, max) {
    if (!text) return '';
    return text.length > max ? text.slice(0, max - 3) + '...' : text;
}

function doClear() {
    $url.value = '';
    hideError();
    hideCard();
    hidePlaylist();
    $empty.style.display = 'block';
    videoInfo = null;
    presets = [];
    selectedPreset = null;
    activeFetchId = null;
    $clearBtn.style.display = 'none';
    renderFetchPanel();
    $url.focus();
}

// Shared by the Paste button and Ctrl+V. Fills the URL box only, fetching stays a click.
function useClipboardText(text) {
    const url = (text || '').trim();
    if (!url) return;
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
        showError('Please enter a valid URL starting with http:// or https://');
        return;
    }
    hideError();
    $url.value = url;
    $url.focus();
}

function doPaste() {
    navigator.clipboard
        .readText()
        .then(useClipboardText)
        .catch((err) => {
            showError('Failed to read clipboard: ' + err.message);
        });
}

function showClearBtn() {
    $clearBtn.style.display = '';
}

async function fetchPlaylist(url, options) {
    isPlaylistMode = true;
    playlistItems = [];
    playlistSelected = new Set();
    $plItems.innerHTML = '';

    showPlaylist();

    const result = await window.api.fetchPlaylist(url, options);
    if (result.cancelled) addLog('Playlist fetch stopped, showing what was found', 'highlight');

    for (const item of result.items) {
        if (!playlistItems.find((i) => i.id === item.id)) {
            playlistItems.push(item);
            playlistSelected.add(item.id);
            appendPlaylistItem(item);
        }
    }

    $plItemCount.textContent = `${playlistItems.length} item${playlistItems.length !== 1 ? 's' : ''}`;
    updatePlDownloadBtn();
    showPlaylistFooter();
    showClearBtn();
    addLog(`Playlist loaded: ${playlistItems.length} items`, 'success');
}

async function fetchInstaCollection(url) {
    const instaAuth = await window.api.checkInstaAuth();
    if (!instaAuth) {
        throw new Error('Instagram login required. Sign in via Settings first.');
    }

    isPlaylistMode = true;
    playlistItems = [];
    playlistSelected = new Set();
    $plItems.innerHTML = '';

    showPlaylist();

    const badge = document.querySelector('.playlist-badge');
    if (badge) badge.textContent = 'COLLECTION';

    addLog('Scraping collection page (this may take a moment)...', 'highlight');

    const result = await window.api.scrapeCollection(url);

    for (const item of result.items) {
        if (!playlistItems.find((i) => i.id === item.id)) {
            playlistItems.push(item);
            playlistSelected.add(item.id);
            appendPlaylistItem(item);
        }
    }

    $plItemCount.textContent = `${playlistItems.length} post${playlistItems.length !== 1 ? 's' : ''}`;
    updatePlDownloadBtn();
    showPlaylistFooter();
    showClearBtn();
    addLog(`Collection scraped: ${playlistItems.length} posts`, 'success');
}

function isInstagramCollection(url) {
    if (!url) return false;
    try {
        const u = new URL(url);
        return u.hostname.includes('instagram.com') && u.pathname.includes('/saved/');
    } catch {
        return false;
    }
}

// Video Card
function showCard() {
    $empty.style.display = 'none';
    $plCard.classList.remove('visible');

    $thumbWrap.classList.remove('broken');
    $vThumb.src = '';
    if (videoInfo.thumbnail) {
        $vThumb.src = videoInfo.thumbnail;
        $vThumb.onerror = () => {
            $thumbWrap.classList.add('broken');
        };
    } else {
        $thumbWrap.classList.add('broken');
    }

    $vDuration.textContent = videoInfo.duration_string || '';
    $vDuration.style.display = videoInfo.duration_string ? 'block' : 'none';
    $vTitle.textContent = videoInfo.title || 'Untitled';
    $vChannel.textContent = videoInfo.uploader || videoInfo.channel || '';

    const meta = [];
    if (videoInfo.extractor_key) {
        meta.push(`<span class="meta-item"><span class="meta-badge">${escapeHtml(videoInfo.extractor_key)}</span></span>`);
    }
    if (videoInfo.live_status === 'is_live') {
        meta.push(`<span class="meta-item"><span class="meta-badge live">LIVE</span></span>`);
    }
    if (videoInfo.webpage_url_domain) {
        meta.push(`<span class="meta-item">${escapeHtml(videoInfo.webpage_url_domain)}</span>`);
    }
    if (videoInfo.view_count) {
        meta.push(`<span class="meta-item">${formatNumber(videoInfo.view_count)} views</span>`);
    }
    if (videoInfo.like_count) {
        meta.push(`<span class="meta-item">👍 ${formatNumber(videoInfo.like_count)}</span>`);
    }
    if (videoInfo.upload_date) {
        meta.push(`<span class="meta-item">${formatDate(videoInfo.upload_date)}</span>`);
    }
    $vMeta.innerHTML = meta.join('<span class="meta-sep">·</span>');

    const videoPresets = presets.filter((p) => p.type === 'video');
    const audioPresets = presets.filter((p) => p.type === 'audio');

    $vidFmts.innerHTML = videoPresets.map((p) => formatOptionHTML(p, '🎬')).join('');
    $audFmts.innerHTML = audioPresets.map((p) => formatOptionHTML(p, '♫')).join('');

    $card.querySelectorAll('.format-option').forEach((el) => {
        el.addEventListener('click', () => selectFormat(el.dataset.id));
    });

    if (videoPresets.length > 0) {
        selectFormat(videoPresets[0].id);
    } else if (audioPresets.length > 0) {
        selectFormat(audioPresets[0].id);
    }

    $dlBtn.disabled = false;
    $dlBtn.className = 'btn-download';
    $dlBtn.textContent = 'Add to Queue';

    $card.classList.add('visible');
    updateChapterOptions();
}

// Shown only when the video has chapters. Split takes over from Embed, so Embed is locked while Split is on.
function updateChapterOptions() {
    if (!$chapterOptions) return;
    const hasChapters = Array.isArray(videoInfo?.chapters) && videoInfo.chapters.length > 0;
    $chapterOptions.style.display = hasChapters ? '' : 'none';
    if (!$optEmbed || !$optSplit) return;
    $optEmbed.checked = selectedChapters.embed || selectedChapters.split;
    $optEmbed.disabled = selectedChapters.split;
    $optSplit.checked = selectedChapters.split;
}

$optEmbed.addEventListener('change', (e) => {
    selectedChapters.embed = e.target.checked;
    updateChapterOptions();
});
$optSplit.addEventListener('change', (e) => {
    selectedChapters.split = e.target.checked;
    updateChapterOptions();
});
$plOptEmbed.addEventListener('change', (e) => {
    playlistChapters.embed = e.target.checked;
    updatePlChapterOptions();
});
$plOptSplit.addEventListener('change', (e) => {
    playlistChapters.split = e.target.checked;
    updatePlChapterOptions();
});

// Playlist items aren't fetched one by one, so chapters aren't known up front and the options always show
function updatePlChapterOptions() {
    if (!$plChapterOptions) return;
    $plChapterOptions.style.display = '';
    if (!$plOptEmbed || !$plOptSplit) return;
    $plOptEmbed.checked = playlistChapters.embed || playlistChapters.split;
    $plOptEmbed.disabled = playlistChapters.split;
    $plOptSplit.checked = playlistChapters.split;
}

function formatNumber(n) {
    if (!n && n !== 0) return '';
    if (n >= 1e9) return (n / 1e9).toFixed(1) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return n.toLocaleString();
}

function formatDate(yyyymmdd) {
    if (!yyyymmdd || yyyymmdd.length !== 8) return yyyymmdd || '';
    try {
        const y = parseInt(yyyymmdd.slice(0, 4));
        const m = parseInt(yyyymmdd.slice(4, 6)) - 1;
        const d = parseInt(yyyymmdd.slice(6, 8));
        return new Date(y, m, d).toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
        });
    } catch {
        return yyyymmdd;
    }
}

function formatOptionHTML(p, icon) {
    const tag = p.tag ? `<span class="tag">${escapeHtml(p.tag)}</span>` : '';
    const size = p.size ? escapeHtml(p.size) : '';
    const label =
        p.type === 'audio'
            ? p.tag
                ? `${escapeHtml(p.label)} · ${escapeHtml(p.tag)}`
                : escapeHtml(p.label)
            : `${escapeHtml(p.label)} ${tag}`;
    return `
        <div class="format-option" data-id="${escapeHtml(p.id)}">
            <div class="format-radio"></div>
            <div class="format-icon">${icon}</div>
            <div class="format-label">${label}</div>
            <div class="format-size">${size}</div>
        </div>`;
}

function selectFormat(id) {
    selectedPreset = presets.find((p) => p.id === id) || null;
    $card.querySelectorAll('.format-option').forEach((el) => {
        el.classList.toggle('selected', el.dataset.id === id);
    });
}

function hideCard() {
    $card.classList.remove('visible');
    if (!isPlaylistMode) $empty.style.display = 'block';
}

async function doDownload() {
    if (!videoInfo || !selectedPreset) return;

    $dlBtn.disabled = true;
    $dlBtn.textContent = 'Adding...';

    const isAudio = selectedPreset.type === 'audio';

    try {
        await window.api.queueAdd([
            {
                url: videoInfo.webpage_url,
                title: videoInfo.title,
                thumbnail: videoInfo.thumbnail,
                formatId: selectedPreset.formatId,
                extractAudio: isAudio,
                audioFormat: isAudio ? selectedPreset.audioFormat || 'mp3' : undefined,
                embedChapters: selectedChapters.embed,
                splitChapters: selectedChapters.split,
                customOptions: videoOptions,
            },
        ]);

        addLog(`Added to queue: ${videoInfo.title}`, 'highlight');
        showToast('Added to queue');

        // Remove from fetch panel and load next ready item
        if (activeFetchId) {
            const removedId = activeFetchId;
            fetchQueue = fetchQueue.filter((i) => i.id !== removedId);
            activeFetchId = null;

            const nextReady = fetchQueue.find((i) => i.status === 'ready');
            if (nextReady) {
                selectFetchItem(nextReady.id);
            } else {
                videoInfo = null;
                presets = [];
                selectedPreset = null;
                hideCard();
                $clearBtn.style.display = $url.value ? '' : 'none';
                if (fetchQueue.length === 0) {
                    $empty.style.display = 'block';
                }
            }
            renderFetchPanel();
        }

        // Auto-switch to queue tab on first add, but only if no more items need attention
        const hasMoreFetchItems = fetchQueue.some((i) => i.status === 'ready' || i.status === 'fetching');
        if (!hasAutoSwitchedToQueue && !hasMoreFetchItems) {
            hasAutoSwitchedToQueue = true;
            switchTab('queue');
        }

        // Reset button after brief feedback
        setTimeout(() => {
            $dlBtn.disabled = false;
            $dlBtn.className = 'btn-download';
            $dlBtn.textContent = 'Add to Queue';
        }, 1500);
    } catch (err) {
        showError(err.message || 'Failed to add to queue');
        addLog('Queue error: ' + (err.message || 'Unknown'), 'error');
        $dlBtn.disabled = false;
        $dlBtn.textContent = 'Add to Queue';
    }
}

function showPlaylist() {
    $empty.style.display = 'none';
    $card.classList.remove('visible');
    $plCard.classList.add('visible');
    $('plFooter').style.display = 'none'; // hidden until fetch completes
    $('plDock').style.display = 'none';
}

function showPlaylistFooter() {
    $('plFooter').style.display = '';
    $('plDock').style.display = '';
    updatePlChapterOptions();
}

function hidePlaylist() {
    $plCard.classList.remove('visible');
    $('plFooter').style.display = 'none';
    $('plDock').style.display = 'none';
    playlistItems = [];
    playlistSelected = new Set();
    playlistChapters = { embed: false, split: false };
    isPlaylistMode = false;
    const badge = document.querySelector('.playlist-badge');
    if (badge) badge.textContent = 'PLAYLIST';
}

function appendPlaylistItem(item) {
    const el = document.createElement('div');
    el.className = 'pl-item';
    el.dataset.id = item.id;

    const checked = playlistSelected.has(item.id) ? 'checked' : '';
    const duration = item.duration_string || '';
    const title = escapeHtml(item.title || 'Untitled');
    const idx = item._playlist_index || playlistItems.length;
    const thumb = item.thumbnail ? escapeHtml(item.thumbnail) : '';

    el.innerHTML = `
        <label class="pl-item-check">
            <input type="checkbox" ${checked} />
            <span class="pl-check-box"></span>
        </label>
        <span class="pl-item-idx">${escapeHtml(String(idx))}</span>
        <div class="pl-item-thumb">
            ${thumb ? `<img src="${thumb}" alt="" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';" /><span class="pl-item-thumb-fallback">🎬</span>` : `<span class="pl-item-thumb-fallback" style="display:flex;">🎬</span>`}
        </div>
        <div class="pl-item-info">
            <div class="pl-item-title">${title}</div>
            <div class="pl-item-meta">${escapeHtml(duration)}</div>
        </div>
    `;
    // Ids come from the site, so they never go into inline handler code
    el.querySelector('input[type="checkbox"]').addEventListener('change', (e) => togglePlaylistItem(item.id, e.target.checked));
    $plItems.appendChild(el);
}

function togglePlaylistItem(id, checked) {
    if (checked) playlistSelected.add(id);
    else playlistSelected.delete(id);
    updatePlDownloadBtn();
}

function playlistSelectAll() {
    playlistItems.forEach((item) => playlistSelected.add(item.id));
    $plItems.querySelectorAll('input[type="checkbox"]').forEach((cb) => (cb.checked = true));
    updatePlDownloadBtn();
}

function playlistDeselectAll() {
    playlistSelected.clear();
    $plItems.querySelectorAll('input[type="checkbox"]').forEach((cb) => (cb.checked = false));
    updatePlDownloadBtn();
}

function updatePlDownloadBtn() {
    const count = playlistSelected.size;
    $plDownloadBtn.textContent = count > 0 ? `Add ${count} item${count !== 1 ? 's' : ''} to Queue` : 'Select items to download';
    $plDownloadBtn.disabled = count === 0;
}

async function doPlaylistDownload() {
    if (playlistSelected.size === 0) return;

    const selected = playlistItems.filter((item) => playlistSelected.has(item.id));
    const opt = $plFormatSelect.options[$plFormatSelect.selectedIndex];
    const formatId = opt.value;
    const isAudio = opt.dataset.audio === 'true';

    $plDownloadBtn.disabled = true;
    $plDownloadBtn.textContent = 'Adding to queue...';

    try {
        const queueItems = selected.map((item) => ({
            url: item.webpage_url || item.url,
            title: item.title,
            thumbnail: item.thumbnail,
            formatId: formatId,
            extractAudio: isAudio,
            audioFormat: isAudio ? opt.dataset.format || 'mp3' : undefined,
            playlistItem: item.playlistItem || undefined,
            embedChapters: playlistChapters.embed,
            splitChapters: playlistChapters.split,
            customOptions: playlistOptions,
        }));

        await window.api.queueAdd(queueItems);
        addLog(`Added ${queueItems.length} items to queue`, 'success');
        showToast(`Added ${queueItems.length} item${queueItems.length !== 1 ? 's' : ''} to queue`);

        // A multi-video post came from the fetch panel, clear it like a single video
        const activePost = fetchQueue.find((i) => i.id === activeFetchId && i.playlist);
        if (activePost) removeFetchItem(activePost.id);

        if (!hasAutoSwitchedToQueue) {
            hasAutoSwitchedToQueue = true;
            switchTab('queue');
        }
    } catch (err) {
        showError(err.message || 'Failed to add to queue');
        addLog('Queue error: ' + (err.message || 'Unknown'), 'error');
    } finally {
        $plDownloadBtn.disabled = false;
        updatePlDownloadBtn();
    }
}

// Queue (own tab)
function updateQueueCount() {
    const { counts } = queueData;
    const active = counts.downloading + counts.pending;
    if (active > 0) {
        $queueCount.textContent = active;
        $queueCount.style.display = 'inline-block';
    } else {
        $queueCount.style.display = 'none';
    }
}

function renderQueue() {
    const { items, counts, isActive } = queueData;

    if (items.length === 0) {
        $queueToolbar.style.display = 'none';
        $queueItems.innerHTML = '';
        $queueEmpty.style.display = 'block';
        return;
    }

    $queueEmpty.style.display = 'none';
    $queueToolbar.style.display = 'flex';

    const statusParts = [];
    if (counts.downloading > 0) {
        statusParts.push(`${counts.downloading} downloading`);
    }
    if (counts.pending > 0) statusParts.push(`${counts.pending} waiting`);
    if (counts.completed > 0) statusParts.push(`${counts.completed} done`);
    if (counts.failed > 0) statusParts.push(`${counts.failed} failed`);
    $queueStatus.textContent = statusParts.join(' · ') || '0 items';

    $qCancelAllBtn.style.display = isActive ? 'inline-block' : 'none';
    $qRetryFailedBtn.style.display = counts.failed > 0 ? 'inline-block' : 'none';
    $qClearDoneBtn.style.display = counts.completed > 0 || (counts.failed > 0 && !isActive) ? 'inline-block' : 'none';

    $queueItems.innerHTML = items.map((item) => queueItemHTML(item)).join('');
    attachQueueListeners();
}

function queueItemHTML(item) {
    const stateClass = `q-state-${item.state}`;
    const title = escapeHtml(item.title || 'Untitled');

    let statusHTML = '';
    let actionsHTML = '';
    let progressHTML = '';

    if (item.state === 'pending') {
        statusHTML = '<span class="q-item-status waiting">Waiting...</span>';
        actionsHTML = `<button class="q-item-remove" data-id="${item.id}" title="Remove">×</button>`;
    } else if (item.state === 'downloading') {
        const pct = item.progress?.percent || '0%';
        const speed = item.progress?.speed || '';
        const eta = item.progress?.eta || '';
        const stage = item.progress?.stage || '';
        const pctNum = stage ? 100 : parseFloat(pct) || 0;
        const detail = [speed, eta ? 'ETA ' + eta : ''].filter(Boolean).join(' · ');

        // Merging and converting report no percentage, show the step instead so it doesn't look stuck
        statusHTML = stage
            ? `<span class="q-item-status downloading">${escapeHtml(stage)}...</span>`
            : `<span class="q-item-status downloading">${escapeHtml(pct)}${detail ? ' · ' + escapeHtml(detail) : ''}</span>`;
        progressHTML = `<div class="q-item-progress-track"><div class="q-item-progress-fill" style="width:${pctNum}%"></div></div>`;
        actionsHTML = `<button class="q-item-cancel" title="Skip this item">⏭</button>`;
    } else if (item.state === 'completed') {
        statusHTML = '<span class="q-item-status completed">Complete ✓</span>';
        actionsHTML = `<button class="q-item-open-folder" title="Open folder" onclick="doOpenFolder()">📂</button><button class="q-item-remove" data-id="${item.id}" title="Remove">×</button>`;
    } else if (item.state === 'failed') {
        const errText = escapeHtml(item.error || 'Failed');
        statusHTML = `<span class="q-item-status failed" title="${errText}">${errText}</span>`;
        actionsHTML = `<button class="q-item-retry" data-id="${item.id}" title="Retry">↻</button><button class="q-item-remove" data-id="${item.id}" title="Remove">×</button>`;
    }

    return `
        <div class="q-item ${stateClass}" data-id="${item.id}">
            <div class="q-item-info">
                <div class="q-item-title">${title}</div>
                ${statusHTML}
            </div>
            <div class="q-item-actions">${actionsHTML}</div>
            ${progressHTML}
        </div>`;
}

function renderQueueItem(item) {
    const el = $queueItems.querySelector(`.q-item[data-id="${item.id}"]`);
    if (!el) return;

    const newEl = document.createElement('div');
    newEl.innerHTML = queueItemHTML(item);
    const replacement = newEl.firstElementChild;
    el.replaceWith(replacement);
    attachQueueListenersOn(replacement);
}

function attachQueueListeners() {
    $queueItems.querySelectorAll('.q-item').forEach(attachQueueListenersOn);
}

function attachQueueListenersOn(el) {
    el.querySelectorAll('.q-item-retry').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            doRetryItem(parseInt(btn.dataset.id));
        });
    });
    el.querySelectorAll('.q-item-remove').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            doRemoveItem(parseInt(btn.dataset.id));
        });
    });
    el.querySelectorAll('.q-item-cancel').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            doCancelCurrent();
        });
    });
}

async function doRetryItem(id) {
    try {
        await window.api.queueRetry(id);
    } catch (e) {
        addLog('Retry failed: ' + e.message, 'error');
    }
}

async function doRemoveItem(id) {
    try {
        await window.api.queueRemove(id);
    } catch (e) {
        addLog('Remove failed: ' + e.message, 'error');
    }
}

async function doCancelCurrent() {
    try {
        await window.api.queueCancelCurrent();
    } catch (e) {
        addLog('Cancel failed: ' + e.message, 'error');
    }
}

async function doCancelAll() {
    try {
        await window.api.queueCancelAll();
        addLog('Queue cancelled', 'highlight');
    } catch (e) {
        addLog('Cancel all failed: ' + e.message, 'error');
    }
}

async function doRetryFailed() {
    try {
        await window.api.queueRetryFailed();
        addLog('Retrying failed items...', 'highlight');
    } catch (e) {
        addLog('Retry failed: ' + e.message, 'error');
    }
}

async function doClearCompleted() {
    try {
        await window.api.queueClearCompleted();
        addLog('Cleared completed items');
    } catch (e) {
        addLog('Clear failed: ' + e.message, 'error');
    }
}

function showError(msg) {
    $error.innerHTML = '';
    $error.textContent = msg;
    $error.classList.add('visible');
    $error.classList.remove('auth-error');
}

function showAuthError() {
    const text = isSignedIn ? 'This video requires sign-in. Your session may have expired. ' : 'This video requires sign-in. ';
    const btnLabel = isSignedIn ? 'Sign in again' : 'Sign in to YouTube';
    $error.innerHTML = escapeHtml(text) + `<button class="auth-error-btn" onclick="doLogin()">${btnLabel}</button>`;
    $error.classList.add('visible', 'auth-error');
}

function hideError() {
    $error.classList.remove('visible', 'auth-error');
    $error.innerHTML = '';
}

function isAuthError(msg, fetchedUrl) {
    if (!msg) return false;
    // Auth errors only make sense for YouTube
    const url = (fetchedUrl || $url.value || '').toLowerCase();
    const isYouTube = url.includes('youtube.com') || url.includes('youtu.be');
    if (!isYouTube) return false;

    const m = msg.toLowerCase();
    return (
        m.includes('sign in to confirm your age') ||
        m.includes('private video') ||
        m.includes("this video is available to this channel's members") ||
        m.includes('this playlist is private') ||
        m.includes('join this channel') ||
        m.includes('http error 403')
    );
}

async function doLogin() {
    hideError();
    addLog('Opening YouTube sign-in...', 'highlight');
    try {
        const success = await window.api.login();
        isSignedIn = success;
        updateAuthUI();
        if (success) {
            addLog('Signed in to YouTube ✓', 'success');
        }
    } catch (e) {
        addLog('Sign-in failed: ' + e.message, 'error');
    }
}

async function doLogout() {
    try {
        await window.api.logout();
        isSignedIn = false;
        updateAuthUI();
        addLog('Signed out of YouTube');
    } catch (e) {
        addLog('Sign-out failed: ' + e.message, 'error');
    }
}

function updateAuthUI() {
    const el = $('authStatus');
    if (!el) return;
    if (isSignedIn) {
        el.innerHTML = '<span class="auth-signed-in">Signed in to YouTube</span>';
        $('authActionBtn').textContent = 'Sign out';
        $('authActionBtn').onclick = doLogout;
    } else {
        el.innerHTML = '<span class="auth-signed-out">Not signed in</span>';
        $('authActionBtn').textContent = 'Sign in';
        $('authActionBtn').onclick = doLogin;
    }
}

// Instagram auth

function showInstaAuthError() {
    const text = isInstaSignedIn
        ? 'This collection requires Instagram sign-in. Your session may have expired. '
        : 'Instagram sign-in required to access saved collections. ';
    const btnLabel = isInstaSignedIn ? 'Sign in again' : 'Sign in to Instagram';
    $error.innerHTML = escapeHtml(text) + `<button class="auth-error-btn" onclick="doInstaLogin()">${btnLabel}</button>`;
    $error.classList.add('visible', 'auth-error');
}

async function doInstaLogin() {
    hideError();
    addLog('Opening Instagram sign-in...', 'highlight');
    try {
        const success = await window.api.instaLogin();
        isInstaSignedIn = success;
        updateInstaAuthUI();
        if (success) {
            addLog('Signed in to Instagram ✓', 'success');
        }
    } catch (e) {
        addLog('Instagram sign-in failed: ' + e.message, 'error');
    }
}

async function doInstaLogout() {
    try {
        await window.api.instaLogout();
        isInstaSignedIn = false;
        updateInstaAuthUI();
        addLog('Signed out of Instagram');
    } catch (e) {
        addLog('Instagram sign-out failed: ' + e.message, 'error');
    }
}

function updateInstaAuthUI() {
    const el = $('instaAuthStatus');
    if (!el) return;
    if (isInstaSignedIn) {
        el.innerHTML = '<span class="auth-signed-in">Signed in to Instagram</span>';
        $('instaAuthActionBtn').textContent = 'Sign out';
        $('instaAuthActionBtn').onclick = doInstaLogout;
    } else {
        el.innerHTML = '<span class="auth-signed-out">Not signed in</span>';
        $('instaAuthActionBtn').textContent = 'Sign in';
        $('instaAuthActionBtn').onclick = doInstaLogin;
    }
}

async function doOpenFolder() {
    window.api.openFolder();
}

async function doChooseFolder() {
    try {
        const newPath = await window.api.chooseDownloadPath();
        $('settingsPath').textContent = newPath;
        addLog('Download folder changed: ' + newPath, 'success');
    } catch (e) {
        addLog('Failed to change folder: ' + e.message, 'error');
    }
}

async function doSaveProxy() {
    try {
        const url = await window.api.setProxy($('proxyInput').value.trim());
        $('proxyInput').value = url;
        addLog(url ? 'Proxy set: ' + url : 'Proxy cleared', 'success');
        showToast(url ? 'Proxy saved' : 'Proxy cleared');
    } catch (e) {
        const msg = cleanIpcError(e.message);
        addLog('Failed to save proxy: ' + msg, 'error');
        showToast(msg, 'error');
    }
}

async function doUpdateYtdlp() {
    const btn = $('ytdlpUpdateBtn');
    btn.disabled = true;
    btn.textContent = 'Updating...';
    try {
        const result = await window.api.updateYtdlp();
        showToast(result.updated ? `yt-dlp updated to ${result.version}` : 'yt-dlp is up to date', 'success');
        await loadSettings();
    } catch (e) {
        const msg = cleanIpcError(e.message);
        addLog('yt-dlp update failed: ' + msg, 'error');
        showToast('yt-dlp update failed', 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Update';
    }
}

function openExternal(url) {
    window.api.openExternal(url);
}

async function loadHistory() {
    try {
        historyCache = await window.api.getHistory();
    } catch (e) {
        addLog('History load error: ' + e.message, 'error');
        historyCache = [];
    }
    renderHistory();
}

function renderHistory() {
    const list = historyCache;
    updateHistoryCount();

    if (list.length === 0) {
        $historyToolbar.style.display = 'none';
        $historyList.innerHTML = '';
        $historyEmpty.style.display = 'block';
        return;
    }

    $historyEmpty.style.display = 'none';
    $historyToolbar.style.display = 'flex';
    $historyCountLabel.textContent = `${list.length} item${list.length !== 1 ? 's' : ''}`;

    $historyList.innerHTML = list
        .map((entry, idx) => {
            const info = entry.info || {};
            const ago = timeAgo(entry.fetchedAt);
            const source = info.extractor_key || '';
            const uploader = info.uploader || info.channel || '';
            const thumb = info.thumbnail || '';
            const title = info.title || 'Untitled';
            const id = info.id || '';
            const ext = info.extractor_key || '';
            const duration = info.duration_string || '';

            const subParts = [];
            if (source) {
                subParts.push(`<span class="source-badge">${escapeHtml(source)}</span>`);
            }
            if (uploader) subParts.push(escapeHtml(uploader));
            if (duration) subParts.push(escapeHtml(duration));
            subParts.push(ago);

            return `
            <div class="history-item" data-idx="${idx}">
                ${
                    thumb
                        ? `<img class="history-thumb" src="${escapeHtml(
                              thumb,
                          )}" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';" /><div class="history-thumb-error">🎬</div>`
                        : `<div class="history-thumb-error" style="display:flex;">🎬</div>`
                }
                <div class="history-info">
                    <div class="history-title">${escapeHtml(title)}</div>
                    <div class="history-sub">${subParts.join(' <span class="meta-sep">·</span> ')}</div>
                </div>
                <div class="history-actions">
                    <button class="history-remove" data-id="${escapeHtml(id)}" data-ext="${escapeHtml(ext)}" title="Remove">×</button>
                </div>
            </div>`;
        })
        .join('');

    $historyList.querySelectorAll('.history-item').forEach((el) => {
        el.addEventListener('click', (e) => {
            if (e.target.closest('.history-remove')) return;
            const idx = parseInt(el.dataset.idx);
            if (historyCache[idx]) loadFromHistory(idx);
        });
    });

    $historyList.querySelectorAll('.history-remove').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            removeHistoryItem(btn.dataset.id, btn.dataset.ext);
        });
    });
}

function loadFromHistory(idx) {
    const entry = historyCache[idx];
    if (!entry || !entry.info) return;

    // Queue-completed items have no presets - just set the URL and let user fetch
    if (!entry.presets || entry.presets.length === 0) {
        $url.value = entry.info.webpage_url || '';
        hideError();
        hidePlaylist();
        hideCard();
        $empty.style.display = 'block';
        switchTab('download');
        addLog('URL loaded from history - click Fetch to get video info', 'highlight');
        return;
    }

    addLog('Loaded from history: ' + entry.info.title, 'highlight');

    videoInfo = entry.info;
    videoOptions = activeCustomOptions();
    presets = entry.presets;
    selectedPreset = null;
    selectedChapters = { embed: false, split: false };
    isPlaylistMode = false;
    activeFetchId = null;

    $url.value = videoInfo.webpage_url || '';
    hideError();
    hidePlaylist();
    switchTab('download');
    showCard();
    showClearBtn();
    renderFetchPanel();
}

async function removeHistoryItem(videoId, extractorKey) {
    try {
        historyCache = await window.api.removeHistory(videoId, extractorKey);
        renderHistory();
        addLog('Removed from history');
    } catch (e) {
        addLog('Failed to remove: ' + e.message, 'error');
    }
}

async function doClearHistory() {
    try {
        historyCache = await window.api.clearHistory();
        renderHistory();
        addLog('History cleared');
    } catch (e) {
        addLog('Failed to clear history: ' + e.message, 'error');
    }
}

function updateHistoryCount() {
    const count = historyCache.length;
    if (count > 0) {
        $historyCount.textContent = count;
        $historyCount.style.display = 'inline-block';
    } else {
        $historyCount.style.display = 'none';
    }
}

function timeAgo(ts) {
    if (!ts) return '';
    const diff = Date.now() - ts;
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return mins + 'm ago';
    const hours = Math.floor(mins / 60);
    if (hours < 24) return hours + 'h ago';
    const days = Math.floor(hours / 24);
    if (days < 7) return days + 'd ago';
    if (days < 30) return Math.floor(days / 7) + 'w ago';
    return Math.floor(days / 30) + 'mo ago';
}

// Custom yt-dlp options

const COMMON_OPTIONS = [
    ['-o "My video.%(ext)s"', 'Set the file name. For playlists keep %(title)s in it, or items get skipped'],
    ['--replace-in-metadata title ".+" "My video"', 'Set the title'],
    ['--embed-metadata', 'Write title and other details into the file'],
    ['--embed-metadata --postprocessor-args "Metadata:-metadata:s:a:0 language=eng"', 'Tag the first audio track as English'],
    ['--referer "https://example.com/"', 'Send the page the video is on, often needed for m3u8 links'],
    ['--user-agent "Mozilla/5.0"', 'Identify as a different browser'],
    ['--add-header "Authorization: Bearer TOKEN"', 'Send any extra header, repeat for more'],
    ['--cookies "/full/path/to/cookies.txt"', 'Use a cookies file exported from your browser'],
    ['--cookies-from-browser firefox', 'Read cookies from a browser. Chrome often fails on Windows'],
    ['-N 4', 'Download 4 fragments at once (HLS and DASH)'],
    ['--limit-rate 2M', 'Limit download speed'],
    ['--retries 20 --fragment-retries 20', 'Retry more than the default 10 times'],
    ['--retry-sleep 5', 'Wait 5 seconds between retries'],
    ['--abort-on-unavailable-fragments', 'Fail instead of saving a video with gaps'],
    ['--merge-output-format mkv', 'Save merged video and audio as MKV'],
    ['--hls-use-mpegts', 'Use MPEG-TS for HLS, so a partial file can still play'],
    ['--live-from-start', 'Record a live stream from the beginning (few sites). Cancel deletes the recording'],
    ['--write-subs --sub-langs en --embed-subs', 'Add English subtitles when the site has them'],
];

function activeCustomOptions() {
    return customOptions.enabled ? customOptions.text.trim() : '';
}

async function saveCustomOptions() {
    const { text, enabled } = customOptions;
    const result = await window.api.setCustomOptions(text, enabled);
    // Skip a reply that arrives after further typing
    if (text !== customOptions.text) return;
    customCheck = result;
    renderCustomOptions();
}

function renderCustomOptions() {
    const active = !!activeCustomOptions();
    const { flags, error } = customCheck;

    $('customToggle').checked = customOptions.enabled;
    $('customError').textContent = error || '';
    $('customBadge').style.display = active ? 'flex' : 'none';

    const summary = error ? 'Custom options need fixing' : `Custom yt-dlp options on: ${[...new Set(flags)].join(' ')}`;
    $('customBadgeText').textContent = summary;
}

function openCustomDialog() {
    const dialog = $('customDialog');
    if (!dialog.open) dialog.showModal();
}

function closeCustomDialog() {
    $('customDialog').close();
}

// Close on a press outside the box. Pressing, not clicking, so a text selection dragged out keeps it open.
$('customDialog').addEventListener('pointerdown', (e) => {
    if (e.target !== e.currentTarget) return;
    const r = e.currentTarget.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside) closeCustomDialog();
});

function setCustomText(text) {
    // Typing into an empty box switches the options on
    if (!customOptions.text.trim() && text.trim()) customOptions.enabled = true;
    customOptions.text = text;
    saveCustomOptions();
}

function setCustomEnabled(enabled) {
    customOptions.enabled = enabled;
    saveCustomOptions();
}

function addCommonOption(index) {
    const input = $('customInput');
    const existing = input.value.trimEnd();
    input.value = (existing ? existing + '\n' : '') + COMMON_OPTIONS[index][0];
    setCustomText(input.value);
    input.focus();
}

async function loadCustomOptions() {
    $('customHelpList').innerHTML = COMMON_OPTIONS.map(
        ([option, description], i) => `
            <div class="custom-help-row">
                <div class="custom-help-info">
                    <code>${escapeHtml(option)}</code>
                    <span>${escapeHtml(description)}</span>
                </div>
                <button class="btn-sm" onclick="addCommonOption(${i})">Add</button>
            </div>`,
    ).join('');

    try {
        customOptions = await window.api.getCustomOptions();
        $('customInput').value = customOptions.text;
        await saveCustomOptions();
    } catch {
        //
    }
}

async function loadSettings() {
    try {
        const dlPath = await window.api.getDownloadPath();
        $('settingsPath').textContent = dlPath || '-';
    } catch {}

    try {
        $('proxyInput').value = (await window.api.getProxy()) || '';
    } catch {}

    try {
        const codec = await window.api.getVideoCodec();
        const sel = $('videoCodecSelect');
        if (sel) sel.value = codec || 'auto';
        updateVideoCodecNote(codec || 'auto');
    } catch {}

    try {
        const deps = await window.api.checkDeps();

        const ytdlpEl = $('depYtdlpPath');
        const ytdlpDot = document.querySelector('#depYtdlpStatus .dep-dot');
        ytdlpEl.textContent = deps.ytdlp.found ? deps.ytdlp.path : 'Not found. Reinstall ArcDLP to fix this';
        ytdlpDot.className = 'dep-dot ' + (deps.ytdlp.found ? 'ok' : 'missing');

        const ffEl = $('depFfmpegPath');
        const ffDot = document.querySelector('#depFfmpegStatus .dep-dot');
        ffEl.textContent = deps.ffmpeg.found ? deps.ffmpeg.path : 'Not found. Reinstall ArcDLP to fix this';
        ffDot.className = 'dep-dot ' + (deps.ffmpeg.found ? 'ok' : 'missing');

        const denoEl = $('depDenoPath');
        const denoDot = document.querySelector('#depDenoStatus .dep-dot');
        denoEl.textContent = deps.deno.found ? deps.deno.path : 'Not found. Reinstall ArcDLP to fix this';
        denoDot.className = 'dep-dot ' + (deps.deno.found ? 'ok' : 'missing');
    } catch {}

    try {
        const versions = await window.api.getDepVersions();
        if (versions.ytdlp) $('depYtdlpVersion').textContent = 'v' + versions.ytdlp;
        if (versions.ffmpeg) $('depFfmpegVersion').textContent = 'v' + versions.ffmpeg;
        if (versions.deno) $('depDenoVersion').textContent = 'v' + versions.deno;
    } catch {}

    try {
        isSignedIn = await window.api.checkAuth();
        updateAuthUI();
    } catch {}

    try {
        isInstaSignedIn = await window.api.checkInstaAuth();
        updateInstaAuthUI();
    } catch {}
}

const VIDEO_CODEC_NOTES = {
    auto: 'Best available quality',
    h264: 'Most compatible · MP4 · up to 1080p on YouTube',
    vp9: 'Smaller files · saved as WebM',
    av1: 'Smallest files · needs a modern player',
};

function updateVideoCodecNote(codec) {
    const note = $('videoCodecNote');
    if (note) note.textContent = VIDEO_CODEC_NOTES[codec] || VIDEO_CODEC_NOTES.auto;
}

async function doChangeVideoCodec(value) {
    const sel = $('videoCodecSelect');
    try {
        const saved = await window.api.setVideoCodec(value);
        if (sel) sel.value = saved;
        updateVideoCodecNote(saved);
        addLog(`Video codec set to ${sel ? sel.options[sel.selectedIndex].textContent.trim() : saved}`);
        showToast('Codec preference saved');
    } catch (err) {
        addLog('Failed to save codec: ' + (err.message || 'Unknown'), 'error');
        showToast('Could not save codec', 'error');
        try {
            const current = await window.api.getVideoCodec();
            if (sel) sel.value = current || 'auto';
            updateVideoCodecNote(current || 'auto');
        } catch {}
    }
}

async function doResetApp() {
    const confirmReset = confirm('This will delete ALL app data (cookies, history, settings) and restart the app.\n\nContinue?');

    if (!confirmReset) return;

    try {
        addLog('Resetting app...', 'highlight');
        await window.api.resetApp();
    } catch (err) {
        addLog('Reset failed: ' + err.message, 'error');
        showToast('Reset failed', 'error');
    }
}

async function loadAbout() {
    try {
        const info = await window.api.getAppInfo();
        $('aboutVersion').textContent = `v${info.version} · ${info.platform}/${info.arch}${info.devMode ? ' · dev' : ''}`;
    } catch {}

    // Show update status if already known
    renderAboutUpdate();
}

function showUpdateBanner() {
    if (!updateInfo || !updateInfo.hasUpdate) return;

    const banner = $('updateBanner');
    if (!banner) return;

    const current = updateInfo.current ? ` You have v${escapeHtml(updateInfo.current)}.` : '';
    banner.innerHTML =
        `<span><strong>ArcDLP v${escapeHtml(updateInfo.latest)} is available.</strong>${current}</span>` +
        `<button class="btn-sm update-download-btn">Download update</button>` +
        `<button class="update-dismiss" onclick="dismissUpdateBanner()" title="Dismiss">×</button>`;
    banner.querySelector('.update-download-btn').addEventListener('click', () => openExternal(updateInfo.url));
    banner.classList.add('visible');
}

function dismissUpdateBanner() {
    const banner = $('updateBanner');
    if (banner) banner.classList.remove('visible');
}

function renderAboutUpdate() {
    const el = $('aboutUpdateStatus');
    if (!el) return;

    if (updateInfo && updateInfo.hasUpdate) {
        el.innerHTML =
            `<div class="about-update-available">` +
            `<span>v${escapeHtml(updateInfo.latest)} is available</span>` +
            `<a href="#">View release</a>` +
            `</div>`;
        el.querySelector('a').addEventListener('click', (e) => {
            e.preventDefault();
            openExternal(updateInfo.url);
        });
    } else if (updateInfo && !updateInfo.hasUpdate && !updateInfo.error) {
        el.textContent = "You're on the latest version";
    } else {
        el.textContent = '';
    }
}

async function doCheckForUpdates() {
    const btn = $('checkUpdateBtn');
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Checking...';
    }

    try {
        const result = await window.api.checkForUpdates();
        updateInfo = result;
        renderAboutUpdate();

        if (result.hasUpdate) {
            addLog(`Update available: v${result.latest}`, 'highlight');
            showUpdateBanner();
        } else if (result.error) {
            addLog('Update check failed: ' + result.error, 'error');
        } else {
            addLog("You're on the latest version ✓", 'success');
        }
    } catch (e) {
        addLog('Update check failed: ' + e.message, 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = 'Check for updates';
        }
    }
}

// More apps by me. Shown in the About tab and the thank-you dialog. Static on purpose,
// nothing is fetched, so the privacy policy stays true. utm tags only reach my own sites on click.
const MORE_APPS = [
    {
        icon: '📌',
        name: 'PinBoard',
        text: 'Download whole Pinterest boards. Images, GIFs and videos in full quality.',
        url: 'https://www.getpinboard.com/',
    },
    {
        icon: '✍️',
        name: 'GetPDFSigned',
        text: 'Get a PDF signed by anyone. Send a link, they sign on their phone.',
        url: 'https://getpdfsigned.com/',
    },
];

function renderMoreApps(containerId, campaign) {
    const container = $(containerId);
    if (!container) return;
    container.innerHTML = MORE_APPS.map(
        (a, i) => `
        <button class="more-app" data-idx="${i}">
            <span class="more-app-icon">${a.icon}</span>
            <span class="more-app-info">
                <span class="more-app-name">${escapeHtml(a.name)}</span>
                <span class="more-app-text">${escapeHtml(a.text)}</span>
            </span>
            <span class="more-app-arrow">↗</span>
        </button>`,
    ).join('');
    container.querySelectorAll('.more-app').forEach((el) => {
        el.addEventListener('click', () => {
            const entry = MORE_APPS[parseInt(el.dataset.idx)];
            openExternal(`${entry.url}?utm_source=arcdlp&utm_medium=app&utm_campaign=${campaign}`);
        });
    });
}

// Asks the main process once per finished queue. It says yes only the first time on each app version.
async function maybeShowThanks() {
    try {
        const show = await window.api.claimThanks();
        if (show) showSupportDialog('download');
    } catch {}
}

// Same dialog for both: 'download' after the first finished download, 'support' from the Support button
function showSupportDialog(mode) {
    const dialog = $('thanksDialog');
    if (!dialog || dialog.open) return;
    const isDownload = mode === 'download';
    $('thanksEmoji').textContent = isDownload ? '🎉' : '💛';
    $('thanksTitle').textContent = isDownload ? 'Your download is done!' : 'Support ArcDLP';
    // Back to the centre every time it opens, even if it was dragged last time
    dialog.style.margin = '';
    dialog.style.left = '';
    dialog.style.top = '';
    dialog.style.right = '';
    dialog.style.bottom = '';
    dialog.showModal();
}

// Drag the dialog by its top part (emoji and title). Kept inside the window.
(function makeThanksDialogDraggable() {
    const dialog = $('thanksDialog');
    const handle = $('thanksDragHandle');
    if (!dialog || !handle) return;

    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;

    handle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        const rect = dialog.getBoundingClientRect();
        startX = e.clientX;
        startY = e.clientY;
        startLeft = rect.left;
        startTop = rect.top;
        // Switch from auto-centred to fixed coordinates at the same spot, so it doesn't jump
        dialog.style.margin = '0';
        dialog.style.right = 'auto';
        dialog.style.bottom = 'auto';
        dialog.style.left = `${rect.left}px`;
        dialog.style.top = `${rect.top}px`;
        handle.setPointerCapture(e.pointerId);
    });

    handle.addEventListener('pointermove', (e) => {
        if (!handle.hasPointerCapture(e.pointerId)) return;
        const maxLeft = Math.max(0, window.innerWidth - dialog.offsetWidth);
        const maxTop = Math.max(0, window.innerHeight - dialog.offsetHeight);
        const left = Math.min(Math.max(0, startLeft + e.clientX - startX), maxLeft);
        const top = Math.min(Math.max(0, startTop + e.clientY - startY), maxTop);
        dialog.style.left = `${left}px`;
        dialog.style.top = `${top}px`;
    });
})();

function closeThanksDialog() {
    const dialog = $('thanksDialog');
    if (dialog && dialog.open) dialog.close();
}

// Clicking the dimmed area outside the dialog closes it too. Backdrop clicks report the dialog
// as their target, so also check the click landed outside the box (not on its padding).
$('thanksDialog')?.addEventListener('click', (e) => {
    if (e.target !== e.currentTarget) return;
    const r = e.currentTarget.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside) closeThanksDialog();
});

async function init() {
    addLog('App starting...');
    renderMoreApps('aboutMoreApps', 'about');
    renderMoreApps('thanksMoreApps', 'thanks');
    await loadCustomOptions();

    try {
        const info = await window.api.getAppInfo();
        addLog(`v${info.version} · ${info.platform}/${info.arch} · dev:${info.devMode}`);
    } catch {}

    try {
        const deps = await window.api.checkDeps();
        addLog(`yt-dlp: ${deps.ytdlp.found ? '✓' : '✗ NOT FOUND'}`, deps.ytdlp.found ? 'success' : 'error');
        addLog(`ffmpeg: ${deps.ffmpeg.found ? '✓' : '✗ NOT FOUND'}`, deps.ffmpeg.found ? 'success' : 'error');

        const missing = [];
        if (!deps.ytdlp.found) missing.push('yt-dlp');
        if (!deps.ffmpeg.found) missing.push('ffmpeg');

        if (missing.length > 0) {
            const banner = $('depBanner');
            banner.textContent = `⚠ Missing: ${missing.join(', ')}. Reinstall ArcDLP to fix this (building from source? Run npm install).`;
            banner.classList.add('visible');
        }
    } catch (e) {
        addLog('Dep check error: ' + e.message, 'error');
    }

    addLog('Ready');

    try {
        historyCache = await window.api.getHistory();
        updateHistoryCount();
    } catch {}

    // The queue lives in the main process. On macOS the window can close and reopen while
    // downloads keep running, so load what's already there instead of starting empty.
    try {
        const items = await window.api.queueGetAll();
        const counts = await window.api.queueGetCounts();
        // Skip if a live queue update already arrived while we were asking, it's newer
        if (items.length > 0 && queueData.items.length === 0) {
            queueData = { items, counts, isActive: counts.downloading + counts.pending > 0 };
            wasQueueActive = queueData.isActive;
            renderQueue();
            updateQueueCount();
        }
    } catch {}

    try {
        isSignedIn = await window.api.checkAuth();
        if (isSignedIn) addLog('YouTube: signed in ✓', 'success');
        updateAuthUI();
    } catch {}

    try {
        isInstaSignedIn = await window.api.checkInstaAuth();
        if (isInstaSignedIn) addLog('Instagram: signed in ✓', 'success');
        updateInstaAuthUI();
    } catch {}
}

init();
