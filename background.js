// 点图标时把脚本注入到所有 frame，再只切换真正有视频的那个 frame。
// activeTab 只覆盖顶层页面的源站，跨域播放器 iframe 必须靠 host_permissions 才能注入。
// 已打开的页面不会自动带上内容脚本，所以不能依赖 sendMessage，否则必须先刷新。

async function listFrameIds(tabId) {
    try {
        const results = await chrome.scripting.executeScript({
            target: { tabId, allFrames: true },
            world: 'ISOLATED',
            func: () => true
        });
        const ids = (results || []).map((item) => item.frameId).filter((id) => id !== undefined);
        if (ids.length) return ids;
    } catch (error) {
        console.error('枚举框架失败:', error.message);
    }
    return [0];
}

async function injectFrame(tabId, frameId) {
    const target = { tabId, frameIds: [frameId] };
    try {
        await chrome.scripting.insertCSS({
            target,
            files: ['content/css.css']
        });
    } catch (error) {
        console.error('注入样式失败:', frameId, error.message);
    }
    try {
        await chrome.scripting.executeScript({
            target,
            files: ['content/js.js'],
            world: 'ISOLATED'
        });
    } catch (error) {
        console.error('注入脚本失败:', frameId, error.message);
    }
}

async function injectAssets(tabId) {
    const ids = await listFrameIds(tabId);
    await Promise.all(ids.map((frameId) => injectFrame(tabId, frameId)));
}

function describeFrame() {
    const frameArea = Math.max(0, window.innerWidth) * Math.max(0, window.innerHeight);
    const api = globalThis.__shuguaSubtitlesModel;
    if (!api || !api.describe) {
        return { hasVideo: false, area: 0, frameArea, open: false, isTop: window === window.top };
    }
    return api.describe();
}

async function describeFrames(tabId) {
    const ids = await listFrameIds(tabId);
    const described = await Promise.all(ids.map(async (frameId) => {
        try {
            const [result] = await chrome.scripting.executeScript({
                target: { tabId, frameIds: [frameId] },
                world: 'ISOLATED',
                func: describeFrame
            });
            return result;
        } catch (error) {
            console.error('读取框架失败:', frameId, error.message);
            return null;
        }
    }));
    return described.filter(Boolean);
}

async function toggleFrame(tabId, frameId) {
    await chrome.scripting.executeScript({
        target: { tabId, frameIds: [frameId] },
        world: 'ISOLATED',
        func: () => {
            const api = globalThis.__shuguaSubtitlesModel;
            if (!api || !api.toggle) return;
            const visible = api.toggle();
            if (visible && api.ensureTopLayer) api.ensureTopLayer();
        }
    });
}

async function toggleFrameSafe(tabId, frameId) {
    try {
        await toggleFrame(tabId, frameId);
    } catch (error) {
        console.error('切换框架失败:', frameId, error.message);
    }
}

function pickTarget(results) {
    const frames = (results || []).filter((item) => item && item.result && item.frameId !== undefined);
    const withVideo = frames.filter((item) => item.result.hasVideo);
    // 小广告也有 video 标签。只有足够大的画面才优先，否则选视口最大的那个框架。
    const minPlayerArea = 480 * 270;
    const sized = withVideo.filter((item) => (item.result.area || 0) >= minPlayerArea);
    sized.sort((a, b) => (b.result.area || 0) - (a.result.area || 0));
    if (sized.length) return sized[0];
    withVideo.sort((a, b) => (b.result.frameArea || 0) - (a.result.frameArea || 0));
    if (withVideo.length) return withVideo[0];
    return frames.find((item) => item.result.isTop) || frames[0] || null;
}

async function toggleCurtain(tabId) {
    await injectAssets(tabId);
    const results = await describeFrames(tabId);
    const target = pickTarget(results);
    if (!target) return;

    console.log('遮幕目标框架:', target.frameId, target.result);
    const openFrames = results.filter((item) => item.result && item.result.open && item.frameId !== target.frameId);

    if (target.result.open) {
        await toggleFrameSafe(tabId, target.frameId);
        for (const item of openFrames) await toggleFrameSafe(tabId, item.frameId);
        return;
    }

    for (const item of openFrames) await toggleFrameSafe(tabId, item.frameId);
    await toggleFrameSafe(tabId, target.frameId);
}

chrome.action.onClicked.addListener((tab) => {
    if (tab.id == null) return;
    toggleCurtain(tab.id).catch(async (error) => {
        console.error('全框架切换失败，改为顶层页面:', error.message);
        try {
            await injectFrame(tab.id, 0);
            await toggleFrame(tab.id, 0);
        } catch (fallbackError) {
            console.error('顶层切换失败:', fallbackError.message);
        }
    });
});
