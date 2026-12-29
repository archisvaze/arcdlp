// window.api, the only way the page talks to the main process. Handlers live in main.js.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
    fetchVideo: (url, customOptions) => ipcRenderer.invoke('video:fetch', url, customOptions),

    checkDeps: () => ipcRenderer.invoke('deps:check'),
    getDepVersions: () => ipcRenderer.invoke('deps:versions'),
    updateYtdlp: () => ipcRenderer.invoke('deps:updateYtdlp'),

    getDownloadPath: () => ipcRenderer.invoke('settings:getDownloadPath'),
    chooseDownloadPath: () => ipcRenderer.invoke('settings:chooseDownloadPath'),
    getVideoCodec: () => ipcRenderer.invoke('settings:getVideoCodec'),
    setVideoCodec: (codec) => ipcRenderer.invoke('settings:setVideoCodec', codec),
    openFolder: () => ipcRenderer.invoke('settings:openFolder'),
    getCustomOptions: () => ipcRenderer.invoke('settings:getCustomOptions'),
    setCustomOptions: (text, enabled) => ipcRenderer.invoke('settings:setCustomOptions', text, enabled),
    getProxy: () => ipcRenderer.invoke('settings:getProxy'),
    setProxy: (url) => ipcRenderer.invoke('settings:setProxy', url),
    openExternal: (url) => ipcRenderer.invoke('settings:openExternal', url),

    getAppInfo: () => ipcRenderer.invoke('app:info'),
    checkForUpdates: () => ipcRenderer.invoke('app:checkForUpdates'),
    claimThanks: () => ipcRenderer.invoke('app:claimThanks'),

    // History
    getHistory: () => ipcRenderer.invoke('history:get'),
    removeHistory: (videoId, extractorKey) => ipcRenderer.invoke('history:remove', videoId, extractorKey),
    clearHistory: () => ipcRenderer.invoke('history:clear'),

    // YouTube sign-in
    checkAuth: () => ipcRenderer.invoke('auth:check'),
    login: () => ipcRenderer.invoke('auth:login'),
    logout: () => ipcRenderer.invoke('auth:logout'),

    // Instagram sign-in
    checkInstaAuth: () => ipcRenderer.invoke('insta:check'),
    instaLogin: () => ipcRenderer.invoke('insta:login'),
    instaLogout: () => ipcRenderer.invoke('insta:logout'),

    // Instagram saved collections
    scrapeCollection: (url) => ipcRenderer.invoke('scraper:collection', url),

    // Playlist
    fetchPlaylist: (url, customOptions) => ipcRenderer.invoke('playlist:fetch', url, customOptions),
    detectPlaylist: (url) => ipcRenderer.invoke('playlist:detect', url),
    cancelFetch: () => ipcRenderer.invoke('fetch:cancel'),

    // Queue
    queueAdd: (items) => ipcRenderer.invoke('queue:add', items),
    queueGetAll: () => ipcRenderer.invoke('queue:getAll'),
    queueGetCounts: () => ipcRenderer.invoke('queue:getCounts'),
    queueCancelCurrent: () => ipcRenderer.invoke('queue:cancelCurrent'),
    queueCancelAll: () => ipcRenderer.invoke('queue:cancelAll'),
    queueRetry: (itemId) => ipcRenderer.invoke('queue:retry', itemId),
    queueRetryFailed: () => ipcRenderer.invoke('queue:retryFailed'),
    queueClearCompleted: () => ipcRenderer.invoke('queue:clearCompleted'),
    queueRemove: (itemId) => ipcRenderer.invoke('queue:remove', itemId),

    onLog: (cb) => {
        const handler = (_e, msg) => cb(msg);
        ipcRenderer.on('log', handler);
        return () => ipcRenderer.removeListener('log', handler);
    },
    onQueueUpdate: (cb) => {
        const handler = (_e, data) => cb(data);
        ipcRenderer.on('queue:update', handler);
        return () => ipcRenderer.removeListener('queue:update', handler);
    },
    onQueueItemUpdate: (cb) => {
        const handler = (_e, item) => cb(item);
        ipcRenderer.on('queue:itemUpdate', handler);
        return () => ipcRenderer.removeListener('queue:itemUpdate', handler);
    },
    onPlaylistItem: (cb) => {
        const handler = (_e, data) => cb(data);
        ipcRenderer.on('playlist:item', handler);
        return () => ipcRenderer.removeListener('playlist:item', handler);
    },
    onScraperItem: (cb) => {
        const handler = (_e, data) => cb(data);
        ipcRenderer.on('scraper:item', handler);
        return () => ipcRenderer.removeListener('scraper:item', handler);
    },
    onUpdateAvailable: (cb) => {
        const handler = (_e, data) => cb(data);
        ipcRenderer.on('update-available', handler);
        return () => ipcRenderer.removeListener('update-available', handler);
    },

    resetApp: () => ipcRenderer.invoke('app:reset'),
});
