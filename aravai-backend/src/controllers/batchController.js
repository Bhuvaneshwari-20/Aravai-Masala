const svc = require('../services/batchService');
const wrap = require('../utils/asyncWrap');

exports.list = wrap((req) => svc.list(req.query));
exports.readiness = wrap((req) => svc.readiness(req.query));
exports.directList = wrap((req) => svc.directList(req.query));
exports.directCreate = wrap((req) => svc.directCreate(req.body, req.user, req.ip), 201);
exports.directCheck = wrap((req) => svc.directCheck(req.params.id));
exports.directIndent = wrap((req) => svc.directIndent(req.params.id, req.body, req.user, req.ip), 201);
exports.active = wrap(() => svc.active());
exports.staff = wrap(() => svc.staff());
exports.weighingMachines = wrap(() => svc.weighingMachines());
exports.verifyMachine = wrap((req) => svc.verifyMachine(req.body));
exports.get = wrap((req) => svc.getById(req.params.id));
exports.start = wrap((req) => svc.start(req.body, req.user.id, req.ip), 201);
exports.addBatching = wrap((req) => svc.addBatching(req.params.id, req.body, req.user, req.ip), 201);
exports.addExtraMaterial = wrap((req) => svc.addExtraMaterial(req.params.id, req.body, req.user, req.ip), 201);
exports.updateMaterial = wrap((req) => svc.updateMaterial(req.params.id, req.params.materialId, req.body, req.user, req.ip));
exports.removeMaterial = wrap((req) => svc.removeMaterial(req.params.id, req.params.materialId, req.user, req.ip));
exports.removeBatch = wrap((req) => svc.removeBatch(req.params.id, req.user, req.ip));
exports.completeBatching = wrap((req) => svc.completeBatching(req.params.id, req.user.id, req.ip));
exports.hold = wrap((req) => svc.hold(req.params.id, req.body, req.user.id, req.ip));
exports.resume = wrap((req) => svc.resume(req.params.id, req.user.id, req.ip));


exports.setRoastPairs = wrap((req) => svc.setRoastPairs(req.params.id, req.body, req.user, req.ip));