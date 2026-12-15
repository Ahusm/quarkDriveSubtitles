    // Pure file identity and supported external subtitle types.
    const validFid = id => typeof id === 'string' && /^[a-f0-9]{32}$/i.test(id);
    const supported = name => /\.(srt|vtt|ass|ssa)$/i.test(name);

export { validFid, supported };
