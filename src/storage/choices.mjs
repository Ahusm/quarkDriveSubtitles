import { embeddedCodecSupported, supported, validFid } from '../core/identity.mjs';

    // ---- 08. Per-video choice persistence ----
    // Per-video choices are separate from the media cache and subtitle styling.
    const PREF_KEY = 'qds-subtitle-choice-v1', PREF_LIMIT = 500;
    const trackIdentity = t => ({ id: t.id, language: String(t.extendedLanguage || t.language || 'und').toLowerCase(), name: String(t.name || '').trim().slice(0, 300), codec: t.codec });
    function validChoice(x) {
        if (!x || typeof x !== 'object')
            return false;
        if (x.kind === 'off' || x.kind === 'local')
            return true;
        if (x.kind === 'cloud')
            return validFid(x.fid) && typeof x.name === 'string' && x.name.length <= 1000 && supported(x.name);
        const t = x.track;
        return x.kind === 'embedded' && Number.isSafeInteger(t?.id) && t.id > 0 && typeof t.language === 'string' && /^[a-z0-9-]{1,35}$/i.test(t.language) && typeof t.name === 'string' && t.name.length <= 300 && embeddedCodecSupported(t.codec);
    }
    function readChoices(storage) {
        const out = { enabled: true, videos: {}, secondaryVideos: {} };
        try {
            const x = JSON.parse(storage.getItem(PREF_KEY) || '{}');
            if (typeof x.enabled === 'boolean')
                out.enabled = x.enabled;
            for (const [fid, v] of Object.entries(x.videos || {}).filter(([id, v]) => validFid(id) && validChoice(v) && Number.isFinite(v.at)).sort((a, b) => b[1].at - a[1].at).slice(0, PREF_LIMIT))
                out.videos[fid] = v;
            for (const [fid, v] of Object.entries(x.secondaryVideos || {}).filter(([id, v]) => validFid(id) && validChoice(v) && Number.isFinite(v.at)).sort((a,b)=>b[1].at-a[1].at).slice(0,PREF_LIMIT)) out.secondaryVideos[fid]=v;
        }
        catch { }
        return out;
    }
    function saveChoice(db, fid, choice, at = Date.now(), secondary = false) {
        if (!db.enabled || !validFid(fid) || !validChoice(choice))
            return false;
        const field = secondary ? "secondaryVideos" : "videos";
        db[field] ??= {};
        db[field][fid] = { ...choice, at };
        db[field] = Object.fromEntries(Object.entries(db[field]).sort((a, b) => b[1].at - a[1].at).slice(0, PREF_LIMIT));
        return true;
    }
    function matchPreference(tracks, choice, sameVideo = false) {
        // Track identities are meaningful only within the same video.
        if (!sameVideo || !validChoice(choice) || choice.kind !== 'embedded')
            return null;
        const wanted = choice.track, eligible = tracks.filter(t => embeddedCodecSupported(t.codec)&&t.codec===wanted.codec), describe = t => trackIdentity(t);
        const language = t => describe(t).language === wanted.language;
        const name = t => describe(t).name.toLowerCase() === wanted.name.toLowerCase();
        const exact = eligible.find(t => t.id === wanted.id && language(t) && name(t));
        if (exact)
            return exact;
        if (wanted.language === 'und' && !wanted.name)
            return null;
        const matchingLanguage = eligible.filter(language);
        if (wanted.name) {
            const named = matchingLanguage.filter(name);
            if (named.length === 1)
                return named[0];
            if (named.length > 1)
                return null;
        }
        if (matchingLanguage.length === 1 && (!wanted.name || name(matchingLanguage[0])))
            return matchingLanguage[0];
        return null;
    }

export { readChoices, saveChoice, matchPreference, trackIdentity, validChoice, PREF_KEY };
