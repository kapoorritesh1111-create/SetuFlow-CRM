import { cache } from 'react';
import { getWorkspaceAccess } from './auth';

// RSC render only. React's cache is scoped to the current render request.
// Do not import it in API routes or server actions that authorize mutations.
// No cross-request or persistent cache; the next navigation reauthorizes.
export const getWorkspaceRenderAccess = cache(getWorkspaceAccess);
