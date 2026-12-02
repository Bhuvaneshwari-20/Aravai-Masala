const router = require('express').Router();
const c = require('../controllers/grnController');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate);
router.get('/purchase-orders', authorize('grn', 'view'), c.openPOs);            // open POs with something pending   (keep these above '/:id')
router.get('/purchase-orders/:poId', authorize('grn', 'view'), c.prefill);      // vendor + indent + materials + PO qty + pending of one PO
router.get('/po/:poId', authorize('grn', 'view'), c.byPo);                      // GRN history of one PO
router.get('/', authorize('grn', 'view'), c.list);
router.get('/:id', authorize('grn', 'view'), c.get);
router.post('/', authorize('grn', 'create'), c.create);
router.get('/tracker', authorize('grn', 'view'), c.tracker);
router.get('/report', authorize('grn', 'view'), c.report);
module.exports = router;
