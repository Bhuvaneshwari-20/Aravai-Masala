const svc = require('../services/grnService');
const wrap = require('../utils/asyncWrap');

exports.openPOs = wrap((req) => svc.openPOs(req.query));
exports.prefill = wrap((req) => svc.prefill(req.params.poId));
exports.byPo = wrap((req) => svc.poInfo(Number(req.params.poId)));
exports.list = wrap((req) => svc.list(req.query));
exports.get = wrap((req) => svc.detail(req.params.id));
exports.create = wrap((req) => svc.create(req.body, req.user.id, req.ip), 201);
exports.tracker = wrap((req) => svc.tracker(req.query));
exports.report = wrap((req) => svc.report(req.query));