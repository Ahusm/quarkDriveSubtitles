    // Claim ownership before browser initialization, including duplicate userscript sandboxes.
    const instanceRoot = document.documentElement;
    const instanceAttr = 'data-qds-controller-active';
    function claimInstance() {
        if (instanceRoot.hasAttribute(instanceAttr)) return false;
        instanceRoot.setAttribute(instanceAttr, '');
        return true;
    }

export { instanceRoot, instanceAttr, claimInstance };
