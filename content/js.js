(() => {
    if (globalThis.__shuguaSubtitlesModel?.ready) return;

    const MODAL_ID = 'shugua-subtitles-model-modal';
    const MOVE_ID = 'shugua-subtitles-model-move';
    const MODEL_HEIGHT = 70;
    const MIN_WIDTH = 20;
    const MIN_HEIGHT = 10;
    const TOP_Z_INDEX = '2147483647';

    const api = globalThis.__shuguaSubtitlesModel || {};
    globalThis.__shuguaSubtitlesModel = api;

    let modalRef = null;
    let positionToken = 0;
    let followState = null;
    let drag = null;
    let dragFrame = 0;

    function isUsableSaved(saved) {
        if (!saved) return false;
        const left = Number(saved.left);
        const top = Number(saved.top);
        const width = Number(saved.width);
        return Number.isFinite(left) && Number.isFinite(top) && Number.isFinite(width) && width >= MIN_WIDTH;
    }

    function findLargestVideo() {
        let best = null;
        const consider = (video) => {
            if (!video || String(video.tagName).toUpperCase() !== 'VIDEO') return;
            let area = 0;
            try {
                const rect = video.getBoundingClientRect();
                area = Math.max(0, rect.width) * Math.max(0, rect.height);
            } catch (error) {
                area = 0;
            }
            if (!best || area > best.area) best = { video, area };
        };
        const visit = (root) => {
            if (!root) return;
            const walkerRoot = root.nodeType === 9 ? (root.documentElement || root.body) : root;
            if (!walkerRoot) return;
            if (String(walkerRoot.tagName).toUpperCase() === 'VIDEO') consider(walkerRoot);
            if (walkerRoot.shadowRoot) visit(walkerRoot.shadowRoot);
            const doc = walkerRoot.ownerDocument || document;
            const walker = doc.createTreeWalker(walkerRoot, NodeFilter.SHOW_ELEMENT);
            let el = walker.nextNode();
            while (el) {
                if (String(el.tagName).toUpperCase() === 'VIDEO') consider(el);
                if (el.shadowRoot) visit(el.shadowRoot);
                el = walker.nextNode();
            }
        };
        try {
            visit(document);
        } catch (error) {
            console.error('查找视频失败:', error.message);
        }
        return best;
    }

    function geometryFromVideo(video) {
        const rect = video.getBoundingClientRect();
        if (rect.width < 20 || rect.height < 20) return null;
        // 原生全屏控制栏会吞掉底部的 pointerdown，自动定位时给它留出空间。
        const bottomGap = document.fullscreenElement === video ? 80 : 50;
        return {
            left: rect.left + rect.width * 5 / 200,
            width: rect.width * 95 / 100,
            top: rect.bottom - MODEL_HEIGHT - bottomGap
        };
    }

    function geometryFromWindow() {
        const windowWidth = window.innerWidth || document.documentElement.clientWidth || 800;
        const windowHeight = window.innerHeight || document.documentElement.clientHeight || 600;
        return {
            left: windowWidth * 0.05,
            width: Math.max(windowWidth * 0.9, 160),
            top: windowHeight - MODEL_HEIGHT - 50
        };
    }

    function normalizeSavedPosition(saved) {
        if (saved.coordSpace === 'fixed') return saved;
        return {
            left: Number(saved.left) - window.scrollX,
            top: Number(saved.top) - window.scrollY,
            width: Number(saved.width),
            height: saved.height,
            coordSpace: 'fixed'
        };
    }

    function getMountParent() {
        // 全屏容器外的 popover 虽然可见，却收不到点击。原生 video 等元素不渲染子节点。
        const fullscreen = document.fullscreenElement;
        if (fullscreen && !fullscreen.matches('video, audio, iframe, canvas, img, object, embed')) {
            return fullscreen;
        }
        return document.documentElement || document.body;
    }

    function mountModal(modal) {
        const parent = getMountParent();
        // 即使父节点相同，appendChild 也会先移除元素，打断进行中的拖拽。
        if (!parent || !modal || modal.parentNode === parent) return;
        parent.appendChild(modal);
    }

    function applyGeometry(modal, pos) {
        modal.style.transform = '';
        modal.classList.remove('shugua-subtitles-model-dragging');
        modal.style.left = Number(pos.left) + 'px';
        modal.style.top = Number(pos.top) + 'px';
        modal.style.width = Math.max(MIN_WIDTH, Number(pos.width)) + 'px';
        const height = Number(pos.height);
        modal.style.height = (Number.isFinite(height) && height >= MIN_HEIGHT ? height : MODEL_HEIGHT) + 'px';
    }

    function stopFollow() {
        if (followState && followState.observer) followState.observer.disconnect();
        followState = null;
    }

    function follow(modal, video) {
        stopFollow();
        const update = () => {
            if (!followState || followState.video !== video) return;
            if (modal.dataset.userMoved === 'true' || drag) return;
            if (modal.style.display !== 'block') return;
            if (!video.isConnected) {
                modal.dataset.needsVideo = 'true';
                modal.dataset.positioned = 'false';
                stopFollow();
                return;
            }
            const pos = geometryFromVideo(video);
            if (!pos) return;
            applyGeometry(modal, pos);
            modal.dataset.positioned = 'true';
            modal.dataset.needsVideo = 'false';
        };
        let observer = null;
        if (window.ResizeObserver) {
            observer = new ResizeObserver(update);
            observer.observe(video);
        }
        followState = { modal, video, observer, update };
        update();
    }

    function readSaved(url, callback) {
        try {
            chrome.storage.local.get([url], (result) => {
                if (chrome.runtime.lastError) {
                    callback(null);
                    return;
                }
                callback(result ? result[url] : null);
            });
        } catch (error) {
            callback(null);
        }
    }

    function resolvePosition(modal) {
        const token = ++positionToken;
        readSaved(window.location.href, (saved) => {
            if (token !== positionToken) return;
            if (modal.style.display !== 'block') return;
            if (modal.dataset.userMoved === 'true' || drag) return;

            if (isUsableSaved(saved)) {
                applyGeometry(modal, normalizeSavedPosition(saved));
                modal.dataset.positioned = 'true';
                modal.dataset.needsVideo = 'false';
                stopFollow();
                return;
            }

            const found = findLargestVideo();
            const pos = found && geometryFromVideo(found.video);
            if (pos) {
                applyGeometry(modal, pos);
                modal.dataset.positioned = 'true';
                modal.dataset.needsVideo = 'false';
                follow(modal, found.video);
                return;
            }

            if (modal.dataset.positioned === 'true') return;
            applyGeometry(modal, geometryFromWindow());
            modal.dataset.needsVideo = 'true';
            if (found) follow(modal, found.video);
        });
    }

    function flushDragVisual() {
        dragFrame = 0;
        if (!drag || drag.clientX == null) return;
        const dx = drag.clientX - drag.x;
        const dy = drag.clientY - drag.y;
        if (!drag.changed) {
            if (!dx && !dy) return;
            drag.changed = true;
            drag.modal.dataset.userMoved = 'true';
            drag.modal.dataset.positioned = 'true';
            drag.modal.dataset.needsVideo = 'false';
            stopFollow();
        }
        const { modal, rect } = drag;
        if (drag.resizing) {
            modal.style.width = Math.max(MIN_WIDTH, rect.width + dx) + 'px';
            modal.style.height = Math.max(MIN_HEIGHT, rect.height + dy) + 'px';
        } else {
            // 拖动期间只改 transform，避免每次 pointermove 都触发 layout。
            modal.style.transform = 'translate3d(' + dx + 'px,' + dy + 'px,0)';
        }
    }

    function queueDragVisual(e) {
        if (!drag || drag.pointerId !== e.pointerId) return;
        drag.clientX = e.clientX;
        drag.clientY = e.clientY;
        if (!dragFrame) dragFrame = requestAnimationFrame(flushDragVisual);
    }

    function bakeDragPosition(state) {
        const { modal, rect, resizing, changed } = state;
        if (changed && !resizing && state.clientX != null) {
            modal.style.left = (rect.left + (state.clientX - state.x)) + 'px';
            modal.style.top = (rect.top + (state.clientY - state.y)) + 'px';
        }
        modal.style.transform = '';
        modal.classList.remove('shugua-subtitles-model-dragging');
    }

    function finishDrag() {
        if (!drag) return;
        if (dragFrame) {
            cancelAnimationFrame(dragFrame);
            dragFrame = 0;
        }
        flushDragVisual();
        const state = drag;
        drag = null;
        bakeDragPosition(state);
        if (state.target.hasPointerCapture(state.pointerId)) {
            state.target.releasePointerCapture(state.pointerId);
        }
        if (!state.changed) return;

        const position = {
            left: parseFloat(state.modal.style.left),
            top: parseFloat(state.modal.style.top),
            width: parseFloat(state.modal.style.width),
            height: parseFloat(state.modal.style.height),
            coordSpace: 'fixed'
        };
        try {
            chrome.storage.local.set({ [window.location.href]: position }, () => {
                if (chrome.runtime.lastError) console.error(chrome.runtime.lastError.message);
            });
        } catch (error) {
            console.error('保存位置失败:', error.message);
        }
    }

    function bindDrag(modal) {
        if (modal.dataset.dragBound === 'true') return;
        modal.dataset.dragBound = 'true';

        let resize = modal.querySelector('.shugua-subtitles-model-resize');
        if (!resize) {
            resize = document.createElement('shugua-subtitles-model');
            resize.className = 'shugua-subtitles-model-resize';
            modal.appendChild(resize);
        }

        function startDrag(e, target) {
            if (drag || !e.isPrimary || e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            target.setPointerCapture(e.pointerId);
            modal.style.transform = '';
            modal.classList.add('shugua-subtitles-model-dragging');
            drag = {
                modal, target, pointerId: e.pointerId,
                resizing: target === resize,
                x: e.clientX, y: e.clientY,
                clientX: e.clientX, clientY: e.clientY,
                rect: modal.getBoundingClientRect(),
                changed: false
            };
        }

        modal.addEventListener('pointerdown', (e) => startDrag(e, e.target));

        // 原生视频全屏时 Chrome 将按下事件发给 video，按可见区域转交给对应的手柄。
        window.addEventListener('pointerdown', (e) => {
            if (e.target !== document.fullscreenElement || e.target.tagName !== 'VIDEO') return;
            if (modal.style.display !== 'block') return;
            const contains = (rect) => e.clientX >= rect.left && e.clientX < rect.right &&
                e.clientY >= rect.top && e.clientY < rect.bottom;
            if (contains(modal.getBoundingClientRect())) {
                startDrag(e, contains(resize.getBoundingClientRect()) ? resize : modal);
            }
        }, true);

        window.addEventListener('pointermove', (e) => {
            if (!drag || drag.modal !== modal) return;
            queueDragVisual(e);
        }, true);

        for (const type of ['pointerup', 'pointercancel']) {
            window.addEventListener(type, (e) => {
                if (drag && drag.modal === modal && drag.pointerId === e.pointerId) finishDrag();
            }, true);
        }
        modal.addEventListener('lostpointercapture', (e) => {
            if (drag && drag.pointerId === e.pointerId) finishDrag();
        });
        window.addEventListener('blur', finishDrag);
    }

    function ensureModal() {
        if (!getMountParent()) return null;
        if (modalRef && modalRef.isConnected) return modalRef;
        if (modalRef) {
            mountModal(modalRef);
            paintModal(modalRef);
            return modalRef;
        }

        const existing = document.getElementById(MODAL_ID);
        if (existing) {
            modalRef = existing;
            mountModal(existing);
            paintModal(existing);
            bindDrag(existing);
            return existing;
        }

        const modal = document.createElement('shugua-subtitles-model');
        modal.className = 'shugua-subtitles-model-modal';
        modal.id = MODAL_ID;
        modal.setAttribute('popover', 'manual');
        const move = document.createElement('shugua-subtitles-model');
        move.className = 'shugua-subtitles-model-move';
        move.id = MOVE_ID;
        modal.appendChild(move);
        getMountParent().appendChild(modal);
        modalRef = modal;
        if (modalRef) {
            paintModal(modalRef);
            bindDrag(modalRef);
        }
        return modalRef;
    }

    function paintModal(modal) {
        modal.style.setProperty('position', 'fixed', 'important');
        modal.style.background = 'rgb(0, 0, 0)';
        modal.style.setProperty('z-index', TOP_Z_INDEX, 'important');
        modal.style.borderRadius = '10px';
        if (!modal.hasAttribute('popover') && typeof modal.showPopover === 'function') {
            modal.setAttribute('popover', 'manual');
        }
        const handle = modal.querySelector('.shugua-subtitles-model-move');
        if (!handle) return;
        handle.style.display = 'block';
        handle.style.width = '100%';
        handle.style.height = '100%';
        handle.style.cursor = 'move';
    }

    function showModal(modal) {
        modal.style.display = 'block';
        promoteTopLayer(modal);
        if (modal.dataset.userMoved === 'true') {
            scheduleTopLayerBurst();
            return;
        }
        if (modal.dataset.positioned !== 'true') {
            const found = findLargestVideo();
            const pos = found && geometryFromVideo(found.video);
            applyGeometry(modal, pos || geometryFromWindow());
            if (pos) {
                modal.dataset.needsVideo = 'false';
                follow(modal, found.video);
            } else {
                modal.dataset.needsVideo = 'true';
                if (found) follow(modal, found.video);
            }
        }
        resolvePosition(modal);
        scheduleTopLayerBurst();
    }

    function hideModal(modal) {
        finishDrag();
        positionToken += 1;
        dismissPopover(modal);
        modal.style.display = 'none';
        stopFollow();
    }

    function dismissPopover(modal) {
        if (!modal || typeof modal.hidePopover !== 'function') return;
        try {
            modal.hidePopover();
        } catch (error) {
            // 未打开时 hidePopover 会抛错，可忽略。
        }
    }

    function promoteTopLayer(modal) {
        if (!modal) return;
        mountModal(modal);
        if (typeof modal.showPopover === 'function') {
            try {
                if (!modal.matches(':popover-open')) modal.showPopover();
                return;
            } catch (error) {
                // 不支持顶层显示时，靠 z-index 和 DOM 顺序兜底。
            }
        }
        if (!drag && modal.nextElementSibling) modal.parentNode.appendChild(modal);
    }

    function scheduleTopLayerBurst() {
        const delays = [0, 80, 200, 500];
        delays.forEach((ms) => {
            setTimeout(() => ensureTopLayer(), ms);
        });
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => {
                requestAnimationFrame(() => ensureTopLayer());
            });
        }
    }

    function toggleModal() {
        if (!getMountParent()) {
            const observer = new MutationObserver(() => {
                if (!getMountParent()) return;
                observer.disconnect();
                toggleModal();
            });
            observer.observe(document.documentElement, { childList: true, subtree: true });
            return false;
        }

        const modal = ensureModal();
        if (!modal) return false;
        if (modal.style.display === 'block') {
            hideModal(modal);
            return false;
        }
        showModal(modal);
        return true;
    }

    function ensureTopLayer() {
        if (!modalRef || modalRef.style.display !== 'block') return;
        if (!modalRef.isConnected) finishDrag();
        if (drag) return;
        promoteTopLayer(modalRef);

        if (modalRef.dataset.needsVideo === 'true' && modalRef.dataset.userMoved !== 'true') {
            const found = findLargestVideo();
            const pos = found && geometryFromVideo(found.video);
            if (pos) {
                applyGeometry(modalRef, pos);
                modalRef.dataset.positioned = 'true';
                modalRef.dataset.needsVideo = 'false';
                follow(modalRef, found.video);
            }
        }
    }

    function onViewportChange() {
        if (!followState || followState.modal.dataset.userMoved === 'true') return;
        followState.update();
    }

    if (!api.listening) {
        api.listening = true;
        window.addEventListener('resize', onViewportChange);
        document.addEventListener('fullscreenchange', () => {
            // 新进入全屏的播放器会排在已打开的 popover 上面。
            if (!drag && modalRef && modalRef.style.display === 'block') {
                if (document.fullscreenElement) dismissPopover(modalRef);
                promoteTopLayer(modalRef);
            }
            onViewportChange();
        });
        setInterval(ensureTopLayer, 500);
        chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
            if (!request || request.action !== 'toggleModal') return;
            try {
                const visible = toggleModal();
                sendResponse({ success: true, visible: !!visible });
            } catch (error) {
                sendResponse({ success: false, message: error.message });
            }
        });
    }

    api.describe = () => {
        const open = !!(modalRef && modalRef.isConnected && modalRef.style.display === 'block');
        try {
            const found = findLargestVideo();
            return {
                hasVideo: !!found,
                area: found ? found.area : 0,
                frameArea: Math.max(0, window.innerWidth) * Math.max(0, window.innerHeight),
                open,
                isTop: window === window.top
            };
        } catch (error) {
            return {
                hasVideo: false,
                area: 0,
                frameArea: Math.max(0, window.innerWidth) * Math.max(0, window.innerHeight),
                open,
                isTop: window === window.top
            };
        }
    };
    api.toggle = toggleModal;
    api.ensureTopLayer = ensureTopLayer;
    api.ready = true;
    console.log('字幕遮幕脚本已加载', window.location.href);
})();
