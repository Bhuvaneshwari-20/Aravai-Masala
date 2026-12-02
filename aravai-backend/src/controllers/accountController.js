const svc = require('../services/accountService');
const roles = require('../services/roleService');
const wrap = require('../utils/asyncWrap');

exports.list = wrap((req) => svc.list(req.user));
exports.summary = wrap((req) => svc.summary(req.user));
exports.roles = wrap(() => svc.staffRoles());
exports.create = wrap((req) => svc.create(req.user, req.body, req.ip), 201);
exports.update = wrap((req) => svc.update(req.user, req.params.id, req.body, req.ip));
exports.setActive = wrap((req) => svc.setActive(req.user, req.params.id, req.body.is_active, req.ip));
exports.rolePermissions = wrap(() => svc.rolePermissions());
exports.rolesManage = wrap(() => roles.list());
exports.roleCreate = wrap((req) => roles.create(req.body, req.user, req.ip), 201);
exports.roleUpdate = wrap((req) => roles.update(req.params.id, req.body, req.user, req.ip));
exports.roleRemove = wrap((req) => roles.remove(req.params.id, req.user, req.ip));
exports.permissions = wrap((req) => svc.permissionsOf(req.user, req.params.id));
exports.remove = wrap((req) => svc.remove(req.user, req.params.id, req.ip));
exports.approvals = wrap((req) => svc.approvalsOverview(req.user));
exports.setApprovers = wrap((req) => svc.setApprovers(req.user, req.params.key, req.body.user_ids, req.ip));