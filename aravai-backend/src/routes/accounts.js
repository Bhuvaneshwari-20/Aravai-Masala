const router = require('express').Router();
const c = require('../controllers/accountController');
const { authenticate } = require('../middleware/auth');
const allowRoles = require('../middleware/allowRoles');
const { SUPER, ADMIN } = require('../utils/roles');

// Super Admin manages every account and its permissions. Admin manages the staff he created. Nobody else.
router.use(authenticate, allowRoles(SUPER, ADMIN));
router.get('/', c.list);
router.get('/summary', c.summary);
router.get('/roles', c.roles);
router.post('/', c.create);
router.get('/roles/manage', allowRoles(SUPER), c.rolesManage);          // roles + user counts, for the Roles tab
router.post('/roles', allowRoles(SUPER), c.roleCreate);
router.put('/roles/:id', allowRoles(SUPER), c.roleUpdate);
router.delete('/roles/:id', allowRoles(SUPER), c.roleRemove);
router.get('/roles/permissions', allowRoles(SUPER), c.rolePermissions);   // must stay BEFORE /:id/permissions
router.get('/:id/permissions', allowRoles(SUPER), c.permissions);          // saved (or role-default) permissions of one user
router.put('/:id', c.update);
router.patch('/:id/active', c.setActive);
router.delete('/:id', allowRoles(SUPER), c.remove);  
router.get('/approvals', allowRoles(SUPER), c.approvals);
router.put('/approvals/:key', allowRoles(SUPER), c.setApprovers);                      // Super Admin only
module.exports = router;router.get('/roles/permissions', allowRoles(SUPER), c.rolePermissions);