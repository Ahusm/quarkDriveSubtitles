    // Pure file identity and supported external subtitle types.
    const validFid = id => typeof id === 'string' && /^[a-f0-9]{32}$/i.test(id);
    const supported = name => /\.(srt|vtt|ass|ssa|ttml|dfxp)$/i.test(name);

    const embeddedCodecSupported = codec => codec === 'tx3g' || codec === 'wvtt';

export { validFid, supported, embeddedCodecSupported };
