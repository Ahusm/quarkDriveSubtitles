import { claimInstance } from './browser/bootstrap.mjs';

// Native ESM development entry. The release linker preserves the same initialization order.

if (claimInstance()) {
    const { startBrowser } = await import('./browser/start.mjs');
    startBrowser();
}
