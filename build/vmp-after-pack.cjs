// macOS VMP signing point (before codesign)
exports.default = (ctx) => require('./vmp-sign.cjs').afterPack(ctx)
