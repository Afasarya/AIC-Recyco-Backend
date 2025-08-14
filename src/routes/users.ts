import { Router } from 'express';
import { authenticateToken } from '../middleware/auth';
import { getUserProfile, updateProfile } from '../controllers/userController';

const router = Router();

// Get user profile
router.get('/profile', authenticateToken, getUserProfile);

// Update user profile
router.put('/profile', authenticateToken, updateProfile);

export default router;