const router = require('express').Router();
const c = require('../controllers/quotationController');
const { authenticate, authorize } = require('../middleware/auth');
const requireApprover = require('../middleware/requireApprover');
// Purchase Department: view / create / edit.  Manager: view / approve.  Super Admin: everything (decided by role).
// Admin is refused ('quotation' is not in ADMIN_ACCESS).
router.use(authenticate);
router.get('/indents', authorize('quotation', 'view'), c.indents);            // keep these two above '/:id'
router.get('/indents/:id', authorize('quotation', 'view'), c.indentItems);
router.get('/', authorize('quotation', 'view'), c.list);
router.get('/:id', authorize('quotation', 'view'), c.get);
router.post('/', authorize('quotation', 'create'), c.create);
router.put('/:id', authorize('quotation', 'edit'), c.update);                 // edit a rejected quotation and send it again
router.post('/:id/cancel', authorize('quotation', 'edit'), c.cancel);
const managerOnly = (req, res, next) =>
  req.user.role_name === 'Manager' ? next() : res.status(403).json({ success: false, message: 'Only the Manager can approve or reject quotations' });

router.post('/:id/approve',      authorize('quotation', 'view'), requireApprover('quotation'), c.approve);
router.post('/:id/reject',       authorize('quotation', 'view'), requireApprover('quotation'), c.reject);
router.post('/:id/resend-email', authorize('quotation', 'view'), requireApprover('quotation'), c.resendEmail);
module.exports = router;