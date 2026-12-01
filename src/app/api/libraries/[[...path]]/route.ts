import { handleLibraryRequest } from '@/lib/libraries/http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export { handleLibraryRequest as GET, handleLibraryRequest as POST, handleLibraryRequest as DELETE };
