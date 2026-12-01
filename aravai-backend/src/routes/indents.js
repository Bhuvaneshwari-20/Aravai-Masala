const router = require('express').Router();
const c = require('../controllers/indentController');
const { authenticate, authorize } = require('../middleware/auth');
const requireApprover = require('../middleware/requireApprover');
// module 'purchase' = the Purchase menu: Admin view + create + edit (cancel), Manager view + approve
router.use(authenticate);
router.get('/', authorize('purchase', 'view'), c.list);
router.post('/', authorize('purchase', 'create'), c.create);
router.put('/:id', authorize('purchase', 'edit'), c.update);
router.delete('/:id', authorize('purchase', 'edit'), c.remove);
router.get('/next-no', authorize('purchase', 'create'), c.nextNo);
router.get('/:id', authorize('purchase', 'view'), c.get);
router.patch('/:id/approve',      authorize('purchase', 'view'), requireApprover('indent'), c.approve);
router.patch('/:id/reject',       authorize('purchase', 'view'), requireApprover('indent'), c.reject);

router.patch('/:id/cancel', authorize('purchase', 'edit'), c.cancel);
router.patch('/:id/reedit-request', authorize('purchase', 'edit'), c.requestReedit);
router.patch('/:id/reedit-allow', authorize('purchase', 'view'), requireApprover('indent'), c.allowReedit);
module.exports = router;
