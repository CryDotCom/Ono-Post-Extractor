// ==UserScript==
// @name         E621/Floofgens Thumbnail Multi-Selector & JSON Exporter
// @namespace    https://github.com/CryDotCom/Ono-Post-Extractor
// @version      1.0
// @description  Toggleable selection mode with a floating bar to multi-select thumbnails and download individual JSON files using minimal API requests.
// @updateURL    https://raw.githubusercontent.com/CryDotCom/Ono-Post-Extractor/master/E621-Multi-Json-downloader.js
// @downloadURL  https://raw.githubusercontent.com/CryDotCom/Ono-Post-Extractor/master/E621-Multi-Json-downloader.js
// @author       Onocom & AI Assistant
// @match        https://e621.net/posts*
// @match        https://floofgens.net/posts*
// @match        https://e621.net/popular*
// @match        https://floofgens.net/popular*
// @match        https://e621.net/favorites*
// @match        https://floofgens.net/favorites*
// @grant        GM_xmlhttpRequest
// @grant        GM_addStyle
// @connect      e621.net
// @connect      floofgens.net
// @run-at       document-idle
// ==/UserScript==

(function() {
    'use strict';

    const hostname = window.location.hostname;
    const siteName = hostname.includes('e621')
        ? 'e621'
        : (hostname.includes('floofgens') ? 'floofgens' : 'unknown');

    let selectMode = false;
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
        <button type="button" id="e6-download-json-btn" class="e6-bar-btn" title="Download JSON files for selected thumbnails" disabled>Download JSON (0)</button>
    `;
    document.body.appendChild(bar);

    const toggleBtn = bar.querySelector('#e6-toggle-select-btn');
    const countLabel = bar.querySelector('#e6-select-count');
    const selectAllBtn = bar.querySelector('#e6-select-all-btn');
    const clearBtn = bar.querySelector('#e6-clear-select-btn');
    const downloadBtn = bar.querySelector('#e6-download-json-btn');

    function updateBarUI() {
        const count = selectedIds.size;
        toggleBtn.textContent = selectMode ? 'Select Mode: ON' : 'Select Mode: OFF';
        toggleBtn.classList.toggle('active', selectMode);
        document.body.classList.toggle('e6-select-mode-active', selectMode);

        countLabel.textContent = `${count} selected`;
        clearBtn.disabled = count === 0 || isDownloading;
        selectAllBtn.disabled = isDownloading;
        downloadBtn.disabled = count === 0 || isDownloading;
        if (!isDownloading) {
            downloadBtn.textContent = `Download JSON (${count})`;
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
        // Let Ctrl+Click / Cmd+Click / non-left-clicks behave normally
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
                        } catch (e) {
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
        // Batch missing IDs using e621's id:1,2,3 search syntax to minimize requests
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

        // Last-resort fallback for any individual post not returned by search (e.g. deleted/restricted)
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

    function downloadJsonObject(postObj, filename) {
        const jsonString = JSON.stringify(postObj, null, 2);
        const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 2500);
    }

    const sleep = ms => new Promise(r => setTimeout(r, ms));

    downloadBtn.addEventListener('click', async () => {
        if (isDownloading || selectedIds.size === 0) return;

        isDownloading = true;
        updateBarUI();

        const targetIds = Array.from(selectedIds);
        let failedIds = [];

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
                    await sleep(180); // Small stagger so browsers don't block rapid downloads
                }
            }

            if (failedIds.length > 0) {
                alert(`Downloaded ${downloadedCount} JSON file(s).\nFailed to fetch ${failedIds.length} post(s): ${failedIds.join(', ')}`);
            }
        } catch (err) {
            alert(`Export error: ${err.message}`);
            console.error('[MultiSelect] Export error:', err);
        } finally {
            isDownloading = false;
            updateBarUI();
        }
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
