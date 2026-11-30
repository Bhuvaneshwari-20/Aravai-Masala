const svc = require('../services/quotationService');
const wrap = require('../utils/asyncWrap');

exports.indents = wrap(() => svc.approvedIndents());
exports.indentItems = wrap((req) => svc.indentItems(req.params.id));
exports.list = wrap((req) => svc.list(req.query));
exports.get = wrap((req) => svc.detail(req.params.id));
exports.create = wrap((req) => svc.create(req.body, req.user.id, req.ip), 201);
exports.cancel = wrap((req) => svc.cancel(req.params.id, req.user.id, req.ip));
exports.update = wrap((req) => svc.update(req.params.id, req.body, req.user.id, req.ip));
exports.approve = wrap((req) => svc.approve(req.params.id, req.body, req.user, req.ip));
exports.reject = wrap((req) => svc.reject(req.params.id, req.body, req.user, req.ip));
exports.resendEmail = wrap((req) => require('../services/quotationEmailService').sendWinnerEmails(req.params.id, true));