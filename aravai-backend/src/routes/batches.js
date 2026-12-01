const router = require('express').Router();
const c = require('../controllers/batchController');
const rc = require('../controllers/recipeController');
const { authenticate, authorize } = require('../middleware/auth');
const requireApprover = require('../middleware/requireApprover');

router.use(authenticate);
// fixed paths first, then /:id
router.get('/', authorize('batching', 'view'), c.list);
router.get('/active', authorize('batching', 'view'), c.active);
router.get('/readiness', authorize('batching', 'view'), c.readiness);
// Direct Batching (no Sales Invoice): plan -> material check -> Indent for selected shortages -> POST / with direct_request_id
router.get('/direct-requests', authorize('batching', 'view'), c.directList);
router.post('/direct-requests', authorize('batching', 'create'), c.directCreate);
router.get('/direct-requests/:id/material-check', authorize('batching', 'view'), c.directCheck);
router.post('/direct-requests/:id/indent', authorize('purchase', 'create'), c.directIndent);   // same permission as a normal Indent
router.get('/staff', authorize('batching', 'view'), c.staff);
router.get('/recipe-materials', authorize('batching', 'view'), rc.addableMaterials);
router.post('/recipe-materials', authorize('batching', 'create'), rc.addMaterial);
router.get('/weighing-machines', authorize('batching', 'view'), c.weighingMachines);
router.post('/verify-machine', authorize('batching', 'create'), c.verifyMachine);
router.post('/', authorize('batching', 'create'), c.start);
router.get('/:id', authorize('batching', 'view'), c.get);
router.delete('/:id', authorize('batching', 'delete'), c.removeBatch);
router.post('/:id/batching', authorize('batching', 'create'), c.addBatching);
router.post('/:id/extra-material', authorize('batching', 'edit'), c.addExtraMaterial);
router.put('/:id/materials/:materialId', authorize('batching', 'edit'), c.updateMaterial);
router.delete('/:id/materials/:materialId', authorize('batching', 'edit'), c.removeMaterial);
router.post('/:id/batching/complete', authorize('batching', 'edit'), c.completeBatching);
router.patch('/:id/hold', authorize('batching', 'view'), requireApprover('batching'), c.hold);
router.patch('/:id/resume', authorize('batching', 'view'), requireApprover('batching'), c.resume);
router.put('/:id/roast-pairs', authorize('batching', 'edit'), c.setRoastPairs);

module.exports = router;