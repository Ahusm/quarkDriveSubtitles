import { externalCacheStats, planExternalCache, clearUnusedExternal } from './core/external-cache.mjs';
import { ttmlTime, parseTtml } from './parsers/ttml.mjs';
import { assFontTable, validateAssFontFiles, assFontNames, assDeclaredFonts, assFontReport } from './core/ass-fonts.mjs';
import { coverageKeys, coverageLabel, trackCoverage } from './core/cache-coverage.mjs';
import { preloadWindows, mergeWindow, registerTimeline, timelineWindow, windowEntries } from './core/timeline.mjs';
import { convertAssDocument, convertChinese, cueText, normalizeAssScale, scaleAssDocument } from './core/conversion.mjs';
import { collectSrt, exportFilename, srtBlock, srtTime } from './services/export.mjs';
import { collectTrackSamples, exportRanges } from './services/track-samples.mjs';
import { assScaleFor, captionCss, captionShadow, measureFont, normalizeStyle, readStyle } from './core/style.mjs';
import { autoMatches, automaticAllowed, cloudFile, directorySubtitles, listFolder, listSubtitleFolder, matching } from './services/quark.mjs';
import { matchPreference, readChoices, saveChoice, trackIdentity, validChoice } from './storage/choices.mjs';
import { assetKey, diskFence, diskScopes, diskDeleteScope, diskCoverage, diskClear, diskDrop, diskGet, diskOpen, diskPut, diskStats, windowKey } from './storage/subtitle-cache.mjs';
import { compactMoov, decode, indexTrack, packMoov, parseMetadata, ranges, readMoov, storeMoov, trackDescription, unpackMoov } from './parsers/mp4.mjs';
import { createRangeScheduler, readRange, request } from './core/transport.mjs';
import { extract } from './services/extraction.mjs';
import { pool } from './core/scheduling.mjs';
import { decodeFile, parseExternal } from './parsers/external.mjs';

    // CommonJS compatibility in the release is generated from these named exports.

export { externalCacheStats, planExternalCache, clearUnusedExternal, ttmlTime, parseTtml, assScaleFor, assFontTable, validateAssFontFiles, assFontNames, assDeclaredFonts, assFontReport, coverageKeys, coverageLabel, trackCoverage, preloadWindows, createRangeScheduler, diskFence, diskScopes, diskDeleteScope, diskCoverage, registerTimeline, timelineWindow, scaleAssDocument, normalizeAssScale, convertAssDocument, exportRanges, collectSrt, collectTrackSamples, srtTime, srtBlock, exportFilename, normalizeStyle, readStyle, captionShadow, captionCss, measureFont, directorySubtitles, listSubtitleFolder, autoMatches, automaticAllowed, readChoices, saveChoice, matchPreference, trackIdentity, validChoice, diskOpen, diskGet, diskPut, diskDrop, diskStats, diskClear, assetKey, windowKey, windowEntries, mergeWindow, convertChinese, cueText, trackDescription, request, readRange, readMoov, parseMetadata, compactMoov, packMoov, unpackMoov, storeMoov, indexTrack, extract, decode, decodeFile, parseExternal, pool, ranges, matching, listFolder, cloudFile };
