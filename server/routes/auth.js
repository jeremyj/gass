/**
 * Authentication Routes
 *
 * Handles user login, logout, and session management.
 */

const express = require('express');
const bcrypt = require('bcrypt');
const rateLimit = require('express-rate-limit');
const db = require('../config/database');
const { regenerateSession, startSession } = require('../middleware/auth');
const { logActivity } = require('../services/activity');

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  message: { error: 'Too many login attempts', message: 'Too many login attempts. Try again in 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false
});

/**
 * POST /api/auth/login
 * Authenticate user and create session
 */
router.post('/login', loginLimiter, async (req, res) => {
  const { username, password } = req.body;
  const timestamp = new Date().toISOString();

  console.log(`[AUTH] ${timestamp} - Login attempt for user: ${username}`);

  if (!username || !password) {
    console.log(`[AUTH] ${timestamp} - Login failed: Missing credentials`);
    return res.status(400).json({
      error: 'Missing credentials',
      message: 'Username and password are required'
    });
  }

  try {
    // Find user by username
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);

    if (!user) {
      console.log(`[AUTH] ${timestamp} - Login failed: User not found - ${username}`);
      return res.status(401).json({
        error: 'Invalid credentials',
        message: 'Username or password is incorrect'
      });
    }

    // Verify password
    const passwordMatch = await bcrypt.compare(password, user.password_hash);

    if (!passwordMatch) {
      console.log(`[AUTH] ${timestamp} - Login failed: Invalid password - ${username}`);
      return res.status(401).json({
        error: 'Invalid credentials',
        message: 'Username or password is incorrect'
      });
    }

    if (user.stato === 'disattivato') {
      console.log(`[AUTH] ${timestamp} - Login rejected: user disabled - ${username}`);
      return res.status(403).json({
        error: 'User disabled',
        message: 'Utente disattivato: contatta un amministratore'
      });
    }

    const isAdmin = user.is_admin === 1;

    // When OIDC is enabled, only admin users may use local login
    if (process.env.OIDC_ISSUER && !isAdmin) {
      await regenerateSession(req);
      console.log(`[AUTH] ${timestamp} - Local login rejected for non-admin user (OIDC enabled): ${username}`);
      return res.status(403).json({
        error: 'Local login disabled',
        message: 'Usa il pulsante "Accedi con Authentik" per accedere'
      });
    }

    await startSession(req, user, { isAdmin, authMethod: 'local' });

    console.log(`[AUTH] ${timestamp} - Login successful: ${username} (ID: ${user.id}, Admin: ${isAdmin})`);

    res.json({
      success: true,
      user: {
        id: user.id,
        username: user.username,
        displayName: user.display_name,
        isAdmin
      }
    });

  } catch (error) {
    console.error(`[AUTH] ${timestamp} - Login error for ${username}:`, error);
    res.status(500).json({
      error: 'Server error',
      message: 'An error occurred during login'
    });
  }
});

/**
 * POST /api/auth/logout
 * Destroy session and log out user
 */
router.post('/logout', (req, res) => {
  const username = req.session?.username || 'unknown';
  const timestamp = new Date().toISOString();

  console.log(`[AUTH] ${timestamp} - Logout request from user: ${username}`);

  req.session.destroy((err) => {
    if (err) {
      console.error(`[AUTH] ${timestamp} - Logout error for ${username}:`, err);
      return res.status(500).json({
        error: 'Server error',
        message: 'An error occurred during logout'
      });
    }

    console.log(`[AUTH] ${timestamp} - Logout successful: ${username}`);

    res.json({
      success: true,
      message: 'Logged out successfully'
    });
  });
});

/**
 * GET /api/auth/config
 * Return auth configuration visible to the frontend (no secrets)
 */
// Password recovery is Authentik's brand recovery flow (email link), on the issuer's host
router.get('/config', (req, res) => {
  const issuer = process.env.OIDC_ISSUER;
  res.json({
    oidcEnabled: !!issuer,
    recoveryUrl: issuer ? new URL('/if/flow/default-recovery-flow/', issuer).href : null
  });
});

/**
 * GET /api/auth/session
 * Check current session status and return user info
 */
router.get('/session', (req, res) => {
  const timestamp = new Date().toISOString();

  if (req.session && req.session.userId) {
    console.log(`[AUTH] ${timestamp} - Session check: Authenticated - ${req.session.username} (Admin: ${req.session.isAdmin || false})`);
    res.json({
      authenticated: true,
      user: {
        id: req.session.userId,
        username: req.session.username,
        displayName: req.session.displayName,
        isAdmin: req.session.isAdmin || false,
        authMethod: req.session.authMethod || 'local'
      }
    });
  } else {
    console.log(`[AUTH] ${timestamp} - Session check: Not authenticated`);
    res.json({
      authenticated: false
    });
  }
});

/**
 * POST /api/auth/change-password
 * Change own password (requires current password)
 */
router.post('/change-password', async (req, res) => {
  const timestamp = new Date().toISOString();
  const { currentPassword, newPassword } = req.body;

  // Check authentication
  if (!req.session || !req.session.userId) {
    return res.status(401).json({
      success: false,
      error: 'Non autenticato'
    });
  }

  // OIDC users change password via Authentik, not here
  if (req.session.authMethod === 'oidc') {
    return res.status(403).json({
      success: false,
      error: 'Cambia la password direttamente su Authentik'
    });
  }

  console.log(`[AUTH] ${timestamp} - Password change request from user: ${req.session.username}`);

  // Validate input
  if (!currentPassword || !newPassword) {
    return res.status(400).json({
      success: false,
      error: 'Password attuale e nuova password sono obbligatorie'
    });
  }

  if (newPassword.length < 8) {
    return res.status(400).json({
      success: false,
      error: 'La nuova password deve essere di almeno 8 caratteri'
    });
  }

  try {
    // Get current user
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId);

    if (!user) {
      return res.status(404).json({
        success: false,
        error: 'Utente non trovato'
      });
    }

    // Verify current password
    if (!await bcrypt.compare(currentPassword, user.password_hash)) {
      console.log(`[AUTH] ${timestamp} - Password change failed: Invalid current password - ${req.session.username}`);
      return res.status(401).json({
        success: false,
        error: 'Password attuale non corretta'
      });
    }

    // Hash and update new password
    const newHash = await bcrypt.hash(newPassword, 12);
    db.prepare('UPDATE users SET password_hash = ?, updated_by = ?, updated_at = ? WHERE id = ?')
      .run(newHash, req.session.userId, timestamp, req.session.userId);

    logActivity({
      eventType: 'password_changed',
      targetUserId: req.session.userId,
      actorUserId: req.session.userId,
      details: 'Self password change',
      createdAt: timestamp
    });

    console.log(`[AUTH] ${timestamp} - Password changed successfully for user: ${req.session.username}`);

    res.json({
      success: true,
      message: 'Password modificata con successo'
    });

  } catch (error) {
    console.error(`[AUTH] ${timestamp} - Password change error:`, error);
    res.status(500).json({
      success: false,
      error: 'Errore durante la modifica della password'
    });
  }
});

module.exports = router;
