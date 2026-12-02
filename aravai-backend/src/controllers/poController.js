const svc = require('../services/poService');
const wrap = require('../utils/asyncWrap');
const { canApprove } = require('../utils/approvalAssignments');

exports.quotations = wrap(() => svc.approvedQuotations());
exports.prefill = wrap((req) => svc.prefill(req.params.id, req.query.vendor_id));
exports.list = wrap(async (req) => {
  const data = await svc.list(req.query);

  data.summary.can_approve = await canApprove(
    req.user,
    'purchase_order'
  );

  return data;
});

exports.get = wrap(async (req) => {
  const data = await svc.detail(req.params.id);

  data.can_approve = await canApprove(
    req.user,
    'purchase_order'
  );

  return data;
});
exports.approve = wrap((req) =>
  svc.approve(req.params.id, req.user.id, req.ip)
);

exports.reject = wrap((req) =>
  svc.reject(req.params.id, req.user.id, req.ip)
);
exports.create = wrap((req) => svc.create(req.body, req.user.id, req.ip), 201);
exports.cancel = wrap((req) => svc.cancel(req.params.id, req.user.id, req.ip));
exports.byIndent = wrap((req) => svc.byIndent(req.params.indentId));