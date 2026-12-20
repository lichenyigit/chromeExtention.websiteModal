(() => {
    if (globalThis.__shuguaSubtitlesModel?.ready) return;

    const MODAL_ID = 'shugua-subtitles-model-modal';
    const MOVE_ID = 'shugua-subtitles-model-move';
    const MODEL_HEIGHT = 70;
    const TOP_Z_INDEX = '2147483647';

    const api = globalThis.__shuguaSubtitlesModel || {};
    globalThis.__shuguaSubtitlesModel = api;

    let modalRef = null;
    let positionToken = 0;
    let followState = null;

    function isUsableSaved(saved) {
        if (!saved) return false;
        const left = Number(saved.left);
        const top = Number(saved.top);
        const width = Number(saved.width);
        return Number.isFinite(left) && Number.isFinite(top) && Number.isFinite(width) && width >= 20;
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
            if (!root || !root.querySelectorAll) return;
            root.querySelectorAll('video').forEach(consider);
            root.querySelectorAll('*').forEach((el) => {
                if (el.shadowRoot) visit(el.shadowRoot);
            });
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
        return {
            left: rect.left + rect.width * 5 / 200,
            width: rect.width * 95 / 100,
            top: rect.top + rect.height - MODEL_HEIGHT - 50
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
            coordSpace: 'fixed'
        };
    }

    function getMountParent() {
        return document.documentElement || document.body;
    }

    function mountModal(modal) {
        const parent = getMountParent();
        if (!parent || !modal) return;
        parent.appendChild(modal);
    }

    function applyGeometry(modal, pos) {
        modal.style.left = Number(pos.left) + 'px';
        modal.style.top = Number(pos.top) + 'px';
        modal.style.width = Number(pos.width) + 'px';
        modal.style.height = MODEL_HEIGHT + 'px';
    }

    function stopFollow() {
        if (followState && followState.observer) followState.observer.disconnect();
        followState = null;
    }

    function follow(modal, video) {
        stopFollow();
        const update = () => {
            if (!followState || followState.video !== video) return;
            if (modal.dataset.userMoved === 'true' || modal.dataset.dragging === 'true') return;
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
            if (modal.dataset.userMoved === 'true' || modal.dataset.dragging === 'true') return;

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

    function bindDrag(elmnt) {
        if (elmnt.dataset.dragBound === 'true') return;
        elmnt.dataset.dragBound = 'true';

        let pos1 = 0, pos2 = 0, pos3 = 0, pos4 = 0;

        function dragMouseDown(e) {
            e = e || window.event;
            e.preventDefault();
            e.stopPropagation();
            pos3 = e.clientX;
            pos4 = e.clientY;
            elmnt.dataset.dragging = 'true';
            document.onmouseup = closeDragElement;
            document.onmousemove = elementDrag;
        }

        function elementDrag(e) {
            e = e || window.event;
            e.preventDefault();
            elmnt.dataset.userMoved = 'true';
            stopFollow();
            pos1 = pos3 - e.clientX;
            pos2 = pos4 - e.clientY;
            pos3 = e.clientX;
            pos4 = e.clientY;
            const curTop = parseInt(elmnt.style.top, 10) || 0;
            const curLeft = parseInt(elmnt.style.left, 10) || 0;
            elmnt.style.top = (curTop - pos2) + 'px';
            elmnt.style.left = (curLeft - pos1) + 'px';
        }

        function closeDragElement() {
            document.onmouseup = null;
            document.onmousemove = null;
            elmnt.dataset.dragging = 'false';
            if (elmnt.dataset.userMoved !== 'true') return;

            elmnt.dataset.positioned = 'true';
            elmnt.dataset.needsVideo = 'false';
            const modalPosition = {
                left: parseInt(elmnt.style.left, 10) || 0,
                top: parseInt(elmnt.style.top, 10) || 0,
                width: parseInt(elmnt.style.width, 10) || 0,
                coordSpace: 'fixed'
            };
            try {
                chrome.storage.local.set({ [window.location.href]: modalPosition }, () => {
                    if (chrome.runtime.lastError) console.error(chrome.runtime.lastError.message);
                });
            } catch (error) {
                console.error('保存位置失败:', error.message);
            }
        }

        const handle = document.getElementById(MOVE_ID);
        if (handle) handle.onmousedown = dragMouseDown;
        else elmnt.onmousedown = dragMouseDown;

        elmnt.addEventListener('pointerup', () => {
            const width = parseInt(elmnt.style.width, 10) || 0;
            const height = parseInt(elmnt.style.height, 10) || 0;
            const prevWidth = parseInt(elmnt.dataset.downWidth || '', 10) || 0;
            const prevHeight = parseInt(elmnt.dataset.downHeight || '', 10) || 0;
            if ((prevWidth && width !== prevWidth) || (prevHeight && height !== prevHeight)) {
                elmnt.dataset.userMoved = 'true';
                elmnt.dataset.positioned = 'true';
                elmnt.dataset.needsVideo = 'false';
                stopFollow();
            }
        });
        elmnt.addEventListener('pointerdown', () => {
            elmnt.dataset.downWidth = String(parseInt(elmnt.style.width, 10) || 0);
            elmnt.dataset.downHeight = String(parseInt(elmnt.style.height, 10) || 0);
        });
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

        const html = `<shugua-subtitles-model class="shugua-subtitles-model-modal" id="${MODAL_ID}" popover="manual">
                        <shugua-subtitles-model class="shugua-subtitles-model-move" id="${MOVE_ID}"></shugua-subtitles-model>
                      </shugua-subtitles-model>`;
        getMountParent().insertAdjacentHTML('beforeend', html);
        modalRef = document.getElementById(MODAL_ID);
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
        mountModal(modal);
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
        modal.style.setProperty('position', 'fixed', 'important');
        modal.style.setProperty('z-index', TOP_Z_INDEX, 'important');
        if (typeof modal.showPopover === 'function') {
            try {
                modal.showPopover();
            } catch (error) {
                // 已在 top layer 时重复 show 可能失败，继续靠 z-index / DOM 顺序兜底。
            }
        }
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
        promoteTopLayer(modalRef);

        if (modalRef.dataset.needsVideo === 'true' && modalRef.dataset.userMoved !== 'true' && modalRef.dataset.dragging !== 'true') {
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
        document.addEventListener('fullscreenchange', onViewportChange);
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
