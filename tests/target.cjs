// Exercise native source modules or the exact generated userscript.
module.exports = process.env.QDS_TEST_TARGET === 'source'
    ? require('../src/test-api.mjs')
    : require('../quark-drive-subtitles.user.js');
