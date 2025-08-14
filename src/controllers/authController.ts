import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt, { SignOptions } from 'jsonwebtoken';
import { validationResult } from 'express-validator';
import { OAuth2Client } from 'google-auth-library';
import { prisma } from '../config/database';
import { AuthRequest } from '../middleware/auth';
import crypto from 'crypto';

const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

// Generate JWT tokens
const generateTokens = (userId: number) => {
  const jwtSecret = process.env.JWT_SECRET;
  const jwtRefreshSecret = process.env.JWT_REFRESH_SECRET;
  
  if (!jwtSecret || !jwtRefreshSecret) {
    throw new Error('JWT secrets are not configured');
  }
  
  // Define payload and options explicitly
  const payload = { userId };
  const accessTokenOptions: SignOptions = { 
    expiresIn: (process.env.JWT_EXPIRES_IN ?? '15m') as SignOptions['expiresIn']
  };
  const refreshTokenOptions: SignOptions = { 
    expiresIn: (process.env.JWT_REFRESH_EXPIRES_IN ?? '7d') as SignOptions['expiresIn']
  };
  
  const accessToken = jwt.sign(payload, jwtSecret, accessTokenOptions);
  const refreshToken = jwt.sign(payload, jwtRefreshSecret, refreshTokenOptions);
  
  return { accessToken, refreshToken };
};

// Register
export const register = async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { email, password, name, phone } = req.body;

    // Check if user already exists
    const existingUser = await prisma.user.findUnique({
      where: { email }
    });

    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: 'User with this email already exists'
      });
    }

    // Hash password
    const saltRounds = 12;
    const hashedPassword = await bcrypt.hash(password, saltRounds);

    // Create user
    const user = await prisma.user.create({
      data: {
        email,
        password: hashedPassword,
        name,
        phone: phone || null,
        provider: 'local',
        lastLogin: new Date()
      }
    });

    const { accessToken, refreshToken } = generateTokens(user.id);

    const { password: _, ...userWithoutPassword } = user;
    
    res.status(201).json({
      success: true,
      message: 'User registered successfully',
      data: {
        user: userWithoutPassword,
        tokens: {
          accessToken,
          refreshToken
        }
      }
    });

  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

// Login
export const login = async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { email, password } = req.body;

    // Find user
    const user = await prisma.user.findUnique({
      where: { email }
    });

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password'
      });
    }

    // Check if user registered with Google
    if (user.provider === 'google') {
      return res.status(400).json({
        success: false,
        message: 'This account was registered with Google. Please use Google Sign-In.'
      });
    }

    // Verify password
    if (!user.password) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password'
      });
    }

    const isValidPassword = await bcrypt.compare(password, user.password);
    if (!isValidPassword) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password'
      });
    }

    // Generate tokens
    const { accessToken, refreshToken } = generateTokens(user.id);

    // Update last login and streak
    const today = new Date();
    const lastLogin = user.lastLogin;
    
    let newStreakDays = user.streakDays;
    if (lastLogin) {
      const daysDiff = Math.floor((today.getTime() - lastLogin.getTime()) / (1000 * 60 * 60 * 24));
      if (daysDiff === 1) {
        newStreakDays += 1; // Consecutive day
      } else if (daysDiff > 1) {
        newStreakDays = 1; // Reset streak
      }
    } else {
      newStreakDays = 1; // First login
    }

    const updatedUser = await prisma.user.update({
      where: { id: user.id },
      data: {
        lastLogin: today,
        streakDays: newStreakDays
      }
    });

    const { password: _, ...userWithoutPassword } = updatedUser;
    
    res.json({
      success: true,
      message: 'Login successful',
      data: {
        user: userWithoutPassword,
        tokens: {
          accessToken,
          refreshToken
        }
      }
    });

  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

