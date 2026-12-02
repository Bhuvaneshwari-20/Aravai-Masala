const router = require('express').Router();
const c = require('../controllers/dashboardController');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate);
router.get('/today', authorize('batching', 'view'), c.today);
// Main dashboard: ?period=daily|monthly|yearly|custom (+ date | month | year | from & to)
router.get('/', authorize('batching', 'view'), c.main);
module.exports = router;
