// ==UserScript==
// @name         E621/Floofgens Thumbnail Multi-Selector & JSON Exporter
// @namespace    https://github.com/CryDotCom/Ono-Post-Extractor
// @version      1.6
// @description  Toggleable selection mode with a floating bar to multi-select thumbnails and download JSON files individually or as a single ZIP.
// @updateURL    https://raw.githubusercontent.com/CryDotCom/Ono-Post-Extractor/master/E621-Multi-Json-downloader.js
// @downloadURL  https://raw.githubusercontent.com/CryDotCom/Ono-Post-Extractor/master/E621-Multi-Json-downloader.js
// @author       Onocom & AI Assistant
// @match        https://e621.net/posts*
// @match        https://floofgens.net/posts*
// @match        https://e621.net/popular*
// @match        https://floofgens.net/popular*
// @match        https://e621.net/favorites*
// @match        https://floofgens.net/favorites*
// @match        https://blep.art/posts*
// @match        https://blep.art/popular*
// @match        https://blep.art/favorites*
// @grant        GM_xmlhttpRequest
// @grant        GM_addStyle
// @connect      e621.net
// @connect      floofgens.net
// @connect      blep.art
// @run-at       document-idle
// ==/UserScript==

(function() {
    'use strict';

    const hostname = window.location.hostname;
    const siteName = hostname.includes('e621')
        ? 'e621'
        : (hostname.includes('floofgens')
            ? 'floofgens'
            : (hostname.includes('blep') ? 'blep' : 'unknown'));

    const LS_ZIP_MODE_KEY = 'e6_multi_select_zip_mode';

    let selectMode = false;
    let saveAsZip = localStorage.getItem(LS_ZIP_MODE_KEY) === '1';
    let isDownloading = false;
    let lastClickedId = null;

    const selectedIds = new Set();
    const postCache = new Map();
    const fetchedBulkUrls = new Set();

    // --- Styling ---
    GM_addStyle(`
        #e6-select-bar {
            position: fixed;
            bottom: 16px;
            right: 16px;
            z-index: 99998;
            display: flex;
            align-items: center;
            gap: 8px;
            flex-wrap: wrap;
            padding: 8px 12px;
            background: rgba(21, 29, 43, 0.94);
            border: 1px solid #3a4f73;
            border-radius: 10px;
            box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55);
            backdrop-filter: blur(6px);
            color: #f3f4f6;
            font-family: sans-serif;
            font-size: 13px;
            user-select: none;
        }
        #e6-select-bar .e6-bar-btn {
            padding: 6px 10px;
            border: 1px solid #4b628a;
            border-radius: 6px;
            background: #253654;
            color: #ffffff;
            cursor: pointer;
            font-size: 12px;
            font-weight: 600;
            line-height: 1.2;
            transition: background 0.15s, border-color 0.15s, opacity 0.15s;
        }
        #e6-select-bar .e6-bar-btn:hover:not(:disabled) {
            background: #334a73;
            border-color: #6b88bd;
        }
        #e6-select-bar .e6-bar-btn:disabled {
            opacity: 0.45;
            cursor: not-allowed;
        }
        #e6-select-bar #e6-toggle-select-btn.active {
            background: #16a34a;
            border-color: #22c55e;
            box-shadow: 0 0 10px rgba(34, 197, 94, 0.45);
        }
        #e6-select-bar #e6-zip-toggle-btn.active {
            background: #b45309;
            border-color: #f59e0b;
        }
        #e6-select-bar #e6-download-json-btn {
            background: #1d4ed8;
            border-color: #3b82f6;
        }
        #e6-select-bar #e6-download-json-btn:hover:not(:disabled) {
            background: #2563eb;
        }
        #e6-select-bar #e6-clear-select-btn {
            background: #7f1d1d;
            border-color: #b91c1c;
        }
        #e6-select-bar #e6-clear-select-btn:hover:not(:disabled) {
            background: #991b1b;
        }
        #e6-select-count {
            min-width: 78px;
            text-align: center;
            font-weight: 700;
            color: #cbd5e1;
        }

        /* Select Mode cursor & hover feedback on thumbnails */
        body.e6-select-mode-active article.thumbnail,
        body.e6-select-mode-active article.thumbnail a {
            cursor: pointer !important;
        }
        body.e6-select-mode-active article.thumbnail:hover {
            outline: 2px dashed #60a5fa !important;
            outline-offset: -2px;
        }

        /* Visual selection representation */
        article.thumbnail.e6-selected {
            position: relative !important;
            outline: 3px solid #22c55e !important;
            outline-offset: -3px;
            box-shadow: 0 0 14px rgba(34, 197, 94, 0.65) !important;
            border-radius: 4px;
        }
        article.thumbnail.e6-selected img {
            filter: brightness(0.82);
        }
        article.thumbnail .e6-select-overlay {
            display: none;
            position: absolute;
            inset: 0;
            background: rgba(34, 197, 94, 0.16);
            pointer-events: none;
            z-index: 5;
            border-radius: 4px;
        }
        article.thumbnail.e6-selected .e6-select-overlay {
            display: block;
        }
        article.thumbnail .e6-select-badge {
            position: absolute;
            top: 6px;
            left: 6px;
            width: 24px;
            height: 24px;
            border-radius: 50%;
            background: #16a34a;
            border: 2px solid #ffffff;
            color: #ffffff;
            font-size: 14px;
            font-weight: 800;
            line-height: 20px;
            text-align: center;
            box-shadow: 0 2px 6px rgba(0, 0, 0, 0.6);
        }
    `);

    // --- Floating Bar UI ---
    const bar = document.createElement('div');
    bar.id = 'e6-select-bar';
    bar.innerHTML = `
        <button type="button" id="e6-toggle-select-btn" class="e6-bar-btn" title="Toggle thumbnail selection mode">Select Mode: OFF</button>
        <span id="e6-select-count">0 selected</span>
        <button type="button" id="e6-select-all-btn" class="e6-bar-btn" title="Select all visible thumbnails on this page">Select All</button>
        <button type="button" id="e6-clear-select-btn" class="e6-bar-btn" title="Clear all selections" disabled>Clear</button>
        <button type="button" id="e6-zip-toggle-btn" class="e6-bar-btn" title="Toggle bundling selected JSON files into a single ZIP">ZIP: OFF</button>
        <button type="button" id="e6-download-json-btn" class="e6-bar-btn" title="Download JSON files for selected thumbnails" disabled>Download JSON (0)</button>
    `;
    document.body.appendChild(bar);

    const toggleBtn = bar.querySelector('#e6-toggle-select-btn');
    const countLabel = bar.querySelector('#e6-select-count');
    const selectAllBtn = bar.querySelector('#e6-select-all-btn');
    const clearBtn = bar.querySelector('#e6-clear-select-btn');
    const zipToggleBtn = bar.querySelector('#e6-zip-toggle-btn');
    const downloadBtn = bar.querySelector('#e6-download-json-btn');

    function updateBarUI() {
        const count = selectedIds.size;
        toggleBtn.textContent = selectMode ? 'Select Mode: ON' : 'Select Mode: OFF';
        toggleBtn.classList.toggle('active', selectMode);
        document.body.classList.toggle('e6-select-mode-active', selectMode);

        zipToggleBtn.textContent = saveAsZip ? 'ZIP: ON' : 'ZIP: OFF';
        zipToggleBtn.classList.toggle('active', saveAsZip);

        countLabel.textContent = `${count} selected`;
        clearBtn.disabled = count === 0 || isDownloading;
        selectAllBtn.disabled = isDownloading;
        zipToggleBtn.disabled = isDownloading;
        downloadBtn.disabled = count === 0 || isDownloading;

        if (!isDownloading) {
            downloadBtn.textContent = saveAsZip
                ? `Download ZIP (${count})`
                : `Download JSON (${count})`;
        }
    }

    function ensureOverlayElement(article) {
        if (!article.querySelector('.e6-select-overlay')) {
            const overlay = document.createElement('div');
            overlay.className = 'e6-select-overlay';
            overlay.innerHTML = '<span class="e6-select-badge">✓</span>';
            article.appendChild(overlay);
        }
    }

    function setArticleVisual(article, isSelected) {
        if (!article) return;
        if (isSelected) {
            ensureOverlayElement(article);
            article.classList.add('e6-selected');
        } else {
            article.classList.remove('e6-selected');
        }
    }

    function syncAllThumbnailVisuals() {
        document.querySelectorAll('article.thumbnail').forEach(article => {
            const id = article.dataset.id;
            if (!id) return;
            setArticleVisual(article, selectedIds.has(String(id)));
        });
    }

    function toggleSelection(postId) {
        const idStr = String(postId);
        if (selectedIds.has(idStr)) {
            selectedIds.delete(idStr);
        } else {
            selectedIds.add(idStr);
        }
        document.querySelectorAll(`article.thumbnail[data-id="${CSS.escape(idStr)}"]`).forEach(article => {
            setArticleVisual(article, selectedIds.has(idStr));
        });
        updateBarUI();
    }

    function selectRange(fromId, toId) {
        const articles = Array.from(document.querySelectorAll('article.thumbnail[data-id]'));
        const ids = articles.map(a => String(a.dataset.id));
        const startIdx = ids.indexOf(String(fromId));
        const endIdx = ids.indexOf(String(toId));
        if (startIdx === -1 || endIdx === -1) {
            toggleSelection(toId);
            return;
        }
        const [minIdx, maxIdx] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
        for (let i = minIdx; i <= maxIdx; i++) {
            selectedIds.add(ids[i]);
            setArticleVisual(articles[i], true);
        }
        updateBarUI();
    }

    // Intercept left-clicks on thumbnails when Select Mode is ON
    document.addEventListener('click', (e) => {
        if (!selectMode) return;
        if (e.target.closest('#e6-select-bar')) return;
        if (e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey) return;

        const article = e.target.closest('article.thumbnail');
        if (!article || !article.dataset.id) return;

        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        const clickedId = String(article.dataset.id);
        if (e.shiftKey && lastClickedId && lastClickedId !== clickedId) {
            selectRange(lastClickedId, clickedId);
        } else {
            toggleSelection(clickedId);
        }
        lastClickedId = clickedId;
    }, true);

    toggleBtn.addEventListener('click', () => {
        selectMode = !selectMode;
        updateBarUI();
    });

    zipToggleBtn.addEventListener('click', () => {
        if (isDownloading) return;
        saveAsZip = !saveAsZip;
        localStorage.setItem(LS_ZIP_MODE_KEY, saveAsZip ? '1' : '0');
        updateBarUI();
    });

    selectAllBtn.addEventListener('click', () => {
        if (isDownloading) return;
        document.querySelectorAll('article.thumbnail[data-id]').forEach(article => {
            const id = String(article.dataset.id);
            selectedIds.add(id);
            setArticleVisual(article, true);
        });
        updateBarUI();
    });

    clearBtn.addEventListener('click', () => {
        if (isDownloading) return;
        selectedIds.clear();
        lastClickedId = null;
        document.querySelectorAll('article.thumbnail.e6-selected').forEach(article => {
            setArticleVisual(article, false);
        });
        updateBarUI();
    });

    // --- API Helpers ---
    function unwrapPost(data) {
        return (data && data.post) ? data.post : data;
    }

    function cachePostList(posts) {
        if (!Array.isArray(posts)) return;
        for (const raw of posts) {
            const post = unwrapPost(raw);
            if (post && post.id != null) {
                postCache.set(String(post.id), post);
            }
        }
    }

    function gmGetJson(url) {
        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: 'GET',
                url,
                headers: { 'Accept': 'application/json' },
                timeout: 20000,
                onload: res => {
                    if (res.status === 200) {
                        try {
                            resolve(JSON.parse(res.responseText));
                        } catch {
                            reject(new Error('Failed to parse JSON response'));
                        }
                    } else {
                        reject(new Error(`HTTP ${res.status}`));
                    }
                },
                onerror: () => reject(new Error('Network error')),
                ontimeout: () => reject(new Error('Request timed out'))
            });
        });
    }

    async function fetchCurrentSearchJsonIfNeeded() {
        const urlObj = new URL(window.location.href);
        const match = urlObj.pathname.match(/^\/(posts|popular|favorites)\/?$/);
        if (!match) return;

        urlObj.pathname = `/${match[1]}.json`;
        urlObj.searchParams.set('mode', 'extended');
        urlObj.hash = '';

        const bulkUrl = urlObj.toString();
        if (fetchedBulkUrls.has(bulkUrl)) return;

        const data = await gmGetJson(bulkUrl);
        const posts = Array.isArray(data) ? data : (data.posts || []);
        cachePostList(posts);
        fetchedBulkUrls.add(bulkUrl);
    }

    async function fetchMissingPostsBatched(missingIds) {
        const chunkSize = 75;
        for (let i = 0; i < missingIds.length; i += chunkSize) {
            const chunk = missingIds.slice(i, i + chunkSize);
            const batchUrl = `${window.location.origin}/posts.json?tags=${encodeURIComponent('id:' + chunk.join(','))}&limit=${chunk.length}&mode=extended`;
            try {
                const data = await gmGetJson(batchUrl);
                const posts = Array.isArray(data) ? data : (data.posts || []);
                cachePostList(posts);
            } catch (e) {
                console.warn('[MultiSelect] Batch ID fetch failed:', e);
            }
        }

        const stillMissing = missingIds.filter(id => !postCache.has(id));
        for (const id of stillMissing) {
            try {
                const data = await gmGetJson(`${window.location.origin}/posts/${id}.json?mode=extended`);
                const post = unwrapPost(data);
                if (post && post.id != null) {
                    postCache.set(String(post.id), post);
                }
            } catch (e) {
                console.warn(`[MultiSelect] Failed individual fetch for post ${id}:`, e);
            }
        }
    }

    // --- Self-Contained ZIP Builder (Store / Method 0, UTF-8 filenames) ---
    const CRC_TABLE = (() => {
        const table = new Uint32Array(256);
        for (let i = 0; i < 256; i++) {
            let c = i;
            for (let j = 0; j < 8; j++) {
                c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
            }
            table[i] = c >>> 0;
        }
        return table;
    })();

    function crc32(bytes) {
        let crc = 0xFFFFFFFF;
        for (let i = 0; i < bytes.length; i++) {
            crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
        }
        return (crc ^ 0xFFFFFFFF) >>> 0;
    }

    function createZipBlob(files) {
        const encoder = new TextEncoder();
        const now = new Date();
        const dosTime = ((now.getHours() & 0x1F) << 11) | ((now.getMinutes() & 0x3F) << 5) | ((now.getSeconds() >> 1) & 0x1F);
        const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7F) << 9) | (((now.getMonth() + 1) & 0x0F) << 5) | (now.getDate() & 0x1F);

        const localChunks = [];
        const centralChunks = [];
        let offset = 0;
        let centralSize = 0;

        for (const file of files) {
            const nameBytes = encoder.encode(file.name);
            const dataBytes = encoder.encode(file.content);
            const crc = crc32(dataBytes);
            const size = dataBytes.length;

            const localHeader = new Uint8Array(30 + nameBytes.length);
            const lv = new DataView(localHeader.buffer);
            lv.setUint32(0, 0x04034b50, true);
            lv.setUint16(4, 20, true);
            lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
            lv.setUint16(8, 0, true);      // Store (no compression)
            lv.setUint16(10, dosTime, true);
            lv.setUint16(12, dosDate, true);
            lv.setUint32(14, crc, true);
            lv.setUint32(18, size, true);
            lv.setUint32(22, size, true);
            lv.setUint16(26, nameBytes.length, true);
            lv.setUint16(28, 0, true);
            localHeader.set(nameBytes, 30);

            localChunks.push(localHeader, dataBytes);

            const centralHeader = new Uint8Array(46 + nameBytes.length);
            const cv = new DataView(centralHeader.buffer);
            cv.setUint32(0, 0x02014b50, true);
            cv.setUint16(4, 20, true);
            cv.setUint16(6, 20, true);
            cv.setUint16(8, 0x0800, true);
            cv.setUint16(10, 0, true);
            cv.setUint16(12, dosTime, true);
            cv.setUint16(14, dosDate, true);
            cv.setUint32(16, crc, true);
            cv.setUint32(20, size, true);
            cv.setUint32(24, size, true);
            cv.setUint16(28, nameBytes.length, true);
            cv.setUint16(30, 0, true);
            cv.setUint16(32, 0, true);
            cv.setUint16(34, 0, true);
            cv.setUint16(36, 0, true);
            cv.setUint32(38, 0, true);
            cv.setUint32(42, offset, true);
            centralHeader.set(nameBytes, 46);

            centralChunks.push(centralHeader);

            offset += localHeader.length + size;
            centralSize += centralHeader.length;
        }

        const eocd = new Uint8Array(22);
        const ev = new DataView(eocd.buffer);
        ev.setUint32(0, 0x06054b50, true);
        ev.setUint16(4, 0, true);
        ev.setUint16(6, 0, true);
        ev.setUint16(8, files.length, true);
        ev.setUint16(10, files.length, true);
        ev.setUint32(12, centralSize, true);
        ev.setUint32(16, offset, true);
        ev.setUint16(20, 0, true);

        return new Blob([...localChunks, ...centralChunks, eocd], { type: 'application/zip' });
    }

    function buildZipFilename(fileCount) {
        const urlObj = new URL(window.location.href);
        const rawTags = urlObj.searchParams.get('tags');
        const sectionMatch = urlObj.pathname.match(/^\/(posts|popular|favorites)/);
        const fallbackSection = sectionMatch ? sectionMatch[1] : 'posts';

        let contextPart = rawTags
            ? rawTags
                .replace(/[\\/:*?"<>|\s]+/g, '_')
                .replace(/_+/g, '_')
                .replace(/^_+|_+$/g, '')
                .slice(0, 40)
                .replace(/_+$/g, '')
            : '';

        if (!contextPart) {
            contextPart = fallbackSection;
        }

        const now = new Date();
        const pad = n => String(n).padStart(2, '0');
        const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;

        return `${siteName}_${contextPart}_${fileCount}posts_${stamp}.zip`;
    }

    function triggerBlobDownload(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 3000);
    }

    function downloadJsonObject(postObj, filename) {
        const jsonString = JSON.stringify(postObj, null, 2);
        const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
        triggerBlobDownload(blob, filename);
    }

    const sleep = ms => new Promise(r => setTimeout(r, ms));

    downloadBtn.addEventListener('click', async () => {
        if (isDownloading || selectedIds.size === 0) return;

        isDownloading = true;
        updateBarUI();

        const targetIds = Array.from(selectedIds);
        const failedIds = [];

        try {
            downloadBtn.textContent = 'Fetching search data...';

            let missing = targetIds.filter(id => !postCache.has(id));
            if (missing.length > 0) {
                try {
                    await fetchCurrentSearchJsonIfNeeded();
                } catch (e) {
                    console.warn('[MultiSelect] Bulk search fetch failed, falling back to batch ID fetch:', e);
                }
            }

            missing = targetIds.filter(id => !postCache.has(id));
            if (missing.length > 0) {
                downloadBtn.textContent = `Fetching ${missing.length} extra...`;
                await fetchMissingPostsBatched(missing);
            }

            if (saveAsZip) {
                const zipEntries = [];
                for (const id of targetIds) {
                    const post = postCache.get(id);
                    if (!post) {
                        failedIds.push(id);
                        continue;
                    }
                    zipEntries.push({
                        name: `${siteName}_${id}.json`,
                        content: JSON.stringify(post, null, 2)
                    });
                }

                if (zipEntries.length > 0) {
                    downloadBtn.textContent = `Packing ${zipEntries.length} JSONs...`;
                    const zipBlob = createZipBlob(zipEntries);
                    const zipName = buildZipFilename(zipEntries.length);
                    triggerBlobDownload(zipBlob, zipName);
                }

                if (failedIds.length > 0) {
                    alert(`Packed ${zipEntries.length} JSON file(s) into ZIP.\nFailed to fetch ${failedIds.length} post(s): ${failedIds.join(', ')}`);
                }
            } else {
                let downloadedCount = 0;
                for (let i = 0; i < targetIds.length; i++) {
                    const id = targetIds[i];
                    const post = postCache.get(id);
                    if (!post) {
                        failedIds.push(id);
                        continue;
                    }
                    downloadBtn.textContent = `Downloading ${i + 1}/${targetIds.length}...`;
                    downloadJsonObject(post, `${siteName}_${id}.json`);
                    downloadedCount++;
                    if (i < targetIds.length - 1) {
                        await sleep(180);
                    }
                }

                if (failedIds.length > 0) {
                    alert(`Downloaded ${downloadedCount} JSON file(s).\nFailed to fetch ${failedIds.length} post(s): ${failedIds.join(', ')}`);
                }
            }
        } catch (err) {
            alert(`Export error: ${err.message}`);
            console.error('[MultiSelect] Export error:', err);
        } finally {
            isDownloading = false;
            updateBarUI();
        }
    });

    // Keep ZIP toggle synced if changed in another tab
    window.addEventListener('focus', () => {
        saveAsZip = localStorage.getItem(LS_ZIP_MODE_KEY) === '1';
        updateBarUI();
    });

    // Keep visuals synced if thumbnails load dynamically
    const observer = new MutationObserver(() => {
        if (selectedIds.size > 0) {
            syncAllThumbnailVisuals();
        }
    });
    observer.observe(document.body, { childList: true, subtree: true });

    updateBarUI();
})();
