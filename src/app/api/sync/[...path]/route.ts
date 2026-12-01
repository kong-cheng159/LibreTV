import { sessionFromCookieHeader, isPasswordConfigured } from '@/lib/auth';
import { handleFamilyRequest } from '@/lib/family/http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
function handle(req: Request) { return handleFamilyRequest(req, isPasswordConfigured() && sessionFromCookieHeader(req.headers.get('cookie'))); }
export { handle as GET, handle as POST, handle as DELETE };
