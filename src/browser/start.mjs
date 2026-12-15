import { runtimeState } from './runtime.mjs';
import { BrowserController } from './controller.mjs';

    function startBrowser() {
        runtimeState.controller = new BrowserController();
        try {
            runtimeState.controller.start();
        }
        catch (error) {
            runtimeState.controller.dispose();
            throw error;
        }
    }

export { startBrowser };
