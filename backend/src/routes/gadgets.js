const express = require('express');
const router = express.Router();
const gadgetController = require('../controllers/gadgetController');
const { protect } = require('../middleware/auth');

router.post('/pair', protect, gadgetController.pairGadget);
router.get('/:gadgetId', protect, gadgetController.getGadgetInfo);

module.exports = router;
