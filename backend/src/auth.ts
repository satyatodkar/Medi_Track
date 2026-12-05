import type { FastifyRequest } from 'fastify';
import type { Auth } from 'firebase-admin/auth';
import { unauthorized } from './errors.js';

export interface DecodedUser {
  uid: string;
}

export interface TokenVerifier {
  verifyIdToken(token: string): Promise<DecodedUser>;
}

export class FirebaseTokenVerifier implements TokenVerifier {
  private readonly auth: Auth;

  constructor(auth: Auth) {
    this.auth = auth;
  }

  async verifyIdToken(token: string): Promise<DecodedUser> {
    try {
      const decoded = await this.auth.verifyIdToken(token, true);
      if (!decoded.uid) {
        throw unauthorized('Invalid authentication token.');
      }
      return { uid: decoded.uid };
    } catch {
      throw unauthorized('Invalid or expired authentication token.');
    }
  }
}

declare module 'fastify' {
  interface FastifyRequest {
    authUid: string;
  }
}

export function buildAuthPreHandler(verifier: TokenVerifier) {
  return async function verifyAuth(request: FastifyRequest): Promise<void> {
    const header = request.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      throw unauthorized('Missing Bearer token.');
    }
    const token = header.slice('Bearer '.length).trim();
    if (!token || token.length > 8192) {
      throw unauthorized('Malformed Bearer token.');
    }
    const decoded = await verifier.verifyIdToken(token);
    request.authUid = decoded.uid;
  };
}
