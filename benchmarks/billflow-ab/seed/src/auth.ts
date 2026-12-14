import type { IncomingMessage } from 'node:http';
import type { AuthContext, UserRole } from './types.js';

const DEMO_TOKENS: Record<string, AuthContext> = {
  'tok_acme_admin': { userId: 'usr_1', companyId: 'comp_acme', role: 'admin' },
  'tok_acme_member': { userId: 'usr_2', companyId: 'comp_acme', role: 'member' },
  'tok_beta_admin': { userId: 'usr_3', companyId: 'comp_beta', role: 'admin' },
};

/** Authenticates an incoming HTTP request via Bearer token and returns the tenant context. */
export function authenticateRequest(req: IncomingMessage): AuthContext | null {
  const rawHeader = req.headers.authorization;
  if (typeof rawHeader !== 'string' || !rawHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = rawHeader.slice('Bearer '.length).trim();
  const matched = DEMO_TOKENS[token];
  if (!matched) {
    return null;
  }
  return { ...matched };
}

/** Checks whether the authenticated user holds the required role. */
export function hasRole(auth: AuthContext, required: UserRole): boolean {
  return auth.role === required;
}
