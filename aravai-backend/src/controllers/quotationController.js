const svc = require('../services/quotationService');
const wrap = require('../utils/asyncWrap');
const { canApprove } = require('../utils/approvalAssignments');

exports.list = wrap(async (req) => {
  const data = await svc.list(req.query);
  data.summary.can_approve = await canApprove(req.user, 'quotation');
  return data;
});

exports.get = wrap(async (req) => {
  const data = await svc.detail(req.params.id);
  data.can_approve = await canApprove(req.user, 'quotation');
  return data;
});

// rest same
exports.indents = wrap(() => svc.approvedIndents());
exports.indentItems = wrap((req) => svc.indentItems(req.params.id));
exports.create = wrap((req) => svc.create(req.body, req.user.id, req.ip), 201);
exports.cancel = wrap((req) => svc.cancel(req.params.id, req.user.id, req.ip));
exports.update = wrap((req) => svc.update(req.params.id, req.body, req.user.id, req.ip));
exports.approve = wrap((req) => svc.approve(req.params.id, req.body, req.user, req.ip));
exports.reject = wrap((req) => svc.reject(req.params.id, req.body, req.user, req.ip));
exports.resendEmail = wrap((req) => require('../services/quotationEmailService').sendWinnerEmails(req.params.id, true));