// Google Authentication
export const googleAuth = async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { token } = req.body;

    if (!process.env.GOOGLE_CLIENT_ID) {
      console.error('GOOGLE_CLIENT_ID is not configured');
      return res.status(500).json({
        success: false,
        message: 'Google authentication is not properly configured'
      });
    }

    console.log('Verifying Google token...');
    
    // Verify Google token
    const ticket = await client.verifyIdToken({
      idToken: token,
      audience: process.env.GOOGLE_CLIENT_ID,
    });

    const payload = ticket.getPayload();
    if (!payload) {
      console.log('Invalid Google token payload');
      return res.status(400).json({
        success: false,
        message: 'Invalid Google token'
      });
    }

    console.log('Google token verified successfully:', {
      email: payload.email,
      name: payload.name,
      googleId: payload.sub
    });

    const { sub: googleId, email, name, picture } = payload;

    if (!email) {
      return res.status(400).json({
        success: false,
        message: 'Email not provided by Google'
      });
    }

    // Check if user exists
    let user = await prisma.user.findFirst({
      where: {
        OR: [
          { googleId: googleId },
          { email: email }
        ]
      }
    });

    if (user && !user.googleId) {
      // User exists with email but no Google ID, update it
      console.log('Updating existing user with Google ID');
      user = await prisma.user.update({
        where: { id: user.id },
        data: {
          googleId,
          provider: 'google',
          profileImage: picture || user.profileImage,
          isVerified: true
        }
      });
    } else if (!user) {
      // Create new user
      console.log('Creating new user from Google auth');
      user = await prisma.user.create({
        data: {
          email: email,
          name: name || 'Google User',
          googleId,
          provider: 'google',
          profileImage: picture,
          isVerified: true
        }
      });
    }

    // Generate tokens
    const { accessToken, refreshToken } = generateTokens(user.id);

    // Update last login and streak
    const today = new Date();
    const lastLogin = user.lastLogin;
    
    let newStreakDays = user.streakDays;
    if (lastLogin) {
      const daysDiff = Math.floor((today.getTime() - lastLogin.getTime()) / (1000 * 60 * 60 * 24));
      if (daysDiff === 1) {
        newStreakDays += 1;
      } else if (daysDiff > 1) {
        newStreakDays = 1;
      }
    } else {
      newStreakDays = 1;
    }

    const updatedUser = await prisma.user.update({
      where: { id: user.id },
      data: {
        lastLogin: today,
        streakDays: newStreakDays
      }
    });

    const { password, ...userWithoutPassword } = updatedUser;
    
    console.log('Google authentication successful for user:', updatedUser.email);
    
    res.json({
      success: true,
      message: 'Google authentication successful',
      data: {
        user: userWithoutPassword,
        tokens: {
          accessToken,
          refreshToken
        }
      }
    });

  } catch (error) {
    console.error('Google auth error:', error);
    
    if (error instanceof Error) {
      // Check for specific Google auth errors
      if (error.message.includes('Token used too early') || 
          error.message.includes('Token used too late') ||
          error.message.includes('Invalid token signature')) {
        return res.status(400).json({
          success: false,
          message: 'Invalid or expired Google token. Please try signing in again.'
        });
      }
      
      if (error.message.includes('audience')) {
        return res.status(400).json({
          success: false,
          message: 'Google token audience mismatch. Please contact support.'
        });
      }
    }
    
    res.status(500).json({
      success: false,
      message: 'Google authentication failed. Please try again.'
    });
  }
};

// Logout
export const logout = async (req: AuthRequest, res: Response) => {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.split(' ')[1];
    
    if (token) {
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      
      // Add token to blacklist
      await prisma.userSession.create({
        data: {
          userId: req.user!.id,
          tokenHash,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) // 1 day
        }
      });
    }

    res.json({
      success: true,
      message: 'Logout successful'
    });

  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

// Refresh Token
export const refreshToken = async (req: Request, res: Response) => {
  try {
    const { refreshToken } = req.body;
    
    if (!refreshToken) {
      return res.status(401).json({
        success: false,
        message: 'Refresh token required'
      });
    }

    const jwtRefreshSecret = process.env.JWT_REFRESH_SECRET;
    if (!jwtRefreshSecret) {
      throw new Error('JWT refresh secret is not configured');
    }

    const decoded = jwt.verify(refreshToken, jwtRefreshSecret) as any;
    const { accessToken: newAccessToken, refreshToken: newRefreshToken } = generateTokens(decoded.userId);

    res.json({
      success: true,
      data: {
        tokens: {
          accessToken: newAccessToken,
          refreshToken: newRefreshToken
        }
      }
    });

  } catch (error) {
    console.error('Refresh token error:', error);
    res.status(403).json({
      success: false,
      message: 'Invalid refresh token'
    });
  }
};

// Get Profile
export const getProfile = async (req: AuthRequest, res: Response) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: {
        id: true,
        email: true,
        name: true,
        phone: true,
        profileImage: true,
        provider: true,
        points: true,
        level: true,
        streakDays: true,
        createdAt: true
      }
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    res.json({
      success: true,
      data: {
        user
      }
    });

  } catch (error) {
    console.error('Get profile error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};