// Windows VMP signing point (after Authenticode / exe resource edits)
exports.default = (ctx) => require('./vmp-sign.cjs').afterSign(ctx)
