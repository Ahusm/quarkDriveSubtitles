    const HOST_ID = 'quark-subtitles-menu';
    const HOST_SELECTOR = `[id="${HOST_ID}"]`;
    // Shared controller and menu lifecycle state. Only browser modules use this object.
    const runtimeState = { session: null, host: null, open: false, closeTimer: 0, panelHideTimer: 0, subHideTimer: 0, hoverGraceUntil: 0, dragPointer: null, controller: null };
    const videoTracks = new WeakMap();
    function removeDuplicateHosts(root = document) {
        if (root.nodeType === 1 && root.matches(HOST_SELECTOR) && root !== runtimeState.host) {
            root.remove();
            return;
        }
        for (const el of root.querySelectorAll?.(HOST_SELECTOR) || []) {
            if (el !== runtimeState.host)
                el.remove();
        }
    }
    // Track ownership survives source/quality changes on the same HTMLVideoElement.
    // TextTrack has no removal API; reusing ours prevents accumulation on SPA playback.
    function ownedTracks(video) {
        if (!videoTracks.has(video))
            videoTracks.set(video, new Map());
        return videoTracks.get(video);
    }

export { runtimeState, ownedTracks, HOST_ID, removeDuplicateHosts };
