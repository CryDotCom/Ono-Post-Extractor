// ==UserScript==
// @name         e621/Floofgens Hover Zoom Previewer+
// @namespace    https://github.com/CryDotCom/Ono-Post-Extractor
// @version      18.2
// @description  Hover zoom previewer for e621.net and floofgens.net (API v2 + extended tags/JSON, draggable & resizable preview window).
// @match        https://e621.net/posts*
// @match        https://floofgens.net/posts*
// @match        https://blep.art/posts*
// @updateURL    https://raw.githubusercontent.com/CryDotCom/Ono-Post-Extractor/master/e621-Hover-Previewer.js
// @downloadURL  https://raw.githubusercontent.com/CryDotCom/Ono-Post-Extractor/master/e621-Hover-Previewer.js
// @grant        GM_xmlhttpRequest
// @grant        GM_addStyle
// @connect      e621.net
// @connect      floofgens.net
// @connect      blep.art
// @connect      static1.e621.net
// @connect      static1.floofgens.net
// @connect      static1.blep.art
// @connect      static.floofgens.net
// @connect      static.blep.art
// @connect      *
// @require      https://cdn.jsdelivr.net/npm/interactjs/dist/interact.min.js
// @run-at       document-idle
// ==/UserScript==

(function() {
    'use strict';

    initScript();

    function initScript() {
        const hostname = window.location.hostname;
        const siteName = hostname.includes('e621')
            ? 'e621'
            : (hostname.includes('floofgens')
                ? 'floofgens'
                : (hostname.includes('blep') ? 'blep' : 'unknown'));

        const postCache = new Map();
        const hoverDelay = 3000;
        let hoverTimer = null;
        let hoveredPostId = null;
        let activePreview = null;

        const MIN_PREVIEW_WIDTH = 300;
        const MIN_PREVIEW_HEIGHT = 200;

        GM_addStyle(`
            #hoverPreview {
                position: fixed; z-index: 99999; display: none;
                flex-direction: column; background: rgba(0,0,0,0.9);
                border: 2px solid #444; border-radius: 8px;
                min-width: ${MIN_PREVIEW_WIDTH}px; min-height: ${MIN_PREVIEW_HEIGHT}px;
                overflow: hidden;
                touch-action: none;
            }
            #hoverPreviewHeader {
                display: flex; justify-content: space-between; align-items: center;
                background: #333; color: white; font-weight: bold; cursor: grab;
                padding: 6px 10px; user-select: none; width: 100%; box-sizing: border-box;
            }
            #hoverPreviewContent {
                flex: 1; overflow: hidden; display: flex;
                align-items: center; justify-content: center;
                background: black;
            }
            #hoverPreviewContent img, #hoverPreviewContent video {
                max-width: 100%; max-height: 100%;
                object-fit: contain;
                user-select: none; cursor: grab;
                touch-action: none;
            }
            #hoverPreview .controls {
                background: #222; padding: 4px; display: flex; justify-content: center; gap: 6px;
                flex-wrap: wrap; user-select: none;
            }
            #hoverPreview .controls button {
                padding: 4px 8px; border: none; border-radius: 4px; cursor: pointer; background: #555; color: white; margin: 2px;
            }
            #hoverPreview .controls button:hover { background: #888; }
            #hoverPreviewHeader button { background: #aa2222; color: white; border: none; padding: 2px 6px; border-radius: 3px; cursor: pointer; }
            #hoverPreviewHeader button:hover { background: #ff4444; }
        `);

        const preview = document.createElement('div');
        preview.id = 'hoverPreview';
        document.body.appendChild(preview);

        function unwrapPost(data) {
            return (data && data.post) ? data.post : data;
        }

        function cachePosts(posts) {
            if (!Array.isArray(posts)) return;
            for (const raw of posts) {
                const post = unwrapPost(raw);
                if (post && post.id != null) {
                    postCache.set(String(post.id), post);
                }
            }
        }

        function fetchPageData() {
            const urlObj = new URL(window.location.href);
            // Only bulk-fetch /posts.json when on a listing/search page (/posts or /posts/)
            if (!/^\/posts\/?$/.test(urlObj.pathname)) return;

            urlObj.pathname = '/posts.json';
            urlObj.searchParams.set('mode', 'extended');
            urlObj.hash = '';

            GM_xmlhttpRequest({
                method: 'GET',
                url: urlObj.toString(),
                headers: { 'Accept': 'application/json' },
                timeout: 15000,
                onload: r => {
                    if (r.status === 200) {
                        try {
                            const parsed = JSON.parse(r.responseText);
                            const posts = Array.isArray(parsed) ? parsed : (parsed.posts || []);
                            cachePosts(posts);
                        } catch (e) {
                            console.error('[HoverPreview] Failed to parse page JSON:', e);
                        }
                    }
                }
            });
        }
        fetchPageData();

        function fetchSinglePost(postID) {
            const apiUrl = `${window.location.origin}/posts/${postID}.json?mode=extended`;
            return new Promise((resolve, reject) => {
                GM_xmlhttpRequest({
                    method: 'GET',
                    url: apiUrl,
                    headers: { 'Accept': 'application/json' },
                    timeout: 15000,
                    onload: r => {
                        if (r.status === 200) {
                            try {
                                const parsed = JSON.parse(r.responseText);
                                const post = unwrapPost(parsed);
                                if (post && (post.files || post.file || post.tags)) {
                                    postCache.set(String(postID), post);
                                    resolve(post);
                                } else {
                                    reject(new Error('Invalid post JSON'));
                                }
                            } catch (e) {
                                reject(e);
                            }
                        } else {
                            reject(new Error(`HTTP ${r.status}`));
                        }
                    },
                    onerror: () => reject(new Error('Network error')),
                    ontimeout: () => reject(new Error('Timeout'))
                });
            });
        }

        function getPostMediaInfo(post) {
            let ext = null;
            let originalUrl = null;
            let sampleUrl = null;
            let fallbackVideoUrl = null;

            if (post.files) {
                // API v2 layout
                ext = post.files.meta?.ext || null;
                originalUrl = post.files.original?.url || post.files.video?.original?.url || null;
                sampleUrl = post.files.sample?.jpg || post.files.sample?.webp || null;
                fallbackVideoUrl = post.files.video?.variants?.mp4?.url
                    || post.files.video?.samples?.['720p']?.url
                    || post.files.video?.samples?.['480p']?.url
                    || null;
            } else if (post.file) {
                // Legacy API v1 fallback
                ext = post.file.ext || null;
                originalUrl = post.file.url || null;
                sampleUrl = (post.sample && post.sample.has && post.sample.url) ? post.sample.url : null;
            }

            const downloadUrl = originalUrl || fallbackVideoUrl || sampleUrl || null;
            if (!ext && downloadUrl && downloadUrl.includes('.')) {
                ext = downloadUrl.split('.').pop().split(/[?#]/)[0];
            }
            ext = (ext || 'dat').toLowerCase();

            const isVideo = ['webm', 'mp4'].includes(ext);
            const isStatic = ['jpg', 'jpeg', 'png', 'webp'].includes(ext);

            let initialUrl = null;
            let fullUrl = null;

            if (isVideo) {
                initialUrl = originalUrl || fallbackVideoUrl;
            } else if (isStatic && sampleUrl && originalUrl) {
                initialUrl = sampleUrl;
                fullUrl = originalUrl;
            } else {
                initialUrl = originalUrl || sampleUrl;
            }

            return { ext, initialUrl, fullUrl, downloadUrl, isVideo };
        }

        function attachHover() {
            document.querySelectorAll('article.thumbnail').forEach(article => {
                if (article.dataset.hoverBound) return;
                article.dataset.hoverBound = 'true';

                article.addEventListener('mouseenter', () => {
                    const postID = article.dataset.id;
                    if (!postID) return;
                    hoveredPostId = postID;
                    clearTimeout(hoverTimer);
                    hoverTimer = setTimeout(() => triggerPreview(postID), hoverDelay);
                });

                article.addEventListener('mouseleave', () => {
                    if (hoveredPostId === article.dataset.id) {
                        hoveredPostId = null;
                    }
                    clearTimeout(hoverTimer);
                });
            });
        }

        async function triggerPreview(postID) {
            if (!postID || hoveredPostId !== postID) return;
            let post = postCache.get(String(postID));
            if (!post) {
                try {
                    post = await fetchSinglePost(postID);
                } catch (e) {
                    console.error(`[HoverPreview] Failed to fetch post ${postID}:`, e);
                    return;
                }
            }
            if (hoveredPostId !== postID) return;
            showPreview(postID, post);
        }

        let scale = 1, currentTranslate = { x: 0, y: 0 };

        function showPreview(postID, post) {
            if (!post) return;
            if (activePreview === postID) return;

            const mediaInfo = getPostMediaInfo(post);
            if (!mediaInfo.initialUrl) return;

            activePreview = postID;
            scale = 1;
            currentTranslate = { x: 0, y: 0 };

            // Starting size & position when opening from closed state
            if (preview.style.display !== 'flex') {
                preview.style.width = '400px';
                preview.style.height = '400px';
                preview.style.left = '0px';
                preview.style.top = '0px';
                preview.style.transform = 'translate(0px, 0px)';
                preview.dataset.x = 0;
                preview.dataset.y = 0;
            }

            preview.innerHTML = `
                <div id="hoverPreviewHeader"><span id="previewTitle">Preview - ${postID}</span><button id="btnCloseHeader">X</button></div>
                <div id="hoverPreviewContent"></div>
                <div class="controls">
                    <button id="btnOpenPost">Open Post</button>
                    <button id="btnDownload">Download</button>
                    <button id="btnCopyTags">Copy Tags</button>
                    <button id="btnDownloadTags">Download Tags</button>
                    <button id="btnDownloadJSON">Download JSON</button>
                </div>
            `;

            const content = preview.querySelector('#hoverPreviewContent');
            const media = mediaInfo.isVideo ? document.createElement('video') : document.createElement('img');

            if (media.tagName === 'VIDEO') {
                media.controls = true;
                media.autoplay = true;
                media.loop = true;
                media.muted = true;
            } else if (mediaInfo.fullUrl) {
                media.dataset.fullUrl = mediaInfo.fullUrl;
            }

            content.appendChild(media);
            media.src = mediaInfo.initialUrl;

            setupZoomPan(media, postID);
            preview.querySelector('#btnCloseHeader').onclick = closePreview;
            preview.querySelector('#btnOpenPost').onclick = () => window.open(`/posts/${postID}`, '_blank');

            const btnDownload = preview.querySelector('#btnDownload');
            btnDownload.onclick = () => {
                if (!mediaInfo.downloadUrl) {
                    alert('No downloadable file URL found for this post.');
                    return;
                }
                flashButton(btnDownload, 'Downloading...');
                downloadFile(mediaInfo.downloadUrl, `${siteName}_${postID}.${mediaInfo.ext}`);
            };

            const btnCopyTags = preview.querySelector('#btnCopyTags');
            btnCopyTags.onclick = () => copyTags(post.tags, btnCopyTags);

            const btnDownloadTags = preview.querySelector('#btnDownloadTags');
            btnDownloadTags.onclick = () => {
                downloadTags(post.tags, postID);
                flashButton(btnDownloadTags, 'Saved!');
            };

            const btnDownloadJSON = preview.querySelector('#btnDownloadJSON');
            btnDownloadJSON.onclick = () => {
                flashButton(btnDownloadJSON, 'Saving...');
                downloadJSON(postID);
            };

            preview.style.display = 'flex';
        }

        function flashButton(btn, tempText) {
            if (!btn) return;
            const orig = btn.dataset.origText || btn.textContent;
            btn.dataset.origText = orig;
            btn.textContent = tempText;
            clearTimeout(btn._flashTimer);
            btn._flashTimer = setTimeout(() => { btn.textContent = orig; }, 1500);
        }

        function getOrderedTags(tags) {
            if (!tags) return [];
            if (Array.isArray(tags)) return tags;

            let ordered = [];
            if (Array.isArray(tags.artist)) {
                ordered = ordered.concat(tags.artist);
            }
            const categoryOrder = ['general', 'species', 'character', 'copyright', 'contributor', 'meta', 'lore', 'invalid'];
            for (const category of categoryOrder) {
                if (Array.isArray(tags[category])) {
                    ordered = ordered.concat(tags[category]);
                }
            }
            for (const category of Object.keys(tags)) {
                if (category !== 'artist' && !categoryOrder.includes(category) && Array.isArray(tags[category])) {
                    ordered = ordered.concat(tags[category]);
                }
            }
            return ordered;
        }

        function downloadFile(url, filename) {
            GM_xmlhttpRequest({
                method: 'GET',
                url,
                responseType: 'blob',
                headers: { 'Referer': window.location.href },
                timeout: 60000,
                onload: r => {
                    if (r.status === 200 || r.status === 206) {
                        const a = document.createElement('a');
                        a.href = URL.createObjectURL(r.response);
                        a.download = filename;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        URL.revokeObjectURL(a.href);
                    } else {
                        alert(`Download failed for ${filename} (HTTP ${r.status}).`);
                    }
                },
                onerror: () => alert(`Network error downloading ${filename}.`),
                ontimeout: () => alert(`Download timed out for ${filename}.`)
            });
        }

        async function copyTags(tags, btn) {
            const ordered = getOrderedTags(tags);
            if (!ordered.length) return;
            const text = ordered
                .map(t => t.replace(/_/g, ' ').replace(/\(/g, '\\(').replace(/\)/g, '\\)'))
                .join(', ');
            try {
                await navigator.clipboard.writeText(text);
                flashButton(btn, 'Copied!');
            } catch {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.style.cssText = 'position:fixed;opacity:0;';
                document.body.appendChild(ta);
                ta.focus();
                ta.select();
                try {
                    document.execCommand('copy');
                    flashButton(btn, 'Copied!');
                } catch {
                    alert('Failed to copy tags.');
                }
                document.body.removeChild(ta);
            }
        }

        function downloadTags(tags, id) {
            const ordered = getOrderedTags(tags);
            if (!ordered.length) return;
            const text = ordered.map(t => t.replace(/_/g, ' ')).join(', ');
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
            a.download = `${siteName}_${id}.txt`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(a.href);
        }

        function downloadJSON(id) {
            GM_xmlhttpRequest({
                method: 'GET',
                url: `${window.location.origin}/posts/${id}.json?mode=extended`,
                headers: { 'Accept': 'application/json' },
                timeout: 15000,
                onload: r => {
                    if (r.status === 200) {
                        let out = r.responseText;
                        try {
                            out = JSON.stringify(JSON.parse(r.responseText), null, 2);
                        } catch {}
                        const a = document.createElement('a');
                        a.href = URL.createObjectURL(new Blob([out], { type: 'application/json;charset=utf-8' }));
                        a.download = `${siteName}_${id}.json`;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        URL.revokeObjectURL(a.href);
                    } else {
                        alert(`JSON fetch error: HTTP ${r.status}`);
                    }
                },
                onerror: () => alert('Network error fetching JSON.'),
                ontimeout: () => alert('Timeout fetching JSON.')
            });
        }

        function closePreview() {
            if (preview.style.display !== 'none') {
                preview.style.display = 'none';
                preview.innerHTML = '';
                activePreview = null;
            }
        }

        document.addEventListener('keydown', e => {
            if (e.key === 'Escape') closePreview();
        });

        interact(preview)
            .draggable({
                allowFrom: '#hoverPreviewHeader',
                listeners: {
                    move: e => {
                        const t = e.target;
                        const x = (parseFloat(t.dataset.x) || 0) + e.dx;
                        const y = (parseFloat(t.dataset.y) || 0) + e.dy;
                        t.style.transform = `translate(${x}px, ${y}px)`;
                        t.dataset.x = x;
                        t.dataset.y = y;
                    }
                }
            })
            .resizable({
                edges: { left: true, right: true, bottom: true, top: true },
                listeners: {
                    move: e => {
                        const t = e.target;
                        t.style.width = e.rect.width + 'px';
                        t.style.height = e.rect.height + 'px';
                        const x = (parseFloat(t.dataset.x) || 0) + e.deltaRect.left;
                        const y = (parseFloat(t.dataset.y) || 0) + e.deltaRect.top;
                        t.style.transform = `translate(${x}px, ${y}px)`;
                        t.dataset.x = x;
                        t.dataset.y = y;
                    },
                    end: e => constrainTransform(e.target.querySelector('#hoverPreviewContent')?.firstChild)
                },
                modifiers: [
                    interact.modifiers.restrictSize({
                        min: { width: MIN_PREVIEW_WIDTH, height: MIN_PREVIEW_HEIGHT }
                    })
                ]
            });

        function setupZoomPan(media, postID) {
            if (!media) return;
            media.style.transformOrigin = '0 0';
            let isPanning = false;
            let start = { x: 0, y: 0 };

            media.addEventListener('wheel', e => {
                e.preventDefault();
                if (media.dataset.fullUrl && e.deltaY < 0) {
                    const fullUrl = media.dataset.fullUrl;
                    delete media.dataset.fullUrl;
                    media.dataset.isLoadingFull = 'true';
                    media.onload = () => {
                        delete media.dataset.isLoadingFull;
                        media.onload = null;
                        if (activePreview !== postID) return;
                        scale = Math.min(scale + 0.1, 5);
                        constrainTransform(media);
                    };
                    media.src = fullUrl;
                    return;
                }

                const rect = media.getBoundingClientRect();
                const cursorX = e.clientX - rect.left;
                const cursorY = e.clientY - rect.top;
                const delta = e.deltaY < 0 ? 0.1 : -0.1;
                const newScale = Math.min(Math.max(scale + delta, 1), 5);

                if (newScale === 1) {
                    currentTranslate = { x: 0, y: 0 };
                } else {
                    const ratio = newScale / scale;
                    currentTranslate.x += cursorX * (1 - ratio);
                    currentTranslate.y += cursorY * (1 - ratio);
                }

                scale = newScale;
                constrainTransform(media);
            }, { passive: false });

            media.addEventListener('pointerdown', e => {
                if (scale > 1) {
                    isPanning = true;
                    start = { x: e.clientX, y: e.clientY };
                    media.style.cursor = 'grabbing';
                    media.setPointerCapture(e.pointerId);
                    e.preventDefault();
                }
            });

            media.addEventListener('pointermove', e => {
                if (isPanning) {
                    e.preventDefault();
                    currentTranslate.x += e.clientX - start.x;
                    currentTranslate.y += e.clientY - start.y;
                    constrainTransform(media);
                    start = { x: e.clientX, y: e.clientY };
                }
            });

            media.addEventListener('pointerup', e => {
                if (isPanning) {
                    isPanning = false;
                    media.style.cursor = 'grab';
                    media.releasePointerCapture(e.pointerId);
                }
            });
        }

        function constrainTransform(media) {
            if (!media || !media.parentElement || media.dataset.isLoadingFull === 'true') return;
            const baseW = media.clientWidth;
            const baseH = media.clientHeight;
            if (!baseW || !baseH) return;

            const contentRect = media.parentElement.getBoundingClientRect();
            const sw = baseW * scale;
            const sh = baseH * scale;
            const offsetX = (contentRect.width - baseW) / 2;
            const offsetY = (contentRect.height - baseH) / 2;

            if (scale <= 1) {
                currentTranslate = { x: 0, y: 0 };
            } else {
                if (sw <= contentRect.width) {
                    currentTranslate.x = (contentRect.width - sw) / 2 - offsetX;
                } else {
                    const minX = contentRect.width - offsetX - sw;
                    const maxX = -offsetX;
                    currentTranslate.x = Math.min(maxX, Math.max(minX, currentTranslate.x));
                }

                if (sh <= contentRect.height) {
                    currentTranslate.y = (contentRect.height - sh) / 2 - offsetY;
                } else {
                    const minY = contentRect.height - offsetY - sh;
                    const maxY = -offsetY;
                    currentTranslate.y = Math.min(maxY, Math.max(minY, currentTranslate.y));
                }
            }

            media.style.transform = `translate(${currentTranslate.x}px, ${currentTranslate.y}px) scale(${scale})`;
        }

        attachHover();
        const observer = new MutationObserver(attachHover);
        observer.observe(document.body, { childList: true, subtree: true });
    }
})();
