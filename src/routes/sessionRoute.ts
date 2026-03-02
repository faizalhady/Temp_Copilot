import { Router } from 'express';
import {
    sendMessageController,
    cancelSessionController,
    deleteSessionController,
    getSessionController,
    listAllSessionsController,
    getSessionStatusController
} from '../controllers/sessionController.js';
import { authMiddleware } from '../middleware/authMiddleware.js';

const router = Router();

// Routes that do NOT require authentication
router.get('/status', getSessionStatusController);

// Apply authMiddleware to all subsequent routes in this router
// router.use(authMiddleware);

// Routes that DO require authentication
router.post('/message', authMiddleware, sendMessageController);
router.post('/cancel/:sessionId', authMiddleware, cancelSessionController);
router.delete('/delete/:sessionId', authMiddleware, deleteSessionController);
router.get('/resume/:sessionId', authMiddleware, getSessionController);
router.get('/history', authMiddleware, listAllSessionsController);

export default router;