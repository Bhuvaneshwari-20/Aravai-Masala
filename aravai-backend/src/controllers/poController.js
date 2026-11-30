const svc = require('../services/poService');
const wrap = require('../utils/asyncWrap');

exports.quotations = wrap(() => svc.approvedQuotations());
exports.prefill = wrap((req) => svc.prefill(req.params.id, req.query.vendor_id));
exports.list = wrap((req) => svc.list(req.query));
exports.get = wrap((req) => svc.detail(req.params.id));
exports.create = wrap((req) => svc.create(req.body, req.user.id, req.ip), 201);
exports.cancel = wrap((req) => svc.cancel(req.params.id, req.user.id, req.ip));
exports.byIndent = wrap((req) => svc.byIndent(req.params.indentId));