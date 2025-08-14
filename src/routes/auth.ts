import { Router } from 'express';
import { body } from 'express-validator';
import { 
  register, 
  login, 
  googleAuth, 
  logout, 
  refreshToken,
  getProfile 
} from '../controllers/authController';
import { authenticateToken } from '../middleware/auth';

const router = Router();

// Register
router.post('/register', [
  body('email').isEmail().normalizeEmail(),
  body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
  body('name').trim().notEmpty().withMessage('Name is required'),
  body('phone').optional().isMobilePhone('any')
], register);

// Login
router.post('/login', [
  body('email').isEmail().normalizeEmail(),
  body('password').notEmpty().withMessage('Password is required')
], login);

// Google Auth
router.post('/google', [
  body('token').notEmpty().withMessage('Google token is required')
], googleAuth);

// Logout
router.post('/logout', authenticateToken, logout);

// Refresh Token
router.post('/refresh', refreshToken);

// Get Profile (protected route)
router.get('/profile', authenticateToken, getProfile);

export default router;