const jwt = require('jsonwebtoken');

/**
 * Extracts verified authenticated user identity from req.user (populated by authenticateToken)
 * or a cryptographically verified Authorization Bearer JWT token.
 * Rejects unverified JWTs, spoofed custom headers, and request body identity fields.
 *
 * @param {import('express').Request} req
 * @returns {{ id: number, userId: number, username: string, name: string, role: string, role_id?: number, role_code?: string } | null}
 */
function getAuthenticatedUser(req) {
  if (req?.user && (req.user.userId || req.user.id)) {
    const userId = Number(req.user.userId || req.user.id);
    const username = req.user.username || req.user.full_name || req.user.name || req.user.email;
    if (Number.isInteger(userId) && userId > 0 && username) {
      return {
        id: userId,
        userId,
        username,
        name: req.user.full_name || req.user.name || username,
        role: req.user.role || 'Staff',
        role_id: req.user.role_id,
        role_code: req.user.role_code
      };
    }
  }

  const secret = process.env.JWT_SECRET;
  const authHeader = req?.headers?.authorization || req?.headers?.Authorization;
  if (secret && authHeader) {
    const token = authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : authHeader;
    if (token) {
      try {
        const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
        const userId = Number(decoded?.userId || decoded?.id);
        const username = decoded?.username || decoded?.full_name || decoded?.name || decoded?.email;
        if (Number.isInteger(userId) && userId > 0 && username) {
          return {
            id: userId,
            userId,
            username,
            name: decoded.full_name || decoded.name || username,
            role: decoded.role || 'Staff',
            role_id: decoded.role_id,
            role_code: decoded.role_code
          };
        }
      } catch {
        return null;
      }
    }
  }

  return null;
}

module.exports = {
  getAuthenticatedUser
};
