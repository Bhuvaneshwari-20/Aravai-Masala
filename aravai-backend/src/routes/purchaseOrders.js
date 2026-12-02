const router = require('express').Router();
const c = require('../controllers/poController');
const { authenticate, authorize } = require('../middleware/auth');
const requireApprover = require('../middleware/requireApprover');

router.use(authenticate);
router.get('/quotations', authorize('quotation', 'view'), c.quotations);      // above '/:id'
router.get('/quotations/:id', authorize('quotation', 'view'), c.prefill);
router.get('/', authorize('quotation', 'view'), c.list);
router.get('/:id', authorize('quotation', 'view'), c.get);
router.post('/', authorize('quotation', 'create'), c.create);
router.get('/indent/:indentId', authorize('quotation', 'view'), c.byIndent);
router.post('/:id/cancel', authorize('quotation', 'edit'), c.cancel);
router.post(
  '/:id/approve',
  authorize('quotation', 'view'),
  requireApprover('purchase_order'),
  c.approve
);

router.post(
  '/:id/reject',
  authorize('quotation', 'view'),
  requireApprover('purchase_order'),
  c.reject
);
module.exports = router;