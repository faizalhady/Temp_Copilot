import type { Request, Response, NextFunction } from 'express';
import { jwtDecode } from 'jwt-decode';
import type { User } from '../interface/sdkType.js';

declare global {
    namespace Express {
        interface Request {
            user?: User;
        }
    }
}

export interface DecodedToken {
    nameid?: string | null;
    unique_name?: string | null;
    email?: string | null;
    role?: string | null;
    app?: string | null;
    url?: string | null;
    nbf: number;
    exp: number;
    iat: number;
    iss: string;
    aud: string;
};

export function authMiddleware(req: Request, res: Response, next: NextFunction): void {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Authorization token required' });
        return;
    }

    const token = authHeader.split(' ')[1];
    if (!token) {
        res.status(401).json({ error: 'Invalid or malformed token' });
        return;
    }
    try {
        const decodedToken = jwtDecode<DecodedToken>(token);
        if (!decodedToken) {
            res.status(401).json({ error: 'Invalid or malformed token' });
            return;
        }

        req.user = {
            name: decodedToken.unique_name!,
            email: decodedToken.email!,
            ntid: decodedToken.nameid!,
        };
        next();
    } catch (error) {
        res.status(401).json({ error: 'Invalid or malformed token' });
    }
}
